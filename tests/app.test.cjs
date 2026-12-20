// Browser tests for v4: symbol, measured decision time, THE WALL, devices, languages, white-label.
// Firebase is simulated (no network); see tests/duel.e2e.test.cjs for real Firestore (emulator).
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile,mkdir}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE_PATH||'playwright');
const root=path.resolve(__dirname,'..');
const shots=path.resolve(root,'test-results');
let server,browser,base;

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

const DEVICES={
  small:{viewport:{width:320,height:568},isMobile:true,hasTouch:true,deviceScaleFactor:1},
  phone:{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1},
  tablet:{viewport:{width:820,height:1180},isMobile:true,hasTouch:true,deviceScaleFactor:1},
  desktop:{viewport:{width:1440,height:900},deviceScaleFactor:1}
};

async function open({device='phone',locale='de-DE',query='',config=null}={}){
  const context=await browser.newContext({...DEVICES[device],locale});
  const page=await context.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  if(config)await page.route(base+'/config.js',route=>route.fulfill({contentType:'text/javascript',body:'window.UNAUFHALTSAM_CONFIG='+JSON.stringify(config)+';'}));
  await page.addInitScript(()=>{
    window.writes=[];
    localStorage.setItem('eddie_analytics_consent_v2','denied');
    let seed=4242;
    Math.random=()=>{seed=seed*16807%2147483647;return seed/2147483647;};
    const docRef=()=>({get:async()=>({exists:false}),set:async v=>{window.writes.push(v);},update:async v=>{window.writes.push(v);},
      onSnapshot(){return ()=>{};},collection:()=>({doc:docRef,onSnapshot(){return ()=>{};}})});
    const firestore=()=>({collection:()=>({onSnapshot(){},doc:docRef}),
      batch:()=>({set(ref,v){window.writes.push(v);},commit:async()=>{}})});
    firestore.FieldValue={serverTimestamp:()=>'server-time'};
    window.firebase={apps:[],initializeApp(c){const a={options:c};this.apps.push(a);return a;},firestore,
      auth:()=>({currentUser:{uid:'test-player'},signInAnonymously:async()=>{}}),
      analytics:()=>({setAnalyticsCollectionEnabled(){},logEvent(){}})};
  });
  await page.clock.install();
  await page.goto(base+'/'+query);
  return {page,context};
}

const PICK=/Wähle die Box|Pick the box/;
async function waitForPick(page,step=500){
  for(let i=0;i<30000/step;i++){
    if(PICK.test(await page.locator('#msg').textContent()))return;
    await page.clock.runFor(step);
  }
  throw new Error('pick phase not reached');
}
async function waitForFocus(page){
  // Advance the fake clock in small steps until the round shows its target (slow CI runners need more than 800 ms).
  for(let i=0;i<200;i++){
    if(await page.locator('.box.focus').count())return;
    await page.clock.runFor(50);
  }
  throw new Error('target box not shown');
}
async function playRound(page,win,thinkMs=0,step=500){
  await waitForFocus(page);
  const correct=await page.locator('.box.focus').getAttribute('data-id');
  await waitForPick(page,step);
  if(thinkMs)await page.clock.runFor(thinkMs);
  const selector=win?`.box[data-id="${correct}"]`:`.box:not([data-id="${correct}"])`;
  if(page.__tap)await page.locator(selector).first().tap();
  else await page.locator(selector).first().click();
  if(win)await page.clock.runFor(800);
}
async function noHorizontalOverflow(page){
  // body has overflow-x:hidden, so scrollWidth alone proves nothing: check every visible element.
  return page.evaluate(()=>Array.from(document.querySelectorAll('body *')).every(el=>{
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height||getComputedStyle(el).visibility==='hidden')return true;
    return r.left>=-1&&r.right<=window.innerWidth+1;
  }));
}
async function boxesInsideViewport(page){
  return page.evaluate(()=>Array.from(document.querySelectorAll('.box')).every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth+1;}));
}

test('every box shows the Purpurzunge symbol, never Eddie\'s head',async()=>{
  const {page,context}=await open();
  await page.locator('#startBtn').click();
  const sources=await page.locator('.box img').evaluateAll(imgs=>imgs.map(i=>i.getAttribute('src')));
  assert.equal(sources.length,2);
  assert.ok(sources.every(s=>s==='purpurzunge.png'));
  assert.equal(await page.locator('img[src*="eddie_head"]').count(),0);
  assert.equal(await page.locator('#brandTitle').textContent(),'UNAUFHALTSAM');
  assert.equal(await page.locator('#brandSub').textContent(),'PURPURZUNGE');
  assert.doesNotMatch(await page.locator('body').innerText(),/Eddies? (echte )?Zunge|Eddie's (real )?tongue/i);
  await context.close();
});

test('decision time counts only from unlock to tap (memorising and swapping excluded)',async()=>{
  const {page,context}=await open();
  // Freeze the fake clock so only page.clock.runFor advances time (no real-time drift during clicks).
  await page.clock.pauseAt(Date.now()+60000);
  await page.locator('#startBtn').click();
  await playRound(page,true,1500,10);
  await playRound(page,false,500,10);
  const report=await page.locator('#reportPanel').textContent();
  const value=label=>{
    const cells=[...report.matchAll(/([^\d]+?)(\d+(?:,\d+)?)( s)?(?=[A-ZÄÖÜØ]|$)/g)];
    const hit=cells.find(m=>m[1].trim().endsWith(label));
    assert.ok(hit,'missing '+label+' in '+report);
    return Number(hit[2].replace(',','.'));
  };
  assert.equal(value('Entscheidungen'),2);
  // The tap happens at most one 10 ms polling step after unlock: tolerance 0.03 s per value.
  assert.ok(Math.abs(value('Entscheidungszeit gesamt')-2.00)<=0.03,report);
  assert.ok(Math.abs(value('Schnellste')-0.50)<=0.03,report);
  assert.ok(Math.abs(value('Langsamste')-1.50)<=0.03,report);
  assert.match(report,/Keine Diagnose/);
  assert.doesNotMatch(report,/\bIQ\b|ADHS|ADHD|Prozentrang|percentile/i);
  assert.equal(await page.locator('.report-curve span').count(),2);
  assert.equal(await page.locator('.report-curve span.miss').count(),1);
  assert.match(report,/Erster gespeicherter Lauf/);
  await page.locator('[data-result="retry"]').click();
  await playRound(page,false,200);
  assert.match(await page.locator('#reportPanel').textContent(),/Platz 2 von 2 Läufen/);
  await context.close();
});

test('THE WALL at level 30 on a 320 px phone, test continues beyond it, no overflow',async()=>{
  const {page,context}=await open({device:'small'});
  await page.locator('#startBtn').click();
  for(let i=0;i<28;i++)await playRound(page,true);
  assert.equal(await page.locator('.box').count(),30);
  assert.equal(await page.locator('#boxesValue').textContent(),'30');
  assert.match(await page.locator('#msg').textContent(),/THE WALL · Level 30/);
  assert.equal(await page.locator('#msg').evaluate(el=>el.classList.contains('wall')),true);
  assert.equal(await noHorizontalOverflow(page),true);
  assert.equal(await boxesInsideViewport(page),true);
  const size=await page.locator('.box').first().evaluate(el=>el.getBoundingClientRect().width);
  assert.ok(size>=34,'box size '+size);
  await page.screenshot({path:path.join(shots,'wall-320.png')});
  await playRound(page,true);
  assert.equal(await page.locator('.box').count(),31);
  await playRound(page,false);
  assert.match(await page.locator('[data-result="score"]').textContent(),/^Level 31 /);
  assert.match(await page.locator('#reportPanel').textContent(),/THE WALL \(Level 30\) erreicht/);
  assert.equal(await noHorizontalOverflow(page),true);
  await context.close();
});

for(const device of ['phone','tablet','desktop']){
  test(`${device}: game, result and report usable without horizontal scrolling`,async()=>{
    const {page,context}=await open({device});
    page.__tap=device!=='desktop';     // touch devices are played with real taps
    assert.equal(await noHorizontalOverflow(page),true);
    await page.locator('#startBtn').click();
    assert.equal(await page.locator('.box img').first().isVisible(),true);
    await playRound(page,true);
    await playRound(page,true);
    assert.equal(await boxesInsideViewport(page),true);
    await page.screenshot({path:path.join(shots,`game-${device}.png`)});
    await playRound(page,false);
    assert.equal(await page.locator('[data-result="retry"]').isVisible(),true);
    assert.equal(await page.locator('#reportPanel').isVisible(),true);
    assert.equal(await noHorizontalOverflow(page),true);
    await page.screenshot({path:path.join(shots,`result-${device}.png`),fullPage:true});
    await context.close();
  });
}

test('English browsers get English UI; brand name stays UNAUFHALTSAM; ?lang=de overrides',async()=>{
  let {page,context}=await open({locale:'en-US'});
  assert.equal(await page.evaluate(()=>document.documentElement.lang),'en');
  await page.locator('#startBtn').click();
  await waitForPick(page);
  assert.match(await page.locator('#msg').textContent(),/Pick the box that was marked/);
  await page.locator('.box:not(.good)').first().click();
  await playRound(page,false).catch(()=>{});
  const text=await page.locator('body').textContent();
  assert.match(text,/UNAUFHALTSAM/);
  assert.match(text,/Performance report/);
  await context.close();
  ({page,context}=await open({locale:'en-US',query:'?lang=de'}));
  assert.match(await page.locator('body').textContent(),/Merke dir die markierte Box/);
  await context.close();
});

test('white-label: a different config changes brand, symbol and colour without code changes',async()=>{
  const {page,context}=await open({config:{
    brandTitle:'ACME FOCUS',brandSub:'ACME GMBH',pageTitle:'ACME FOCUS',brandColor:'#123456',
    symbolFiles:['logo.png'],id:'leaderboard_eddie-v1',clientVersion:'acme-1',duelsEnabled:false,
    texts:{de:{intro:'ACME Konzentrationstest.'}}
  }});
  await page.locator('#startBtn').click();
  assert.equal(await page.title(),'ACME FOCUS');
  assert.equal(await page.locator('#brandTitle').textContent(),'ACME FOCUS');
  assert.equal(await page.locator('.notice').textContent(),'ACME Konzentrationstest.');
  assert.equal(await page.locator('.box img').first().getAttribute('src'),'logo.png');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),'#123456');
  assert.equal(await page.locator('#duelPanel').isVisible(),false);
  await context.close();
});

test('duel panel offers a challenge; invalid names are refused before any write',async()=>{
  const {page,context}=await open();
  assert.equal(await page.locator('#duelPanel').isVisible(),true);
  await page.locator('#duelName').fill('a');
  await page.locator('#duelActionBtn').click();
  assert.match(await page.locator('#duelStatus').textContent(),/2 bis 15 Zeichen/);
  assert.deepEqual(await page.evaluate(()=>window.writes),[]);
  await context.close();
});

test('unknown or malformed duel links fall back to the solo test',async()=>{
  const {page,context}=await open({query:'?duel=not-valid'});
  assert.match(await page.locator('#duelText').textContent(),/gibt es nicht/);
  assert.equal(await page.locator('#startBtn').isVisible(),true);
  await context.close();
});

test('box labels follow grid positions, so assistive tech cannot reveal the target after swapping',async()=>{
  const {page,context}=await open();
  await page.locator('#startBtn').click();
  await playRound(page,true);
  await waitForPick(page);
  const labels=await page.locator('.box').evaluateAll(boxes=>boxes.map(b=>b.getAttribute('aria-label')));
  assert.deepEqual(labels,labels.map((_,i)=>'Box '+(i+1)));
  await context.close();
});

test('if the symbol image cannot load, boxes show a text fallback',async()=>{
  const {page,context}=await open();
  await page.route(base+'/purpurzunge.png',route=>route.abort());
  await page.reload();
  await page.locator('#startBtn').click();
  assert.equal(await page.locator('.box .fallback').count(),2);
  assert.equal((await page.locator('.box .fallback').first().textContent()),'FOKUS');
  await context.close();
});

test('duel link: created atomically, shared natively, else copied, else selectable',async()=>{
  const {page,context}=await open();
  await page.evaluate(()=>{navigator.share=async p=>{window.sharedDuel=p;};});
  await page.locator('#duelName').fill('Kesch');
  await page.locator('#duelActionBtn').click();
  await page.waitForFunction(()=>/[?]duel=[A-Za-z0-9]{20}$/.test(document.getElementById('duelLink').value));
  const writes=await page.evaluate(()=>window.writes);
  assert.equal(writes.length,2);
  assert.deepEqual(Object.keys(writes[0]).sort(),['createdAt','guestUid','hostUid','seed','startAt','status','v']);
  assert.equal(writes[1].name,'KESCH'); assert.equal(writes[1].role,'host');
  const link=await page.locator('#duelLink').inputValue();
  await page.locator('#duelShareBtn').click();
  assert.equal(await page.evaluate(()=>window.sharedDuel.url),link);
  await page.evaluate(()=>{navigator.share=undefined;Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.copiedDuel=v;}},configurable:true});});
  await page.locator('#duelShareBtn').click();
  assert.equal(await page.evaluate(()=>window.copiedDuel),link);
  assert.match(await page.locator('#duelStatus').textContent(),/Link kopiert/);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
  await page.locator('#duelShareBtn').click();
  assert.match(await page.locator('#duelStatus').textContent(),/markierten Link/);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'duelLink');
  await context.close();
});
