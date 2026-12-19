// End-to-end 1 vs 1 test: two real browsers, real Firebase JS SDK (compat build from node_modules),
// real security rules, LOCAL Firestore + Auth emulators only (project demo-unaufhaltsam, never production).
// Run via: npm run test:emulator
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile,mkdir}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE_PATH||'playwright');
const root=path.resolve(__dirname,'..');
const sdkDir=path.dirname(require.resolve('firebase/package.json'));
const shots=path.resolve(root,'test-results');
let server,browser,base;

if(!process.env.FIRESTORE_EMULATOR_HOST){
  test('duel e2e needs the emulators (npm run test:emulator)',{skip:true},()=>{});
  return;
}

before(async()=>{
  await mkdir(shots,{recursive:true});
  server=createServer(async(req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=path.resolve(root,'.'+pathname+(pathname.endsWith('/')?'index.html':''));
    if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    try{
      res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'})[path.extname(file)]||'application/octet-stream');
      res.end(await readFile(file));
    }catch{res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
});
after(async()=>{if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));});

const [fsHost,fsPort]=process.env.FIRESTORE_EMULATOR_HOST.split(':');
const authPort=(process.env.FIREBASE_AUTH_EMULATOR_HOST||'127.0.0.1:9099').split(':')[1];
const EMU=`emulator=1&fsport=${fsPort}&authport=${authPort}`;

async function player(device={viewport:{width:390,height:844},isMobile:true,hasTouch:true}){
  const context=await browser.newContext({...device,locale:'de-DE'});
  const page=await context.newPage();
  await page.route('**/*',async route=>{
    const url=route.request().url();
    const sdk=url.match(/^https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/(firebase-(app|auth|firestore|analytics)-compat\.js)$/);
    if(sdk)return route.fulfill({contentType:'text/javascript',body:await readFile(path.join(sdkDir,sdk[1]))});
    if(url.startsWith(base)||url.startsWith(`http://${fsHost}:`)||url.startsWith('http://127.0.0.1:'))return route.continue();
    return route.abort();      // nothing reaches production or the internet
  });
  await page.addInitScript(()=>localStorage.setItem('eddie_analytics_consent_v2','denied'));
  return {page,context};
}

const PICK=/Wähle die Box/;
async function playRound(page,win,thinkMs=0){
  await page.locator('.box.focus').waitFor({timeout:20000});
  const correct=await page.locator('.box.focus').getAttribute('data-id');
  await page.waitForFunction(re=>new RegExp(re).test(document.getElementById('msg').textContent),PICK.source,{timeout:30000});
  if(thinkMs)await page.waitForTimeout(thinkMs);
  const selector=win?`.box[data-id="${correct}"]`:`.box:not([data-id="${correct}"])`;
  await page.locator(selector).first().click();
  return Number(correct);
}

async function playScript(page,wins,thinkMs=0){
  const targets=[];
  for(let i=0;i<wins;i++){ targets.push(await playRound(page,true,thinkMs)); await page.waitForTimeout(900); }
  targets.push(await playRound(page,false,thinkMs));
  return targets;
}

async function setupDuel(){
  const host=await player();
  await host.page.goto(`${base}/?${EMU}`);
  await host.page.locator('#duelName').fill('Host');
  await host.page.locator('#duelActionBtn').click();
  await host.page.waitForFunction(()=>/[?&]duel=[A-Za-z0-9]{20}/.test(document.getElementById('duelLink').value),null,{timeout:15000});
  const link=await host.page.locator('#duelLink').inputValue();
  assert.match(await host.page.locator('#duelStatus').textContent(),/Warte auf Gegner/);
  const guest=await player({viewport:{width:820,height:1180},isMobile:true,hasTouch:true});
  await guest.page.goto(link+'&'+EMU);
  await guest.page.waitForFunction(()=>/HOST fordert dich heraus/.test(document.getElementById('duelHeadline').textContent),null,{timeout:15000});
  await guest.page.locator('#duelName').fill('Gast');
  await guest.page.locator('#duelActionBtn').click();
  return {host,guest,link};
}

test('1 vs 1: same targets, synchronized start, live opponent level, winner by level, third player refused',async()=>{
  const {host,guest,link}=await setupDuel();
  // Shared start: both see the countdown and then the first round.
  await Promise.all([host.page,guest.page].map(p=>p.locator('#countdown').waitFor({state:'visible',timeout:15000})));
  const [hostTargets,guestTargets]=await Promise.all([
    playScript(host.page,2),          // reaches level 4, fails there
    playScript(guest.page,1,2500)     // reaches level 3, fails there (slow on purpose)
  ]);
  // Identical test conditions: the same target box at every level both players saw.
  assert.deepEqual(hostTargets.slice(0,2),guestTargets.slice(0,2));
  await host.page.waitForFunction(()=>/Du gewinnst/.test(document.getElementById('duelHeadline').textContent),null,{timeout:20000});
  await guest.page.waitForFunction(()=>/HOST gewinnt/.test(document.getElementById('duelHeadline').textContent),null,{timeout:20000});
  assert.match(await host.page.locator('#duelText').textContent(),/höheren Level/);
  // Live opponent level in the HUD (the guest sees the host's final level 4).
  assert.equal(await guest.page.locator('#opponentStat').isVisible(),true);
  assert.equal(await guest.page.locator('#opponentValue').textContent(),'4');
  assert.equal(await host.page.locator('#opponentValue').textContent(),'3');
  const hostTable=await host.page.locator('#duelScore').textContent();
  assert.match(hostTable,/HOST4/); assert.match(hostTable,/GAST3/);
  await host.page.locator('#duelPanel').screenshot({path:path.join(shots,'duel-host-win.png')});
  await guest.page.screenshot({path:path.join(shots,'duel-guest-tablet.png'),fullPage:true});

  const third=await player();
  await third.page.goto(link+'&'+EMU);
  await third.page.waitForFunction(()=>/bereits vergeben/.test(document.getElementById('duelText').textContent),null,{timeout:15000});
  assert.equal(await third.page.locator('#startBtn').isVisible(),true);
  for(const p of [host,guest,third])await p.context.close();
});

test('1 vs 1: same level, shorter cumulative decision time wins (memorising/swapping excluded)',async()=>{
  const {host,guest}=await setupDuel();
  await Promise.all([host.page,guest.page].map(p=>p.locator('#countdown').waitFor({state:'visible',timeout:15000})));
  await Promise.all([
    playScript(host.page,1,2200),     // level 3, slow decisions
    playScript(guest.page,1,200)      // level 3, fast decisions
  ]);
  await guest.page.waitForFunction(()=>/Du gewinnst/.test(document.getElementById('duelHeadline').textContent),null,{timeout:20000});
  await host.page.waitForFunction(()=>/GAST gewinnt/.test(document.getElementById('duelHeadline').textContent),null,{timeout:20000});
  assert.match(await host.page.locator('#duelText').textContent(),/kürzere Entscheidungszeit/);
  for(const p of [host,guest])await p.context.close();
});

test('1 vs 1: aborting a duel run is a forfeit and the opponent is told the result',async()=>{
  const {host,guest}=await setupDuel();
  await Promise.all([host.page,guest.page].map(p=>p.locator('#countdown').waitFor({state:'visible',timeout:15000})));
  // Reset during the shared countdown is ignored: no solo run can replace the duel run.
  await host.page.locator('#resetBtn').click();
  assert.equal(await host.page.locator('#startBtn').isVisible(),false);
  await host.page.locator('.box.focus').waitFor({timeout:20000});
  await host.page.locator('#resetBtn').click();                // host aborts at level 2
  await playScript(guest.page,0,300);                         // guest fails at level 2
  await guest.page.waitForFunction(()=>/Du gewinnst/.test(document.getElementById('duelHeadline').textContent),null,{timeout:20000});
  assert.match(await guest.page.locator('#duelText').textContent(),/abgebrochen/);
  // The abandoned run did not become the host's stored personal best.
  assert.ok([null,'0'].includes(await host.page.evaluate(()=>localStorage.getItem('eddie_unaufhaltsam_best_boxes_v4'))));
  assert.equal(await host.page.locator('[data-result="rank"]').isVisible(),false);
  for(const p of [host,guest])await p.context.close();
});

test('1 vs 1: an opponent without sign of life for 60 s is scored provisionally with the level reached',{timeout:180000},async()=>{
  const {host,guest}=await setupDuel();
  await Promise.all([host.page,guest.page].map(p=>p.locator('.box.focus').waitFor({timeout:20000})));
  await guest.context.close();                                // connection lost at level 2
  await playScript(host.page,0,300);                          // host fails at level 2
  await host.page.waitForFunction(()=>/Du gewinnst/.test(document.getElementById('duelHeadline').textContent),null,{timeout:90000});
  assert.match(await host.page.locator('#duelText').textContent(),/Vorläufig/);
  assert.match(await host.page.locator('#duelScore').textContent(),/Abgebrochen/);
  await host.context.close();
});
