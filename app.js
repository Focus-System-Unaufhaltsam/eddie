/* UNAUFHALTSAM app: solo test, 1 vs 1 duel, ranking, performance report.
   Rules and maths live in focus-core.js, texts in i18n.js, branding in config.js. */
window.addEventListener('DOMContentLoaded',()=>{
'use strict';

const CONFIG=window.UNAUFHALTSAM_CONFIG||{};
const Core=window.FocusCore;
const I18N=window.UnaufhaltsamI18n;
const t=I18N.t;

const APP_VERSION=CONFIG.clientVersion||'unaufhaltsam-v4.0-duel';
const LEADERBOARD_COLLECTION=CONFIG.id||'leaderboard_eddie-v1';
const DUEL_COLLECTION=CONFIG.duelCollection||'duels_v1';

const BEST_KEY='eddie_unaufhaltsam_best_boxes_v4';
const LOCAL_LB_KEY='eddie_unaufhaltsam_wall_v1';
const CONSENT_KEY='eddie_analytics_consent_v2';
const FIRST_TOUCH_KEY='eddie_first_touch_v1';
const HISTORY_KEY='unaufhaltsam_runs_v1';
const DUEL_NAME_KEY='unaufhaltsam_duel_name_v1';

const SYMBOL_FILES=CONFIG.symbolFiles||['purpurzunge.png'];

let firebaseConfig={
  apiKey:'AIzaSyC0olKESyTP0rXUlnjGstLlGN50I1m_O2A',
  authDomain:'mg-challenge.firebaseapp.com',
  projectId:'mg-challenge',
  storageBucket:'mg-challenge.firebasestorage.app',
  messagingSenderId:'472289048663',
  appId:'1:472289048663:web:4d2cdb6f868ac9c32c4b12',
  measurementId:'G-4KYDE7P5W8'
};

// Local development only: connect to the Firebase emulator, never to production data.
const LOCAL_HOST=['127.0.0.1','localhost'].includes(location.hostname);
const USE_EMULATOR=LOCAL_HOST&&new URLSearchParams(location.search).get('emulator')==='1';
if(USE_EMULATOR){
  firebaseConfig=Object.assign({},firebaseConfig,{projectId:'demo-unaufhaltsam',authDomain:'demo-unaufhaltsam.firebaseapp.com'});
}

const $=id=>document.getElementById(id);

const grid=$('grid');
const msg=$('msg');
const startBtn=$('startBtn');
const resetBtn=$('resetBtn');
const boxesValue=$('boxesValue');
const bestValue=$('bestValue');
const entryPanel=$('entryPanel');
const nameInput=$('nameInput');
const saveScoreBtn=$('saveScoreBtn');
const saveMsg=$('saveMsg');
const salesPanel=$('salesPanel');
const leaderboardList=$('leaderboardList');
const merchBtn=$('merchBtn');
const consentPanel=$('consentPanel');
const allowAnalyticsBtn=$('allowAnalyticsBtn');
const denyAnalyticsBtn=$('denyAnalyticsBtn');
const privacySettingsBtn=$('privacySettingsBtn');
const resultPanel=$('resultPanel');
const reportPanel=$('reportPanel');
const countdownEl=$('countdown');
const opponentStat=$('opponentStat');
const opponentValue=$('opponentValue');
const opponentLabel=$('opponentLabel');

const duelPanel=$('duelPanel');
const duelHeadline=$('duelHeadline');
const duelText=$('duelText');
const duelForm=$('duelForm');
const duelName=$('duelName');
const duelActionBtn=$('duelActionBtn');
const duelLinkBox=$('duelLinkBox');
const duelLink=$('duelLink');
const duelShareBtn=$('duelShareBtn');
const duelStatus=$('duelStatus');
const duelScore=$('duelScore');
const duelLeaveBtn=$('duelLeaveBtn');

/* ---------- branding (white-label) ---------- */
function applyBranding(){
  if(CONFIG.pageTitle)document.title=CONFIG.pageTitle;
  if(CONFIG.brandTitle)$('brandTitle').textContent=CONFIG.brandTitle;
  if(CONFIG.brandSub)$('brandSub').textContent=CONFIG.brandSub;
  $('footBrand').textContent=[CONFIG.brandSub,CONFIG.brandTitle].filter(Boolean).join(' · ');
  if(CONFIG.brandColor&&/^#[0-9a-fA-F]{3,8}$/.test(CONFIG.brandColor)){
    document.documentElement.style.setProperty('--accent',CONFIG.brandColor);
    const meta=document.querySelector('meta[name="theme-color"]');
    if(meta)meta.content=CONFIG.brandColor;
  }
  I18N.apply();
}
applyBranding();

let db=null;
let auth=null;
let dbRef=null;
let analytics=null;
let analyticsAllowed=false;
let firebaseReady=false;
let cachedLB=[];
let duelApi=null;

let symbolSrc='';
let level=Core.START_LEVEL;
let best=UnaufhaltsamResults.bestScore(BEST_KEY);

let plan=null;
let correctId=null;
let locked=true;
let roundToken=0;
let order=[];

let lastResult=0;
let runStartedAt=0;
let runActive=false;
let savingRank=false;
let decisionStartedAt=0;
let decisions=[];          // {level, ms, hit}
let runMode='solo';        // 'solo' | 'duel'
let lastRunForfeit=false;  // aborted duel runs are never offered for the ranking

let pageStartedAt=Date.now();
let lastVisibleAt=Date.now();
let visibleSeconds=0;
const scrollMarks=new Set();

const results=UnaufhaltsamResults.create({
  host:$('resultContent'),
  bestKey:BEST_KEY,
  variant:'eddie-live',
  t:t,
  decimalComma:I18N.lang==='de',
  levelForScore:value=>value,
  canRank:result=>result.level>=(CONFIG.minScoreToSave||4)&&!lastRunForfeit,
  onRetry:()=>{leaveDuelView();start(true);},
  onRank:()=>{
    entryPanel.classList.add('show');
    nameInput.focus({preventScroll:true});
  }
});

// Reuse the existing consent-gated Firebase Analytics instance and source parameters.
window.unaufhaltsamAnalytics={
  logEvent:(name,params)=>{
    if(['game_over','retry_clicked','share_clicked'].includes(name))track(name,params);
  }
};

/* ---------- helpers & analytics (unchanged behaviour) ---------- */
function clean(value,max=100){ return String(value??'').trim().slice(0,max); }
function getHost(value){ try{return new URL(value).hostname.replace(/^www\./,'');}catch{return '';} }
function getPath(value){ try{return new URL(value).pathname;}catch{return '';} }
function randomId(){
  try{ return crypto.randomUUID().replace(/-/g,'').slice(0,32); }
  catch{ return (String(Date.now())+String(Math.random()).replace(/\D/g,'')).slice(0,32); }
}

const browserSessionId=sessionStorage.getItem('eddie_session_id')||randomId();
sessionStorage.setItem('eddie_session_id',browserSessionId);

function detectTouch(){
  const query=new URLSearchParams(location.search);
  const referrerHost=getHost(document.referrer);
  let source=clean(query.get('utm_source'),50);
  let medium=clean(query.get('utm_medium'),50);
  if(!source){
    if(referrerHost.includes('tiktok')){source='tiktok';medium='social';}
    else if(referrerHost.includes('instagram')){source='instagram';medium='social';}
    else if(referrerHost.includes('facebook')){source='facebook';medium='social';}
    else if(referrerHost.includes('youtube')||referrerHost.includes('youtu.be')){source='youtube';medium='video';}
    else if(referrerHost.includes('reddit')){source='reddit';medium='social';}
    else if(referrerHost.includes('google')){source='google';medium='organic';}
    else if(referrerHost){source=referrerHost;medium='referral';}
    else{source=query.get('duel')?'duel_invite':'direct';medium=query.get('duel')?'invite':'none';}
  }
  return{
    source:source||'direct', medium:medium||'none',
    campaign:clean(query.get('utm_campaign'),100)||'none',
    content:clean(query.get('utm_content'),100)||'none',
    term:clean(query.get('utm_term'),100)||'none',
    referrer_host:referrerHost||'direct'
  };
}
const currentTouch=detectTouch();
let firstTouch=null;
try{ firstTouch=JSON.parse(localStorage.getItem(FIRST_TOUCH_KEY)||'null'); }catch{ firstTouch=null; }
if(!firstTouch){
  firstTouch={...currentTouch,created_at:Date.now()};
  try{ localStorage.setItem(FIRST_TOUCH_KEY,JSON.stringify(firstTouch)); }catch{}
}

function deviceType(){
  const width=Math.min(screen.width,window.innerWidth);
  if(width<768)return 'mobile';
  if(width<1100)return 'tablet';
  return 'desktop';
}

function baseParams(){
  return{
    app_version:APP_VERSION, browser_session_id:browserSessionId,
    current_source:currentTouch.source, current_medium:currentTouch.medium,
    current_campaign:currentTouch.campaign, current_content:currentTouch.content,
    current_term:currentTouch.term, current_referrer_host:currentTouch.referrer_host,
    first_source:firstTouch.source||'direct', first_medium:firstTouch.medium||'none',
    first_campaign:firstTouch.campaign||'none',
    page_path:location.pathname, page_title:document.title,
    device_type:deviceType(),
    viewport_width:window.innerWidth, viewport_height:window.innerHeight,
    screen_width:screen.width, screen_height:screen.height,
    language:navigator.language||'unknown', ui_language:I18N.lang
  };
}

function track(eventName,params={}){
  if(!analyticsAllowed||!analytics)return;
  try{
    analytics.logEvent(eventName,{
      ...baseParams(), ...params,
      ...(new URLSearchParams(location.search).get('analytics_debug')==='1'?{debug_mode:true}:{})
    });
  }catch(error){ console.warn('ANALYTICS EVENT FAILED:',eventName,error); }
}

function openConsent(){ consentPanel.classList.remove('hide'); denyAnalyticsBtn.focus({preventScroll:true}); }
function saveConsent(value){ localStorage.setItem(CONSENT_KEY,value); location.reload(); }
allowAnalyticsBtn.addEventListener('click',()=>saveConsent('granted'));
denyAnalyticsBtn.addEventListener('click',()=>saveConsent('denied'));
privacySettingsBtn.addEventListener('click',openConsent);

function initializeAnalyticsFromConsent(){
  const consent=localStorage.getItem(CONSENT_KEY);
  analyticsAllowed=consent==='granted'&&!USE_EMULATOR;
  if(analyticsAllowed){
    try{
      analytics=firebase.analytics();
      analytics.setAnalyticsCollectionEnabled(true);
      track('game_page_loaded',{screen_name:'unaufhaltsam_game'});
    }catch(error){
      console.warn('ANALYTICS INIT FAILED:',error);
      analytics=null; analyticsAllowed=false;
    }
  }else{
    analytics=null; analyticsAllowed=false;
    if(!consent)openConsent();
  }
}

function wait(ms){ return new Promise(resolve=>setTimeout(resolve,ms)); }
function frame(){ return new Promise(resolve=>requestAnimationFrame(resolve)); }

function hud(){
  boxesValue.textContent=level;
  bestValue.textContent=best||0;
}

function setMessage(text,wall=false){
  msg.textContent=text;
  msg.classList.toggle('wall',!!wall);
}

/* ---------- symbol + grid ---------- */
function loadSymbol(files,index=0){
  if(index>=files.length){ symbolSrc=''; renderBoxes(false); return; }
  const image=new Image();
  image.onload=()=>{ symbolSrc=files[index]; $('brandMark').src=files[index]; renderBoxes(false); };
  image.onerror=()=>loadSymbol(files,index+1);
  image.src=files[index];
}

function fallbackNode(){
  const fallback=document.createElement('div');
  fallback.className='fallback';
  fallback.textContent=t('boxFallback');
  return fallback;
}

function boxNode(id,position){
  const button=document.createElement('button');
  button.type='button';
  button.className='box';
  button.dataset.id=String(id);
  // Label by current grid position, never by box identity: a label must not reveal the target after swapping.
  button.setAttribute('aria-label',t('box',{n:position+1}));
  if(symbolSrc){
    const image=document.createElement('img');
    image.src=symbolSrc;
    image.alt='';
    image.decoding='async';
    image.draggable=false;
    image.onerror=()=>{ image.remove(); if(!button.querySelector('.fallback'))button.appendChild(fallbackNode()); };
    button.appendChild(image);
  }else{
    button.appendChild(fallbackNode());
  }
  button.addEventListener('click',()=>pick(id,button));
  return button;
}

function applyLayout(count){
  const available=Math.max(120,grid.clientWidth||grid.parentElement.clientWidth-24);
  const gap=available<420?8:10;
  const geometry=Core.layout(count,available,82,gap);
  grid.style.setProperty('--box',geometry.box+'px');
  grid.style.setProperty('--gap',geometry.gap+'px');
  grid.style.gridTemplateColumns='repeat('+geometry.cols+', var(--box))';
}

function renderBoxes(showFocus){
  if(!order.length)return;
  applyLayout(order.length);
  grid.innerHTML='';
  order.forEach((id,position)=>{
    const button=boxNode(id,position);
    if(showFocus&&id===correctId)button.classList.add('focus');
    grid.appendChild(button);
  });
}

window.addEventListener('resize',()=>{ if(order.length)applyLayout(order.length); });

function positions(){
  const map=new Map();
  Array.from(grid.children).forEach(node=>map.set(Number(node.dataset.id),node.getBoundingClientRect()));
  return map;
}

async function visibleSwap(a,b,duration){
  const first=positions();
  const temporary=order[a];
  order[a]=order[b];
  order[b]=temporary;
  renderBoxes(false);
  const nodes=Array.from(grid.children);
  nodes.forEach(node=>{
    const id=Number(node.dataset.id);
    const before=first.get(id);
    if(!before)return;
    const after=node.getBoundingClientRect();
    node.style.transition='none';
    node.style.transform='translate('+(before.left-after.left)+'px,'+(before.top-after.top)+'px)';
    if(id===order[a]||id===order[b])node.classList.add('swapping');
  });
  grid.offsetHeight;
  await frame();
  nodes.forEach(node=>{
    node.style.transition='transform '+duration+'ms cubic-bezier(.2,.8,.2,1), outline .16s ease, opacity .16s ease';
    node.style.transform='translate(0,0)';
  });
  await wait(duration);
  nodes.forEach(node=>{
    node.style.transition='';
    node.style.transform='';
    node.classList.remove('swapping');
  });
}

/* ---------- run ---------- */
function randomFor(currentLevel){
  if(runMode==='duel'&&duel&&Number.isInteger(duel.seed))return Core.duelRandom(duel.seed,currentLevel);
  return Math.random;
}

function start(isReplay=false,mode='solo'){
  if(runActive)return;
  isReplay=isReplay===true;
  runMode=mode;
  runActive=true;
  resultPanel.classList.add('hide');
  grid.classList.remove('hide');
  reportPanel.innerHTML='';
  results.start();

  level=Core.START_LEVEL;
  lastResult=0;
  decisions=[];
  runStartedAt=Date.now();

  track('game_start',{starting_boxes:Core.START_LEVEL,replay:isReplay,mode});

  entryPanel.classList.remove('show');
  salesPanel.classList.remove('show');
  saveMsg.textContent='';
  startBtn.classList.add('hide');
  document.body.classList.add('running');
  const board=document.querySelector('.board');
  if(board){
    const top=board.getBoundingClientRect().top;
    if(top<0||top>window.innerHeight*0.4)board.scrollIntoView({block:'start'});
  }
  buildRound();
}

function buildRound(){
  if(!runActive)return;
  const token=++roundToken;
  locked=true;
  plan=Core.planRound(level,randomFor(level));
  order=Array.from({length:plan.count},(_,index)=>index);
  correctId=plan.correctId;
  hud();
  renderBoxes(true);
  if(level===Core.WALL_LEVEL){
    setMessage(t('wall',{level}),true);
    track('wall_reached',{boxes:level,mode:runMode});
  }else if(Core.isWall(level)){
    setMessage(t('wall',{level}),true);
  }else{
    setMessage(t('remember'));
  }
  setTimeout(()=>{
    if(token!==roundToken)return;
    renderBoxes(false);
    shuffle(token);
  },plan.memoryMs);
}

async function shuffle(token){
  setMessage(t('swapping'),Core.isWall(level));
  for(const [a,b] of plan.swaps){
    if(token!==roundToken)return;
    await visibleSwap(a,b,plan.moveMs);
    await wait(plan.gapMs);
  }
  if(token!==roundToken)return;
  locked=false;
  decisionStartedAt=performance.now();
  setMessage(t('pick'),Core.isWall(level));
}

function decisionTotals(){
  const ms=decisions.reduce((sum,d)=>sum+d.ms,0);
  return {decisions:decisions.length,decisionMs:Math.round(ms)};
}

function endRun(finalLevel,{forfeit=false}={}){
  if(!runActive)return;
  runActive=false;
  locked=true;
  roundToken++;
  lastRunForfeit=!!forfeit;
  // An abandoned duel run shows its level but never becomes the stored best (it is not rank-eligible).
  const result=results.finish(forfeit?0:finalLevel,finalLevel);
  best=result.bestScore;
  lastResult=finalLevel;
  if(result.isNewBest)track('personal_best',{boxes:best});
  // Keep the old event for historical continuity. New dashboards use game_over.
  track('game_end',{
    boxes:finalLevel,
    rounds:Math.max(0,finalLevel-2),
    run_duration_seconds:Math.max(1,Math.round(result.durationMs/1000)),
    personal_best:best
  });
  runStartedAt=0;
  document.body.classList.remove('running');
  hud();

  const totals=decisionTotals();
  let history=[];
  try{ history=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]'); }catch{ history=[]; }
  const runRecord={level:finalLevel,decisions:totals.decisions,totalDecisionMs:totals.decisionMs,at:Date.now(),mode:runMode};
  const comparison=Core.compareWithHistory(runRecord,history);
  try{ localStorage.setItem(HISTORY_KEY,JSON.stringify(Core.appendHistory(history,runRecord))); }catch{}
  renderReport(finalLevel,comparison);

  entryPanel.classList.remove('show');
  salesPanel.classList.add('show');
  grid.classList.add('hide');
  startBtn.classList.add('hide');
  resultPanel.classList.remove('hide');

  if(runMode==='duel')duelRunEnded(finalLevel,totals,forfeit);
  results.focus();
}

function pick(id,element){
  if(locked)return;
  locked=true;
  const ms=Math.max(0,performance.now()-decisionStartedAt);
  const hit=id===correctId;
  decisions.push({level,ms,hit});

  Array.from(grid.children).forEach(node=>{
    if(Number(node.dataset.id)===correctId)node.classList.add('good');
  });

  if(hit){
    element.classList.add('good');
    level++;
    track('round_completed',{boxes:level,round_number:level-2});
    if(runMode==='duel')duelProgress();
    setMessage(t('hit'));
    const token=roundToken;
    setTimeout(()=>{ if(runActive&&token===roundToken)buildRound(); },760);
    return;
  }

  element.classList.add('bad');
  const finalLevel=level;
  hud();
  setMessage(t('runEnded',{level:finalLevel}));
  endRun(finalLevel);
}

/* ---------- performance report (measured values only) ---------- */
function cell(label,value){
  const node=document.createElement('div');
  node.className='report-cell';
  const l=document.createElement('div'); l.className='label'; l.textContent=label;
  const v=document.createElement('b'); v.textContent=value;
  node.append(l,v);
  return node;
}

function renderReport(finalLevel,comparison){
  reportPanel.innerHTML='';
  const stats=Core.decisionStats(decisions.map(d=>d.ms));
  const fmt=I18N.formatSeconds;
  const title=document.createElement('h3');
  title.textContent=t('reportTitle');
  reportPanel.appendChild(title);

  if(Core.isWall(finalLevel)){
    const wall=document.createElement('div');
    wall.className='report-wall';
    wall.textContent=t('reportWall');
    reportPanel.appendChild(wall);
  }

  const gridNode=document.createElement('div');
  gridNode.className='report-grid';
  gridNode.append(
    cell(t('reportLevel'),String(finalLevel)),
    cell(t('reportDecisions'),String(stats.count)),
    cell(t('reportTotal'),fmt(stats.totalMs)),
    cell(t('reportMean'),fmt(stats.meanMs)),
    cell(t('reportMedian'),fmt(stats.medianMs)),
    cell(t('reportFastest'),fmt(stats.minMs)),
    cell(t('reportSlowest'),fmt(stats.maxMs)),
    cell(t('reportSpread'),fmt(stats.sdMs))
  );
  reportPanel.appendChild(gridNode);

  if(decisions.length){
    const curveLabel=document.createElement('div');
    curveLabel.className='label';
    curveLabel.textContent=t('reportCurve');
    const curve=document.createElement('div');
    curve.className='report-curve';
    curve.setAttribute('role','img');
    curve.setAttribute('aria-label',t('reportCurve'));
    const max=Math.max(1,...decisions.map(d=>d.ms));
    decisions.forEach(d=>{
      const bar=document.createElement('span');
      bar.style.height=Math.max(3,Math.round(d.ms/max*100))+'%';
      if(!d.hit)bar.className='miss';
      bar.title='Level '+d.level+': '+fmt(d.ms);
      curve.appendChild(bar);
    });
    reportPanel.append(curveLabel,curve);
  }

  const historyLabel=document.createElement('div');
  historyLabel.className='label';
  historyLabel.textContent=t('reportHistory');
  reportPanel.appendChild(historyLabel);
  const list=document.createElement('ul');
  if(!comparison.runs){
    const li=document.createElement('li'); li.textContent=t('reportHistoryNone'); list.appendChild(li);
  }else{
    [
      t('reportHistoryRank',{rank:comparison.rank,of:comparison.ofRuns}),
      t('reportHistoryBest',{level:comparison.bestLevel}),
      t('reportHistoryMeanLevel',{level:I18N.lang==='de'?String(comparison.meanLevel).replace('.',','):comparison.meanLevel}),
      t('reportHistoryMeanDecision',{time:fmt(comparison.meanDecisionMs)})
    ].forEach(text=>{ const li=document.createElement('li'); li.textContent=text; list.appendChild(li); });
  }
  reportPanel.appendChild(list);

  const note=document.createElement('p');
  note.className='report-note';
  note.textContent=t('reportNote');
  reportPanel.appendChild(note);
}

/* ---------- ranking (unchanged schema) ---------- */
function safeName(value){ return value.trim().toUpperCase().replace(/[^A-Z0-9_]/g,'').slice(0,15); }
function safeHandle(value){ return value.trim().replace(/^@/,'').replace(/[^A-Za-z0-9._]/g,'').slice(0,30); }
function makeDocId(){ return auth&&auth.currentUser?'PLAYER_'+auth.currentUser.uid:''; }

function localLeaderboard(){
  try{ return JSON.parse(localStorage.getItem(LOCAL_LB_KEY)||'[]'); }catch{ return []; }
}

function writeLocal(entry){
  const list=localLeaderboard().filter(item=>item.name!==entry.name);
  list.push(entry);
  list.sort((a,b)=>b.boxes-a.boxes||a.time-b.time);
  localStorage.setItem(LOCAL_LB_KEY,JSON.stringify(list.slice(0,10)));
  renderLeaderboard(list);
}

function renderLeaderboard(list=cachedLB){
  const rows=(list||[]).slice(0,CONFIG.maxLeaderboardEntries||10);
  leaderboardList.innerHTML='';
  if(!rows.length){
    const row=document.createElement('div'); row.className='row';
    const span=document.createElement('span'); span.textContent=t('noNames');
    const b=document.createElement('b'); b.textContent=t('ready');
    row.append(span,b); leaderboardList.appendChild(row);
    return;
  }
  rows.forEach((entry,index)=>{
    const value=entry.score||entry.boxes||0;
    const row=document.createElement('div'); row.className='row';
    const span=document.createElement('span');
    span.append('#'+(index+1)+' ');
    const name=document.createElement('b'); name.textContent=String(entry.name||'PLAYER').slice(0,15);
    span.appendChild(name);
    const score=document.createElement('b'); score.textContent=t('unit')+' '+value;
    row.append(span,score);
    leaderboardList.appendChild(row);
  });
}

async function saveScore(){
  const handle=safeHandle(nameInput.value);
  const name=safeName(handle);
  const result=results.getResult();
  if(!lastResult||!result||!result.isNewBest||savingRank)return;
  if(!handle||handle.length<2||!name||name.length<2){ saveMsg.textContent=t('saveNameShort'); return; }
  if(lastResult<4){ saveMsg.textContent=t('saveTooLow'); return; }

  savingRank=true;
  saveScoreBtn.disabled=true;
  saveMsg.textContent=t('saving');
  const scoreValue=Math.max(4,Math.min(30,lastResult));
  const roundsValue=Math.max(1,Math.min(29,lastResult-2));
  const localEntry={name,boxes:scoreValue,time:Date.now()};

  try{
    if(firebaseReady&&dbRef&&auth&&auth.currentUser){
      const docId=makeDocId();
      const data={
        name, platform:'OTHER', socialHandle:handle, socialDisplay:'@'+handle,
        docId, socialKey:docId, score:scoreValue, time:66.669, rounds:roundsValue,
        sessionId:randomId(), clientVersion:APP_VERSION,
        userAgent:navigator.userAgent.slice(0,160),
        timestamp:firebase.firestore.FieldValue.serverTimestamp()
      };
      const playerRef=dbRef.doc(docId);
      const previous=await playerRef.get();
      if(previous.exists&&scoreValue<=previous.data().score){
        if(results.getResult()===result)saveMsg.textContent=t('saveNotHigher');
        return;
      }
      await playerRef.set(data,{merge:false});
      track('score_saved',{boxes:scoreValue,rounds:roundsValue,storage_type:'firebase'});
      saveMsg.textContent=t('saved');
    }else{
      writeLocal(localEntry);
      track('score_saved',{boxes:scoreValue,rounds:roundsValue,storage_type:'local'});
      saveMsg.textContent=t('savedLocal');
    }
    if(results.getResult()===result)entryPanel.classList.remove('show');
  }catch(error){
    console.warn('FIREBASE SAVE FAILED:',error);
    writeLocal(localEntry);
    track('score_save_failed',{boxes:scoreValue});
    saveMsg.textContent=t('savedLocal');
  }finally{
    savingRank=false;
    saveScoreBtn.disabled=false;
  }
}

/* ---------- 1 vs 1 duel ---------- */
const duelIdFromUrl=new URLSearchParams(location.search).get('duel');
let duel=null;            // {id, seed, role, opponentUid, unsubscribe, ...}
let duelPlayers={};
let duelDoc=null;
const lastSeen={};
let heartbeatTimer=0;
let staleTimer=0;
let countdownTimer=0;
let countdownActive=false;  // duel countdown running: no solo start, no reset
let authReady=null;       // Promise resolved when anonymous auth is done

function duelUrl(id){
  const url=new URL(location.href);
  url.search=''; url.hash='';
  url.searchParams.set('duel',id);
  return url.href;
}

function setDuelStatus(text){ duelStatus.textContent=text||''; }

function showDuelForm(buttonText,handler){
  duelForm.classList.remove('hide');
  duelActionBtn.textContent=buttonText;
  duelActionBtn.disabled=false;
  duelActionBtn.onclick=handler;
  try{ duelName.value=duelName.value||localStorage.getItem(DUEL_NAME_KEY)||''; }catch{}
}

function readDuelName(){
  const name=safeName(duelName.value);
  if(name.length<2){ setDuelStatus(t('duelNameInvalid')); duelName.focus(); return ''; }
  try{ localStorage.setItem(DUEL_NAME_KEY,name); }catch{}
  return name;
}

function resetDuelPanel(){
  duelHeadline.classList.add('hide');
  duelHeadline.classList.remove('win');
  duelLinkBox.classList.add('hide');
  duelScore.classList.add('hide');
  duelScore.innerHTML='';
  duelLeaveBtn.classList.add('hide');
  duelText.textContent=t('duelIntro');
  setDuelStatus('');
  showDuelForm(t('duelCreate'),createDuel);
}

function leaveDuelView(){
  if(!duel)return;
  if(duel.unsubscribe)duel.unsubscribe();
  clearInterval(heartbeatTimer); clearInterval(staleTimer); clearTimeout(countdownTimer);
  countdownActive=false;
  duel=null; duelPlayers={}; duelDoc=null;
  opponentStat.classList.add('hide');
  countdownEl.classList.add('hide');
  if(duelIdFromUrl){
    const url=new URL(location.href); url.searchParams.delete('duel');
    history.replaceState(null,'',url.pathname+url.search+url.hash);
  }
  resetDuelPanel();
}

duelLeaveBtn.addEventListener('click',()=>{
  if(runActive)return;
  leaveDuelView();
  startBtn.classList.remove('hide');
  resultPanel.classList.add('hide');
  grid.classList.remove('hide');
});

async function ensureDuelApi(){
  if(!duelApi||!authReady)throw new Error('offline');
  await authReady;
  if(!auth.currentUser)throw new Error('offline');
  return duelApi;
}

async function createDuel(){
  const name=readDuelName();
  if(!name)return;
  duelActionBtn.disabled=true;
  setDuelStatus(t('duelCreating'));
  try{
    const api=await ensureDuelApi();
    const created=await api.createDuel(name);
    track('duel_created',{});
    openDuel(created.id,'host');
  }catch(error){
    console.warn('DUEL CREATE FAILED:',error);
    setDuelStatus(t('duelOffline'));
    duelActionBtn.disabled=false;
  }
}

async function shareDuelLink(){
  const link=duelLink.value;
  if(typeof navigator.share==='function'){
    try{ await navigator.share({text:t('duelShareText'),url:link}); return; }
    catch(error){ if(error&&error.name==='AbortError')return; }
  }
  try{ await navigator.clipboard.writeText(link); setDuelStatus(t('duelCopied')); }
  catch{ duelLink.focus(); duelLink.select(); setDuelStatus(t('duelCopyManual')); }
}
duelShareBtn.addEventListener('click',shareDuelLink);

function opponentUid(){
  if(!duel||!duelDoc)return '';
  return duel.role==='host'?(duelDoc.guestUid||''):(duelDoc.hostUid||'');
}

function myUid(){ return auth&&auth.currentUser?auth.currentUser.uid:''; }

function openDuel(id,role){
  if(duel&&duel.unsubscribe)duel.unsubscribe();
  duel={id,role,seed:null,startedLocally:false,finishedLocally:false,resultShown:false};
  duelPlayers={}; duelDoc=null;
  duel.unsubscribe=duelApi.watch(id,onDuelSnapshot,onPlayersSnapshot,()=>setDuelStatus(t('duelOffline')));
  clearInterval(staleTimer);
  staleTimer=setInterval(checkStale,5000);
  if(role==='host'){
    duelForm.classList.add('hide');
    duelLinkBox.classList.remove('hide');
    duelLink.value=duelUrl(id);
    duelText.textContent=t('duelLinkReady');
    setDuelStatus(t('duelWaiting'));
  }
}

function startedKey(){ return 'unaufhaltsam_duel_started_'+(duel?duel.id:''); }

function onDuelSnapshot(doc){
  if(!duel)return;
  if(!doc){ setDuelStatus(t('duelNotFound')); return; }
  duelDoc=doc;
  duel.seed=doc.seed;
  maybeStartDuel();
  updateDuelView();
}

function onPlayersSnapshot(players,changedIds){
  if(!duel)return;
  duelPlayers=players;
  const now=Date.now();
  changedIds.forEach(id=>{ lastSeen[id]=now; });
  Object.keys(players).forEach(id=>{ if(!lastSeen[id])lastSeen[id]=now; });
  maybeStartDuel();
  updateDuelView();
}

function bothPresent(){
  return duelDoc&&duelDoc.hostUid&&duelDoc.guestUid&&duelPlayers[duelDoc.hostUid]&&duelPlayers[duelDoc.guestUid];
}

function maybeStartDuel(){
  if(!duel||!duelDoc)return;
  if(duelDoc.status==='full'&&bothPresent()&&!duel.startRequested){
    duel.startRequested=true;
    const current=duel;
    duelApi.startDuel(duel.id).then(ok=>{ if(!ok&&duel===current)current.startRequested=false; });
  }
  if(duelDoc.status!=='running'||!duelDoc.startAt||duel.startedLocally)return;
  const mine=duelPlayers[myUid()];
  if(!mine)return;
  duel.startedLocally=true;
  if(mine.finished){ duel.finishedLocally=true; return; }
  let startedBefore=false;
  try{ startedBefore=sessionStorage.getItem(startedKey())==='1'; }catch{}
  if(startedBefore||mine.decisions>0){
    // Page was reloaded during a running duel: the run cannot be resumed fairly, the level reached counts.
    duel.finishedLocally=true;
    duelApi.finish(duel.id,{level:mine.level,decisions:mine.decisions,decisionMs:mine.decisionMs,forfeit:true}).catch(()=>{});
    return;
  }
  runCountdown();
}

function runCountdown(){
  if(runActive){ roundToken++; runActive=false; }
  duelForm.classList.add('hide');
  duelLinkBox.classList.add('hide');
  resultPanel.classList.add('hide');
  grid.classList.remove('hide');
  startBtn.classList.add('hide');
  let n=3;
  countdownEl.classList.remove('hide');
  const tick=()=>{
    if(!duel)return;
    if(n<=0){
      countdownActive=false;
      countdownEl.classList.add('hide');
      try{ sessionStorage.setItem(startedKey(),'1'); }catch{}
      startHeartbeat();
      start(false,'duel');
      return;
    }
    countdownEl.textContent=t('duelCountdown',{n});
    n--;
    countdownTimer=setTimeout(tick,1000);
  };
  clearTimeout(countdownTimer);
  countdownActive=true;
  tick();
}

function startHeartbeat(){
  clearInterval(heartbeatTimer);
  heartbeatTimer=setInterval(()=>{
    if(!duel||duel.finishedLocally){ clearInterval(heartbeatTimer); return; }
    duelApi.heartbeat(duel.id).catch(()=>{});
  },15000);
}

function duelProgress(){
  if(!duel)return;
  const totals=decisionTotals();
  duelApi.progress(duel.id,{level,decisions:totals.decisions,decisionMs:totals.decisionMs}).catch(error=>console.warn('DUEL PROGRESS FAILED:',error));
}

function duelRunEnded(finalLevel,totals,forfeit){
  if(!duel)return;
  duel.finishedLocally=true;
  clearInterval(heartbeatTimer);
  duel.localFinal={level:finalLevel,decisions:totals.decisions,decisionMs:totals.decisionMs,forfeit:!!forfeit,finished:true};
  duelApi.finish(duel.id,duel.localFinal).catch(error=>console.warn('DUEL FINISH FAILED:',error));
  updateDuelView();
}

function checkStale(){ updateDuelView(); }

function opponentState(){
  const id=opponentUid();
  const doc=id?duelPlayers[id]:null;
  if(!doc)return null;
  const stale=!doc.finished&&duelDoc&&duelDoc.status==='running'&&lastSeen[id]&&Date.now()-lastSeen[id]>Core.DUEL_STALE_MS;
  return Object.assign({},doc,{stale,forfeit:doc.forfeit||stale,done:doc.finished||stale});
}

function myState(){
  const doc=duelPlayers[myUid()];
  if(duel&&duel.localFinal)return Object.assign({},doc||{},duel.localFinal);
  return doc||null;
}

function updateDuelView(){
  if(!duel)return;
  const me=myState();
  const opp=opponentState();
  const oppName=opp?opp.name:'';

  if(duel.role==='guest'&&!me&&duelDoc){
    // invitation view handled by showInvitation
    return;
  }

  if(opp&&duelDoc&&duelDoc.status==='running'){
    opponentStat.classList.remove('hide');
    opponentLabel.textContent=oppName||t('hudOpponent');
    opponentValue.textContent=opp.level;
  }

  if(me&&opp&&duelDoc){
    duelHeadline.classList.remove('hide');
    if(!duel.resultShown)duelHeadline.textContent=t('duelVs',{me:me.name,them:oppName});
  }

  if(!duelDoc||duelDoc.status!=='running'){
    if(duel.role==='host'&&!duelDoc?.guestUid)setDuelStatus(t('duelWaiting'));
    return;
  }

  if(!me||!opp)return;
  const meDone=!!me.finished;
  if(runActive){
    setDuelStatus(opp.stale?t('duelOpponentLost',{name:oppName}):t('duelOpponentLevel',{level:opp.level}));
    return;
  }
  if(!meDone)return;
  if(!opp.done){
    setDuelStatus(t('duelOpponentPlaying',{name:oppName,level:opp.level}));
    return;
  }
  showDuelResult(me,opp);
}

function showDuelResult(me,opp){
  const outcome=Core.duelOutcome(
    {level:me.level,decisionMs:me.decisionMs,forfeit:me.forfeit},
    {level:opp.level,decisionMs:opp.decisionMs,forfeit:opp.forfeit}
  );
  const firstTime=!duel.resultShown;
  duel.resultShown=true;
  // A result based only on a lost connection stays provisional: keep re-evaluating.
  if(!opp.stale)clearInterval(staleTimer);
  duelHeadline.classList.remove('hide');
  duelHeadline.classList.toggle('win',outcome.winner==='a');
  duelHeadline.textContent=outcome.winner==='a'?t('duelWin'):outcome.winner==='b'?t('duelLose',{name:opp.name}):t('duelDraw');
  duelText.textContent=({level:t('duelReasonLevel'),decision_time:t('duelReasonTime'),forfeit:t('duelReasonForfeit'),draw:t('duelReasonDraw')})[outcome.reason]+(opp.stale?' '+t('duelProvisional'):'');
  setDuelStatus(opp.stale?t('duelOpponentLost',{name:opp.name}):'');

  const table=document.createElement('table');
  table.className='duel-table';
  const head=document.createElement('tr');
  ['',t('duelRowLevel'),t('duelRowTime')].forEach(text=>{ const th=document.createElement('th'); th.textContent=text; head.appendChild(th); });
  table.appendChild(head);
  [[me,true],[opp,false]].forEach(([p,isMe])=>{
    const tr=document.createElement('tr');
    const name=document.createElement('td'); name.textContent=p.name+(p.forfeit?' · '+t('duelAbandoned'):''); if(isMe)name.className='me';
    const lv=document.createElement('td'); lv.textContent=String(p.level);
    const tm=document.createElement('td'); tm.textContent=I18N.formatSeconds(p.decisionMs||0);
    tr.append(name,lv,tm); table.appendChild(tr);
  });
  duelScore.innerHTML='';
  duelScore.appendChild(table);
  duelScore.classList.remove('hide');
  duelLeaveBtn.classList.remove('hide');
  duelPanel.dataset.outcome=outcome.winner==='a'?'win':outcome.winner==='b'?'lose':'draw';
  if(firstTime&&!opp.stale)track('duel_finished',{outcome:duelPanel.dataset.outcome,reason:outcome.reason,boxes:me.level,opponent_boxes:opp.level});
}

async function showInvitation(id){
  duelForm.classList.add('hide');
  startBtn.classList.add('hide');
  duelText.textContent=t('duelJoining');
  let api;
  try{ api=await ensureDuelApi(); }
  catch{ duelText.textContent=t('duelOffline'); startBtn.classList.remove('hide'); return; }
  let doc=null;
  try{ doc=await api.load(id); }catch(error){ console.warn('DUEL LOAD FAILED:',error); }
  if(!doc){ duelText.textContent=t('duelNotFound'); startBtn.classList.remove('hide'); showDuelForm(t('duelCreate'),createDuel); return; }
  const me=myUid();
  if(doc.hostUid===me){ openDuel(id,'host'); return; }
  if(doc.guestUid===me){
    let mineExists=true;
    try{ mineExists=!!(await api.playerExists(id)); }catch{}
    if(mineExists){ duelText.textContent=''; openDuel(id,'guest'); return; }
  }
  if(doc.guestUid&&doc.guestUid!==me){ duelText.textContent=t('duelFull'); startBtn.classList.remove('hide'); showDuelForm(t('duelCreate'),createDuel); return; }
  let hostName='';
  try{
    const players=await new Promise((resolve,reject)=>{
      let off=()=>{};
      const timer=setTimeout(()=>{ off(); reject(new Error('timeout')); },8000);
      off=duelApi.watch(id,()=>{},p=>{ clearTimeout(timer); off(); resolve(p); },error=>{ clearTimeout(timer); off(); reject(error); });
    });
    hostName=(players[doc.hostUid]||{}).name||'';
  }catch{}
  duelHeadline.classList.remove('hide');
  duelHeadline.textContent=t('duelInvited',{name:hostName||'?'});
  duelText.textContent=t('duelIntro');
  showDuelForm(t('duelAccept'),async()=>{
    const name=readDuelName();
    if(!name)return;
    duelActionBtn.disabled=true;
    setDuelStatus(t('duelJoining'));
    try{
      await api.joinDuel(id,name);
      track('duel_joined',{});
      duelForm.classList.add('hide');
      setDuelStatus('');
      openDuel(id,'guest');
    }catch(error){
      const code=error&&error.message;
      duelText.textContent=code==='full'?t('duelFull'):code==='not_found'?t('duelNotFound'):t('duelOffline');
      setDuelStatus('');
      duelActionBtn.disabled=false;
      startBtn.classList.remove('hide');
      showDuelForm(t('duelCreate'),createDuel);
    }
  });
}

/* ---------- Firebase ---------- */
function initFirebase(){
  try{
    if(!window.firebase)throw new Error('Firebase SDK missing');
    if(!firebase.apps.length)firebase.initializeApp(firebaseConfig);
    initializeAnalyticsFromConsent();
    db=firebase.firestore();
    auth=firebase.auth();
    if(USE_EMULATOR){
      db.useEmulator('127.0.0.1',Number(new URLSearchParams(location.search).get('fsport'))||8085);
      auth.useEmulator('http://127.0.0.1:'+(Number(new URLSearchParams(location.search).get('authport'))||9099));
    }
    dbRef=db.collection(LEADERBOARD_COLLECTION);
    if(CONFIG.duelsEnabled!==false&&window.UnaufhaltsamDuel){
      duelApi=UnaufhaltsamDuel.create({db,auth,FieldValue:firebase.firestore.FieldValue,collection:DUEL_COLLECTION});
    }
    authReady=auth.signInAnonymously().then(()=>{
      firebaseReady=true;
      track('firebase_ready',{auth_type:'anonymous'});
      dbRef.onSnapshot(snapshot=>{
        cachedLB=[];
        snapshot.forEach(documentSnapshot=>cachedLB.push(documentSnapshot.data()));
        cachedLB.sort((a,b)=>((b.score||b.boxes||0)-(a.score||a.boxes||0))||((a.time||9999999999999)-(b.time||9999999999999)));
        renderLeaderboard(cachedLB);
      },()=>renderLeaderboard(localLeaderboard()));
    }).catch(error=>{
      console.warn('ANONYMOUS AUTH FAILED:',error);
      track('firebase_auth_failed');
      renderLeaderboard(localLeaderboard());
      throw error;
    });
    authReady.catch(()=>{});
  }catch(error){
    console.warn('FIREBASE INIT FAILED:',error);
    renderLeaderboard(localLeaderboard());
  }
}

/* ---------- events ---------- */
startBtn.addEventListener('click',()=>{ if(!countdownActive)start(false); });

resetBtn.addEventListener('click',()=>{
  // During the shared duel countdown the duel is already binding: reset is ignored.
  if(countdownActive)return;
  track('game_reset',{boxes:level,run_active:runStartedAt>0});
  if(runActive&&runMode==='duel'){
    // Aborting a duel run is a forfeit: the level reached so far counts.
    setMessage(t('runEnded',{level}));
    endRun(level,{forfeit:true});
    return;
  }
  roundToken++;
  runActive=false;
  document.body.classList.remove('running');
  resultPanel.classList.add('hide');
  grid.classList.remove('hide');
  level=Core.START_LEVEL;
  lastResult=0;
  locked=true;
  order=[];
  correctId=null;
  runStartedAt=0;
  decisions=[];
  grid.innerHTML='';
  entryPanel.classList.remove('show');
  salesPanel.classList.remove('show');
  startBtn.textContent=t('start');
  startBtn.classList.remove('hide');
  setMessage(t('remember'));
  hud();
});

saveScoreBtn.addEventListener('click',saveScore);
nameInput.addEventListener('keydown',event=>{ if(event.key==='Enter')saveScore(); });

window.addEventListener('amazon-product-click-recorded',event=>{
  track('amazon_product_click',{
    asin:event.detail.asin, source:event.detail.source, destination:event.detail.destination,
    test_event:event.detail.test_event, boxes:lastResult||level
  });
});

merchBtn.addEventListener('click',()=>{
  track('merch_click',{
    destination:'creator_spring', link_host:getHost(merchBtn.href), link_path:getPath(merchBtn.href),
    boxes:lastResult||level
  });
});

window.addEventListener('scroll',()=>{
  const documentHeight=document.documentElement.scrollHeight-window.innerHeight;
  if(documentHeight<=0)return;
  const percent=Math.round((window.scrollY/documentHeight)*100);
  [25,50,75,90,100].forEach(mark=>{
    if(percent>=mark&&!scrollMarks.has(mark)){
      scrollMarks.add(mark);
      track('scroll_depth',{percent_scrolled:mark});
    }
  });
},{passive:true});

document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'){
    visibleSeconds+=Math.max(0,Math.round((Date.now()-lastVisibleAt)/1000));
    track('page_hidden',{visible_seconds:visibleSeconds,game_active:runStartedAt>0});
  }else{
    lastVisibleAt=Date.now();
    if(duel&&runActive&&runMode==='duel')duelApi.heartbeat(duel.id).catch(()=>{});
    track('page_visible',{visible_seconds:visibleSeconds});
  }
});

window.addEventListener('error',event=>{
  track('javascript_error',{
    error_type:'window_error', error_message:clean(event.message,100),
    error_file:getHost(event.filename)||'local', error_line:Number(event.lineno)||0
  });
});

window.addEventListener('unhandledrejection',event=>{
  track('javascript_error',{
    error_type:'unhandled_rejection',
    error_message:clean(event.reason?.message||event.reason||'unknown',100)
  });
});

window.addEventListener('beforeunload',()=>{
  visibleSeconds+=Math.max(0,Math.round((Date.now()-lastVisibleAt)/1000));
  track('session_summary',{
    visible_seconds:visibleSeconds,
    total_page_seconds:Math.max(1,Math.round((Date.now()-pageStartedAt)/1000)),
    maximum_scroll_percent:scrollMarks.size?Math.max(...scrollMarks):0,
    personal_best:best, last_result:lastResult
  });
});

/* ---------- boot ---------- */
hud();
setMessage(t('remember'));
loadSymbol(SYMBOL_FILES);
renderLeaderboard(localLeaderboard());
initFirebase();

if(CONFIG.duelsEnabled===false||!duelApi){
  duelPanel.classList.add('hide');
}else if(duelIdFromUrl&&UnaufhaltsamDuel.validId(duelIdFromUrl)){
  showInvitation(duelIdFromUrl);
}else{
  resetDuelPanel();
  if(duelIdFromUrl){ duelText.textContent=t('duelNotFound'); }
}

// Test hook (read-only): lets automated tests inspect geometry; changes nothing.
window.__unaufhaltsam={version:APP_VERSION,lang:I18N.lang};

});
