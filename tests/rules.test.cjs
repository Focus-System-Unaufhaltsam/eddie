// Firestore security-rules tests for firestore.rules.
// Run: firebase emulators:exec --only firestore --project demo-unaufhaltsam "node --test tests/rules.test.cjs"
const { test, describe, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  initializeTestEnvironment, assertSucceeds, assertFails
} = require('@firebase/rules-unit-testing');
const {
  doc, setDoc, getDoc, updateDoc, deleteDoc, getDocs, collection, serverTimestamp, Timestamp, writeBatch
} = require('firebase/firestore');

const PROJECT = 'demo-unaufhaltsam';
const DUEL_ID = 'AbCdEfGhIjKlMnOpQr12'; // 20 alnum
const HOST = 'hostUid';
const GUEST = 'guestUid';
const THIRD = 'thirdUid';

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, '..', 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 8085
    }
  });
});
after(async () => { if (testEnv) await testEnv.cleanup(); });
beforeEach(async () => { await testEnv.clearFirestore(); });

const db = uid => testEnv.authenticatedContext(uid).firestore();
const anon = () => testEnv.unauthenticatedContext().firestore();
const seed = fn => testEnv.withSecurityRulesDisabled(ctx => fn(ctx.firestore()));

// ---------------------------------------------------------------- leaderboard
const LB = 'leaderboard_eddie-v1';
function lbDoc(uid, over = {}) {
  const id = 'PLAYER_' + uid;
  return Object.assign({
    name: 'EDDIE_1', platform: 'AUTO', socialHandle: 'eddie.one', socialDisplay: '@eddie.one',
    docId: id, socialKey: id, score: 10, time: 42.5, rounds: 9,
    sessionId: 'session-0123456789abcdef', clientVersion: 'unaufhaltsam-test',
    userAgent: 'node-test', timestamp: serverTimestamp()
  }, over);
}

describe('A) regression: leaderboard_eddie-v1', () => {
  test('valid create into own PLAYER_<uid> doc succeeds', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), LB, 'PLAYER_alice'), lbDoc('alice')));
  });
  test('unauthenticated create fails', async () => {
    await assertFails(setDoc(doc(anon(), LB, 'PLAYER_alice'), lbDoc('alice')));
  });
  test('write into another uid doc fails', async () => {
    await assertFails(setDoc(doc(db('mallory'), LB, 'PLAYER_alice'), lbDoc('alice')));
  });
  test('create with extra key fails', async () => {
    await assertFails(setDoc(doc(db('alice'), LB, 'PLAYER_alice'), lbDoc('alice', { admin: true })));
  });
  test('create with out-of-range score fails', async () => {
    await assertFails(setDoc(doc(db('alice'), LB, 'PLAYER_alice'), lbDoc('alice', { score: 31 })));
  });
  test('update with lower score fails, higher succeeds, equal score faster succeeds', async () => {
    const ref = doc(db('alice'), LB, 'PLAYER_alice');
    await assertSucceeds(setDoc(ref, lbDoc('alice', { score: 12 })));
    await assertFails(setDoc(ref, lbDoc('alice', { score: 11 })));
    await assertFails(setDoc(ref, lbDoc('alice', { score: 12, time: 50 })));
    await assertSucceeds(setDoc(ref, lbDoc('alice', { score: 12, time: 30 })));
    await assertSucceeds(setDoc(ref, lbDoc('alice', { score: 13 })));
  });
  test('delete fails', async () => {
    await seed(d => setDoc(doc(d, LB, 'PLAYER_alice'), lbDoc('alice')));
    await assertFails(deleteDoc(doc(db('alice'), LB, 'PLAYER_alice')));
  });
  test('read is public (get and list, unauthenticated)', async () => {
    await seed(d => setDoc(doc(d, LB, 'PLAYER_alice'), lbDoc('alice')));
    await assertSucceeds(getDoc(doc(anon(), LB, 'PLAYER_alice')));
    await assertSucceeds(getDocs(collection(anon(), LB)));
  });
});

// --------------------------------------------------------- amazon clicks
const CLICK_ID = 'CLICK_abcdefghijklmnopqrstuvwx';
function click(over = {}) {
  return Object.assign({
    event_name: 'amazon_product_click', asin: 'B0H7KX8XF4', source: 'game',
    destination: 'https://www.amazon.de/dp/B0H7KX8XF4', test_event: true,
    client_version: 'amazon-outbound-v1', timestamp: serverTimestamp()
  }, over);
}

describe('A) regression: amazon_product_clicks and catch-all', () => {
  test('valid create succeeds', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), 'amazon_product_clicks', CLICK_ID), click()));
  });
  test('create with bad id / bad source / unauthenticated fails', async () => {
    await assertFails(setDoc(doc(db('alice'), 'amazon_product_clicks', 'CLICK_short'), click()));
    await assertFails(setDoc(doc(db('alice'), 'amazon_product_clicks', CLICK_ID), click({ source: 'x' })));
    await assertFails(setDoc(doc(anon(), 'amazon_product_clicks', CLICK_ID), click()));
  });
  test('update fails', async () => {
    await seed(d => setDoc(doc(d, 'amazon_product_clicks', CLICK_ID), click()));
    await assertFails(updateDoc(doc(db('alice'), 'amazon_product_clicks', CLICK_ID), { source: 'hq' }));
  });
  test('catch-all: random collection read/write denied', async () => {
    await assertFails(setDoc(doc(db('alice'), 'random_things', 'x'), { a: 1 }));
    await assertFails(getDoc(doc(db('alice'), 'random_things', 'x')));
    await assertFails(getDocs(collection(anon(), 'random_things')));
  });
  test('stats and artifacts: public read, no client write', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'stats_leaderboard_eddie-v1', 'x')));
    await assertFails(setDoc(doc(db('alice'), 'stats_leaderboard_eddie-v1', 'x'), { n: 1 }));
    await assertFails(setDoc(doc(db('alice'), 'artifacts', 'x'), { n: 1 }));
  });
});

// ------------------------------------------------------------------ duels
const DUELS = 'duels_v1';
function duelDoc(over = {}) {
  return Object.assign({
    v: 1, seed: 123456, hostUid: HOST, guestUid: null, status: 'open',
    createdAt: serverTimestamp(), startAt: null
  }, over);
}
function playerDoc(role, over = {}) {
  return Object.assign({
    name: 'PLAYER_' + role.toUpperCase(), role, level: 2, decisions: 0, decisionMs: 0,
    finished: false, forfeit: false, updatedAt: serverTimestamp()
  }, over);
}
const duelRef = (d, id = DUEL_ID) => doc(d, DUELS, id);
const playerRef = (d, uid, id = DUEL_ID) => doc(d, DUELS, id, 'players', uid);

// Seed helpers (rules disabled).
async function seedDuel(over = {}) {
  await seed(d => setDoc(duelRef(d), duelDoc(Object.assign({ createdAt: Timestamp.now() }, over))));
}
async function seedPlayer(uid, role, over = {}) {
  await seed(d => setDoc(playerRef(d, uid), playerDoc(role, Object.assign({ updatedAt: Timestamp.now() }, over))));
}
async function seedFullWithPlayers() {
  await seedDuel({ guestUid: GUEST, status: 'full' });
  await seedPlayer(HOST, 'host');
  await seedPlayer(GUEST, 'guest');
}
async function seedRunning() {
  await seedDuel({ guestUid: GUEST, status: 'running', startAt: Timestamp.now() });
  await seedPlayer(HOST, 'host');
  await seedPlayer(GUEST, 'guest');
}
// Mirrors duel.js progress(): level, decisions, decisionMs, updatedAt.
const progress = (uid, level, decisions, decisionMs) =>
  updateDoc(playerRef(db(uid), uid), { level, decisions, decisionMs, updatedAt: serverTimestamp() });

describe('B) duels_v1: create', () => {
  test('host creates valid duel (as duel.js does)', async () => {
    await assertSucceeds(setDoc(duelRef(db(HOST)), duelDoc()));
  });
  test('unauthenticated create denied', async () => {
    await assertFails(setDoc(duelRef(anon()), duelDoc()));
  });
  test('wrong hostUid denied', async () => {
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ hostUid: THIRD })));
  });
  test('extra key denied', async () => {
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ extra: 1 })));
  });
  test('missing key denied', async () => {
    const d = duelDoc(); delete d.startAt;
    await assertFails(setDoc(duelRef(db(HOST)), d));
  });
  test('bad ids denied (short, long, non-alnum)', async () => {
    await assertFails(setDoc(duelRef(db(HOST), 'short123'), duelDoc()));
    await assertFails(setDoc(duelRef(db(HOST), 'AbCdEfGhIjKlMnOpQr123'), duelDoc()));
    await assertFails(setDoc(duelRef(db(HOST), 'AbCdEfGhIjKlMnOpQr_2'), duelDoc()));
  });
  test('non-null guestUid denied', async () => {
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ guestUid: GUEST })));
  });
  test('wrong status / v / seed type / seed range / client createdAt / startAt denied', async () => {
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ status: 'running' })));
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ v: 2 })));
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ seed: 1.5 })));
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ seed: -1 })));
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ seed: 2147483648 })));
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ createdAt: Timestamp.fromMillis(0) })));
    await assertFails(setDoc(duelRef(db(HOST)), duelDoc({ startAt: serverTimestamp() })));
  });
  test('overwriting an existing duel via create is not possible for another user', async () => {
    await seedDuel();
    await assertFails(setDoc(duelRef(db(THIRD)), duelDoc({ hostUid: THIRD })));
  });
});

describe('B) duels_v1: read', () => {
  test('get allowed for anyone (incl. unauthenticated)', async () => {
    await seedDuel();
    await assertSucceeds(getDoc(duelRef(anon())));
    await assertSucceeds(getDoc(duelRef(db(THIRD))));
  });
  test('list (collection query) denied', async () => {
    await seedDuel();
    await assertFails(getDocs(collection(anon(), DUELS)));
    await assertFails(getDocs(collection(db(HOST), DUELS)));
  });
  test('player docs readable', async () => {
    await seedFullWithPlayers();
    await assertSucceeds(getDocs(collection(anon(), DUELS, DUEL_ID, 'players')));
  });
  test('delete duel denied', async () => {
    await seedDuel();
    await assertFails(deleteDoc(duelRef(db(HOST))));
  });
});

describe('B) duels_v1: join', () => {
  test('guest joins (guestUid=self, status full)', async () => {
    await seedDuel();
    await assertSucceeds(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST, status: 'full' }));
  });
  test('unauthenticated join denied', async () => {
    await seedDuel();
    await assertFails(updateDoc(duelRef(anon()), { guestUid: null, status: 'full' }));
  });
  test('host cannot join own duel', async () => {
    await seedDuel();
    await assertFails(updateDoc(duelRef(db(HOST)), { guestUid: HOST, status: 'full' }));
  });
  test('cannot join as someone else', async () => {
    await seedDuel();
    await assertFails(updateDoc(duelRef(db(GUEST)), { guestUid: THIRD, status: 'full' }));
  });
  test('third user cannot join after guest', async () => {
    await seedDuel();
    await assertSucceeds(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST, status: 'full' }));
    await assertFails(updateDoc(duelRef(db(THIRD)), { guestUid: THIRD, status: 'full' }));
    await assertFails(updateDoc(duelRef(db(THIRD)), { guestUid: THIRD }));
  });
  test('join changing seed denied', async () => {
    await seedDuel();
    await assertFails(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST, status: 'full', seed: 1 }));
  });
  test('join with wrong status denied', async () => {
    await seedDuel();
    await assertFails(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST, status: 'running' }));
    await assertFails(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST }));
  });
});

describe('B) duels_v1: player docs create', () => {
  test('duel.js batch: duel + host player doc in one atomic write', async () => {
    const d = db(HOST);
    const batch = writeBatch(d);
    batch.set(duelRef(d), duelDoc());
    batch.set(playerRef(d, HOST), playerDoc('host'));
    await assertSucceeds(batch.commit());
  });
  test('batch cannot smuggle a guest player doc for someone else', async () => {
    const d = db(HOST);
    const batch = writeBatch(d);
    batch.set(duelRef(d), duelDoc());
    batch.set(playerRef(d, GUEST), playerDoc('guest'));
    await assertFails(batch.commit());
  });
  test('host creates own host player doc', async () => {
    await seedDuel();
    await assertSucceeds(setDoc(playerRef(db(HOST), HOST), playerDoc('host')));
  });
  test('full duel.js flow: create duel, host player, join, guest player', async () => {
    await assertSucceeds(setDoc(duelRef(db(HOST)), duelDoc()));
    await assertSucceeds(setDoc(playerRef(db(HOST), HOST), playerDoc('host')));
    await assertSucceeds(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST, status: 'full' }));
    await assertSucceeds(setDoc(playerRef(db(GUEST), GUEST), playerDoc('guest')));
  });
  test('guest creates own guest player doc', async () => {
    await seedDuel({ guestUid: GUEST, status: 'full' });
    await assertSucceeds(setDoc(playerRef(db(GUEST), GUEST), playerDoc('guest')));
  });
  test('guest cannot create player doc before joining', async () => {
    await seedDuel();
    await assertFails(setDoc(playerRef(db(GUEST), GUEST), playerDoc('guest')));
  });
  test('non-participant cannot create (either role)', async () => {
    await seedDuel({ guestUid: GUEST, status: 'full' });
    await assertFails(setDoc(playerRef(db(THIRD), THIRD), playerDoc('guest')));
    await assertFails(setDoc(playerRef(db(THIRD), THIRD), playerDoc('host')));
  });
  test("creating someone else's doc denied", async () => {
    await seedDuel({ guestUid: GUEST, status: 'full' });
    await assertFails(setDoc(playerRef(db(HOST), GUEST), playerDoc('guest')));
    await assertFails(setDoc(playerRef(db(GUEST), HOST), playerDoc('host')));
  });
  test('role mismatch denied', async () => {
    await seedDuel({ guestUid: GUEST, status: 'full' });
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('guest')));
    await assertFails(setDoc(playerRef(db(GUEST), GUEST), playerDoc('host')));
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('admin')));
  });
  test('invalid names denied (lowercase, too short, too long, non-string)', async () => {
    await seedDuel();
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('host', { name: 'eddie' })));
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('host', { name: 'E' })));
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('host', { name: 'ABCDEFGHIJKLMNOP' })));
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('host', { name: 42 })));
  });
  test('non-initial values / extra keys / missing keys denied', async () => {
    await seedDuel();
    const r = playerRef(db(HOST), HOST);
    await assertFails(setDoc(r, playerDoc('host', { level: 3 })));
    await assertFails(setDoc(r, playerDoc('host', { decisions: 1 })));
    await assertFails(setDoc(r, playerDoc('host', { decisionMs: 5 })));
    await assertFails(setDoc(r, playerDoc('host', { finished: true })));
    await assertFails(setDoc(r, playerDoc('host', { forfeit: true })));
    await assertFails(setDoc(r, playerDoc('host', { updatedAt: Timestamp.fromMillis(0) })));
    await assertFails(setDoc(r, playerDoc('host', { extra: 1 })));
    const p = playerDoc('host'); delete p.forfeit;
    await assertFails(setDoc(r, p));
  });
  test('player doc in non-existent duel denied', async () => {
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('host')));
  });
  test('unauthenticated player create denied', async () => {
    await seedDuel();
    await assertFails(setDoc(playerRef(anon(), HOST), playerDoc('host')));
  });
  test('re-creating (overwriting) an existing player doc with reset values is denied', async () => {
    await seedRunning();
    await assertSucceeds(progress(HOST, 3, 1, 900));
    // set() on an existing doc is an update: level 3 -> 2 must be rejected.
    await assertFails(setDoc(playerRef(db(HOST), HOST), playerDoc('host')));
  });
});

describe('B) duels_v1: start', () => {
  const start = uid => updateDoc(duelRef(db(uid)), { status: 'running', startAt: serverTimestamp() });

  test('host can start when both player docs exist', async () => {
    await seedFullWithPlayers();
    await assertSucceeds(start(HOST));
  });
  test('guest can start when both player docs exist', async () => {
    await seedFullWithPlayers();
    await assertSucceeds(start(GUEST));
  });
  test('start only once (second start denied)', async () => {
    await seedFullWithPlayers();
    await assertSucceeds(start(HOST));
    await assertFails(start(GUEST));
    await assertFails(start(HOST));
  });
  test('start denied when guest player doc missing', async () => {
    await seedDuel({ guestUid: GUEST, status: 'full' });
    await seedPlayer(HOST, 'host');
    await assertFails(start(HOST));
  });
  test('start denied when host player doc missing', async () => {
    await seedDuel({ guestUid: GUEST, status: 'full' });
    await seedPlayer(GUEST, 'guest');
    await assertFails(start(GUEST));
  });
  test('start denied for open duel (no guest)', async () => {
    await seedDuel();
    await seedPlayer(HOST, 'host');
    await assertFails(start(HOST));
  });
  test('outsider cannot start', async () => {
    await seedFullWithPlayers();
    await assertFails(start(THIRD));
    await assertFails(updateDoc(duelRef(anon()), { status: 'running', startAt: serverTimestamp() }));
  });
  test('start with client-chosen startAt denied', async () => {
    await seedFullWithPlayers();
    await assertFails(updateDoc(duelRef(db(HOST)), { status: 'running', startAt: Timestamp.fromMillis(Date.now() + 60000) }));
  });
  test('start changing other fields (seed / guestUid) denied', async () => {
    await seedFullWithPlayers();
    await assertFails(updateDoc(duelRef(db(HOST)), { status: 'running', startAt: serverTimestamp(), seed: 7 }));
    await assertFails(updateDoc(duelRef(db(HOST)), { status: 'running', startAt: serverTimestamp(), guestUid: THIRD }));
  });
});

describe('B) duels_v1: progress before running', () => {
  test('heartbeat (updatedAt only) allowed before running', async () => {
    await seedFullWithPlayers();
    await assertSucceeds(updateDoc(playerRef(db(HOST), HOST), { updatedAt: serverTimestamp() }));
  });
  test('heartbeat with client timestamp denied', async () => {
    await seedFullWithPlayers();
    await assertFails(updateDoc(playerRef(db(HOST), HOST), { updatedAt: Timestamp.fromMillis(0) }));
  });
  test('level change before running denied', async () => {
    await seedFullWithPlayers();
    await assertFails(progress(HOST, 3, 1, 500));
  });
  test('finish before running denied', async () => {
    await seedFullWithPlayers();
    await assertFails(updateDoc(playerRef(db(HOST), HOST), {
      level: 2, decisions: 1, decisionMs: 0, finished: true, forfeit: true, updatedAt: serverTimestamp()
    }));
  });
});

describe('B) duels_v1: progress while running', () => {
  test('level +1 with decisions = level-2 OK (in-progress)', async () => {
    await seedRunning();
    await assertSucceeds(progress(HOST, 3, 1, 800));
    await assertSucceeds(progress(HOST, 4, 2, 1700));
  });
  test('same level, decisions = level-1 (decision made, next level pending) OK', async () => {
    await seedRunning();
    await assertSucceeds(progress(HOST, 2, 1, 400));
    await assertSucceeds(progress(HOST, 3, 2, 900));
  });
  test('level +2 jump denied', async () => {
    await seedRunning();
    await assertFails(progress(HOST, 4, 2, 800));
  });
  test('level decrease denied', async () => {
    await seedRunning();
    await assertSucceeds(progress(HOST, 3, 1, 800));
    await assertFails(progress(HOST, 2, 1, 800));
  });
  test('decisions below level-2 denied', async () => {
    await seedRunning();
    await assertFails(progress(HOST, 3, 0, 800));
  });
  test('decisions above level-1 denied', async () => {
    await seedRunning();
    await assertFails(progress(HOST, 3, 3, 800));
  });
  test('decisions decrease denied', async () => {
    await seedRunning();
    await assertSucceeds(progress(HOST, 2, 1, 400));
    await assertFails(progress(HOST, 2, 0, 400));
  });
  test('decisionMs decrease denied', async () => {
    await seedRunning();
    await assertSucceeds(progress(HOST, 3, 1, 800));
    await assertFails(progress(HOST, 4, 2, 700));
  });
  test('non-integer decisionMs / level denied', async () => {
    await seedRunning();
    await assertFails(progress(HOST, 3, 1, 800.5));
    await assertFails(progress(HOST, 2.5, 1, 800));
  });
  test('client-chosen updatedAt denied', async () => {
    await seedRunning();
    await assertFails(updateDoc(playerRef(db(HOST), HOST), {
      level: 3, decisions: 1, decisionMs: 800, updatedAt: Timestamp.fromMillis(0)
    }));
  });
  test('changing name or role denied', async () => {
    await seedRunning();
    await assertFails(updateDoc(playerRef(db(HOST), HOST), { name: 'OTHER', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(playerRef(db(HOST), HOST), { role: 'guest', updatedAt: serverTimestamp() }));
  });
  test('finish (finished true, decisions = level-1) OK', async () => {
    await seedRunning();
    await assertSucceeds(progress(GUEST, 3, 1, 800));
    await assertSucceeds(updateDoc(playerRef(db(GUEST), GUEST), {
      level: 3, decisions: 2, decisionMs: 1200, finished: true, forfeit: false, updatedAt: serverTimestamp()
    }));
  });
  test('forfeit (finished true, forfeit true) OK', async () => {
    await seedRunning();
    await assertSucceeds(updateDoc(playerRef(db(GUEST), GUEST), {
      level: 2, decisions: 0, decisionMs: 0, finished: true, forfeit: true, updatedAt: serverTimestamp()
    }));
  });
  test('any update after finished denied (incl. heartbeat)', async () => {
    await seedRunning();
    await assertSucceeds(updateDoc(playerRef(db(HOST), HOST), {
      level: 2, decisions: 1, decisionMs: 300, finished: true, forfeit: false, updatedAt: serverTimestamp()
    }));
    await assertFails(progress(HOST, 3, 2, 400));
    await assertFails(updateDoc(playerRef(db(HOST), HOST), { updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(playerRef(db(HOST), HOST), { finished: false, updatedAt: serverTimestamp() }));
  });
  test('forfeit true with finished false denied', async () => {
    await seedRunning();
    await assertFails(updateDoc(playerRef(db(HOST), HOST), { forfeit: true, updatedAt: serverTimestamp() }));
  });
  test("writing other player's doc denied", async () => {
    await seedRunning();
    await assertFails(updateDoc(playerRef(db(HOST), GUEST), { level: 3, decisions: 1, decisionMs: 1, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(playerRef(db(THIRD), GUEST), { updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(playerRef(db(GUEST), HOST), {
      finished: true, forfeit: true, updatedAt: serverTimestamp()
    }));
  });
  test('player doc delete denied', async () => {
    await seedRunning();
    await assertFails(deleteDoc(playerRef(db(HOST), HOST)));
    await assertFails(deleteDoc(playerRef(db(GUEST), HOST)));
  });
  test('full two-player race to level 5 then finish (end-to-end through rules)', async () => {
    await assertSucceeds(setDoc(duelRef(db(HOST)), duelDoc()));
    await assertSucceeds(setDoc(playerRef(db(HOST), HOST), playerDoc('host')));
    await assertSucceeds(updateDoc(duelRef(db(GUEST)), { guestUid: GUEST, status: 'full' }));
    await assertSucceeds(setDoc(playerRef(db(GUEST), GUEST), playerDoc('guest')));
    await assertSucceeds(updateDoc(duelRef(db(GUEST)), { status: 'running', startAt: serverTimestamp() }));
    let ms = 0;
    for (let level = 3; level <= 5; level++) {
      ms += 500;
      await assertSucceeds(progress(HOST, level, level - 2, ms));
      await assertSucceeds(progress(GUEST, level, level - 2, ms + 10));
    }
    await assertSucceeds(updateDoc(playerRef(db(HOST), HOST), {
      level: 5, decisions: 4, decisionMs: ms + 100, finished: true, forfeit: false, updatedAt: serverTimestamp()
    }));
    await assertSucceeds(updateDoc(playerRef(db(GUEST), GUEST), {
      level: 5, decisions: 4, decisionMs: ms + 200, finished: true, forfeit: false, updatedAt: serverTimestamp()
    }));
    const snap = await getDoc(playerRef(anon(), HOST));
    if (snap.data().level !== 5 || snap.data().finished !== true) throw new Error('unexpected final state');
  });
});

describe('B) duels_v1: duel doc immutability after start', () => {
  test('running duel cannot be reverted, re-started, re-joined or have its seed changed', async () => {
    await seedRunning();
    await assertFails(updateDoc(duelRef(db(HOST)), { status: 'full' }));
    await assertFails(updateDoc(duelRef(db(GUEST)), { status: 'open', guestUid: null }));
    await assertFails(updateDoc(duelRef(db(HOST)), { startAt: serverTimestamp() }));
    await assertFails(updateDoc(duelRef(db(THIRD)), { guestUid: THIRD, status: 'full' }));
    await assertFails(updateDoc(duelRef(db(HOST)), { seed: 99 }));
  });
  test('full duel: host cannot swap guest, guest cannot change hostUid', async () => {
    await seedFullWithPlayers();
    await assertFails(updateDoc(duelRef(db(HOST)), { guestUid: THIRD }));
    await assertFails(updateDoc(duelRef(db(GUEST)), { hostUid: GUEST }));
  });
});
