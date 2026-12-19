/* UNAUFHALTSAM 1 vs 1: Firestore adapter for duels.
   Data model (see firestore.rules):
     duels_v1/{duelId}                 { v, seed, hostUid, guestUid, status, createdAt, startAt }
     duels_v1/{duelId}/players/{uid}   { name, role, level, decisions, decisionMs, finished, forfeit, updatedAt }
   No ranking data is touched. */
(function () {
  'use strict';

  const ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

  function newId() {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    return Array.from(bytes, b => ID_CHARS[b % ID_CHARS.length]).join('');
  }

  function newSeed() {
    return crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
  }

  function validId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9]{20}$/.test(id);
  }

  function create(options) {
    const db = options.db;
    const auth = options.auth;
    const FieldValue = options.FieldValue;
    const collection = options.collection || 'duels_v1';

    const uid = () => (auth && auth.currentUser ? auth.currentUser.uid : '');
    const duelRef = id => db.collection(collection).doc(id);
    const playerRef = (id, playerUid) => duelRef(id).collection('players').doc(playerUid);

    function playerDoc(name, role) {
      return {
        name, role, level: 2, decisions: 0, decisionMs: 0,
        finished: false, forfeit: false, updatedAt: FieldValue.serverTimestamp()
      };
    }

    async function createDuel(name) {
      const me = uid();
      if (!me) throw new Error('auth');
      const id = newId();
      const seed = newSeed();
      // One batch: never an open duel without its host player document.
      const batch = db.batch();
      batch.set(duelRef(id), {
        v: 1, seed, hostUid: me, guestUid: null, status: 'open',
        createdAt: FieldValue.serverTimestamp(), startAt: null
      });
      batch.set(playerRef(id, me), playerDoc(name, 'host'));
      await batch.commit();
      return { id, seed };
    }

    async function load(id) {
      if (!validId(id)) return null;
      const snap = await duelRef(id).get();
      return snap.exists ? Object.assign({ id }, snap.data()) : null;
    }

    async function joinDuel(id, name) {
      const me = uid();
      if (!me) throw new Error('auth');
      const duel = await load(id);
      if (!duel) throw new Error('not_found');
      if (duel.hostUid === me) throw new Error('own');
      if (duel.guestUid && duel.guestUid !== me) throw new Error('full');
      if (!duel.guestUid) {
        try {
          await duelRef(id).update({ guestUid: me, status: 'full' });
        } catch (error) {
          throw new Error(error && error.code === 'permission-denied' ? 'full' : 'offline');
        }
      }
      const mine = await playerRef(id, me).get();
      if (!mine.exists) await playerRef(id, me).set(playerDoc(name, 'guest'));
      return duel;
    }

    // Either participant may start once both player documents exist; the second write is rejected by the rules.
    async function startDuel(id) {
      try {
        await duelRef(id).update({ status: 'running', startAt: FieldValue.serverTimestamp() });
        return true;
      } catch (_) {
        return false;
      }
    }

    function progress(id, values) {
      return playerRef(id, uid()).update({
        level: values.level, decisions: values.decisions, decisionMs: Math.round(values.decisionMs),
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    function finish(id, values) {
      return playerRef(id, uid()).update({
        level: values.level, decisions: values.decisions, decisionMs: Math.round(values.decisionMs),
        finished: true, forfeit: !!values.forfeit, updatedAt: FieldValue.serverTimestamp()
      });
    }

    function heartbeat(id) {
      return playerRef(id, uid()).update({ updatedAt: FieldValue.serverTimestamp() });
    }

    function watch(id, onDuel, onPlayers, onError) {
      const offDuel = duelRef(id).onSnapshot(
        snap => onDuel(snap.exists ? Object.assign({ id }, snap.data()) : null),
        error => onError && onError(error)
      );
      const offPlayers = duelRef(id).collection('players').onSnapshot(
        snap => {
          const players = {};
          snap.forEach(doc => { players[doc.id] = doc.data(); });
          onPlayers(players, snap.docChanges ? snap.docChanges().map(c => c.doc.id) : Object.keys(players));
        },
        error => onError && onError(error)
      );
      return () => { offDuel(); offPlayers(); };
    }

    async function playerExists(id) {
      return (await playerRef(id, uid()).get()).exists;
    }

    return { createDuel, joinDuel, playerExists, startDuel, progress, finish, heartbeat, watch, load, uid };
  }

  window.UnaufhaltsamDuel = { create, validId, newId };
})();
