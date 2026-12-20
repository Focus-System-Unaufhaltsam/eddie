// Live functional test against PRODUCTION (mg-challenge) through the live page.
// Runs ONLY when LIVE_SMOKE=1. Writes: one test duel in duels_v1 (players named SMOKETEST*),
// nothing in the leaderboard. Duels cannot be deleted by design (rules: delete false).
//   LIVE_SMOKE=1 node --test tests/live-smoke.cjs
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE_PATH||'playwright');

const URL_LIVE=process.env.LIVE_URL||'https://focus-system-unaufhaltsam.github.io/eddie/';
let browser;

if(process.env.LIVE_SMOKE!=='1'){
  test('live smoke test needs LIVE_SMOKE=1',{skip:true},()=>{});
  return;
}

before(async()=>{
  browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
});
after(async()=>{if(browser)await browser.close();});

async function client(){
  const context=await browser.newContext({locale:'de-DE'});
  const page=await context.newPage();
  if(process.env.SMOKE_LOCAL_SDK==='1'){   // only for a dry run against the emulator without internet
    const {readFile}=require('node:fs/promises');const path=require('node:path');
    const sdkDir=path.dirname(require.resolve('firebase/package.json'));
    await page.route(/^https:\/\/www\.gstatic\.com\/firebasejs\//,async route=>{
      const m=route.request().url().match(/(firebase-(app|auth|firestore|analytics)-compat\.js)$/);
      return m?route.fulfill({contentType:'text/javascript',body:await readFile(path.join(sdkDir,m[1]))}):route.abort();
    });
  }
  await page.addInitScript(()=>localStorage.setItem('eddie_analytics_consent_v2','denied'));
  await page.goto(URL_LIVE,{waitUntil:'load'});
  await page.waitForFunction(()=>window.firebase&&firebase.apps.length&&firebase.auth().currentUser,null,{timeout:30000});
  // Helper in the page: returns 'ok' or the Firestore error code.
  await page.evaluate(()=>{
    window.__api=UnaufhaltsamDuel.create({db:firebase.firestore(),auth:firebase.auth(),FieldValue:firebase.firestore.FieldValue});
    window.__try=async fn=>{try{await fn();return 'ok';}catch(e){return e&&e.code||String(e);}};
  });
  return page;
}
const run=(page,body,arg)=>page.evaluate(new Function('arg',`return (async()=>{${body}})()`),arg);

test('live: access protection, leaderboard and a full duel',async()=>{
  const [A,B,C]=await Promise.all([client(),client(),client()]);
  const uidA=await run(A,'return firebase.auth().currentUser.uid;');

  // Leaderboard: public read works, foreign or invalid writes are rejected.
  const lb=await run(A,`const s=await firebase.firestore().collection('leaderboard_eddie-v1').orderBy('score','desc').limit(5).get();return s.size;`);
  assert.ok(process.env.SMOKE_LOCAL_SDK==='1'||lb>=1,'leaderboard readable and not empty');
  // Otherwise valid entry into someone else's PLAYER_ doc, so only the ownership check can reject it.
  assert.equal(await run(A,`const id='PLAYER_SMOKETEST_NOT_MINE';return __try(()=>firebase.firestore().collection('leaderboard_eddie-v1').doc(id).set({name:'SMOKETEST',platform:'AUTO',socialHandle:'smoke.test',socialDisplay:'@smoke.test',docId:id,socialKey:id,score:4,time:42.5,rounds:2,sessionId:'smoketest-0123456789abcdef',clientVersion:'live-smoke',userAgent:'live-smoke',timestamp:firebase.firestore.FieldValue.serverTimestamp()}));`),'permission-denied');
  assert.equal(await run(A,`return __try(()=>firebase.firestore().collection('smoke_not_allowed').doc('x').set({a:1}));`),'permission-denied');
  assert.equal(await run(A,`return __try(()=>firebase.firestore().collection('duels_v1').limit(1).get());`),'permission-denied');

  // Duel: create, outsider cannot join a full duel, start once, progress at most +1 level.
  const {id}=await run(A,`return __api.createDuel('SMOKETEST_A');`);
  assert.equal(await run(A,`return __try(()=>firebase.firestore().collection('duels_v1').doc(arg).update({guestUid:firebase.auth().currentUser.uid,status:'full'}));`,id),'permission-denied');
  await run(B,`await __api.joinDuel(arg,'SMOKETEST_B');`,id);
  assert.equal(await run(C,`return __try(()=>firebase.firestore().collection('duels_v1').doc(arg).update({guestUid:firebase.auth().currentUser.uid,status:'full'}));`,id),'permission-denied');
  assert.equal(await run(A,`return __api.startDuel(arg);`,id),true);
  assert.equal(await run(B,`return __api.startDuel(arg);`,id),false,'second start rejected');
  assert.equal(await run(A,`return __try(()=>__api.progress(arg,{level:3,decisions:1,decisionMs:812}));`,id),'ok');
  assert.equal(await run(A,`return __try(()=>__api.progress(arg,{level:6,decisions:4,decisionMs:900}));`,id),'permission-denied');
  // Otherwise valid progress for A (level 3 -> 4), so only ownership can reject it.
  assert.equal(await run(C,`return __try(()=>firebase.firestore().collection('duels_v1').doc(arg.id).collection('players').doc(arg.uid).update({level:4,decisions:2,decisionMs:900,updatedAt:firebase.firestore.FieldValue.serverTimestamp()}));`,{id,uid:uidA}),'permission-denied');
  assert.equal(await run(A,`return __try(()=>__api.finish(arg,{level:3,decisions:2,decisionMs:1500,forfeit:false}));`,id),'ok');
  assert.equal(await run(B,`return __try(()=>__api.finish(arg,{level:2,decisions:1,decisionMs:700,forfeit:false}));`,id),'ok');
  const duel=await run(A,`const d=await firebase.firestore().collection('duels_v1').doc(arg).get();return d.data().status;`,id);
  assert.equal(duel,'running');
  console.log(`::notice title=Live-Test::OK, Testduell ${id}`);
});
