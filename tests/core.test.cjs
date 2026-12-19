const {test}=require('node:test');
const assert=require('node:assert/strict');
const Core=require('../focus-core.js');

// v3.2 formulas, copied verbatim from the previous index.html (score = level - 2).
function v32(score){
  return {
    memoryMs:Math.max(650,1200-score*18),
    swaps:Math.min(56,8+score*3),
    moveMs:Math.max(150,450-score*10),
    gapMs:Math.max(30,100-score*3)
  };
}

test('difficulty curve is identical to v3.2 for levels 2..120',()=>{
  for(let level=2;level<=120;level++)assert.deepEqual(Core.difficulty(level),v32(level-2),'level '+level);
});

test('solo round consumes the random source in the v3.2 order (target, then a/b per swap)',()=>{
  let seed=12345;
  const lcg=()=>{seed=seed*16807%2147483647;return seed/2147483647;};
  const plan=Core.planRound(5,lcg);
  seed=12345;
  const correct=Math.floor(lcg()*5);
  assert.equal(plan.correctId,correct);
  for(const [a,b] of plan.swaps){
    const ea=Math.floor(lcg()*5);
    let eb=Math.floor(lcg()*5);
    while(eb===ea)eb=Math.floor(lcg()*5);
    assert.deepEqual([a,b],[ea,eb]);
  }
  assert.equal(plan.swaps.length,v32(3).swaps);
});

test('duel rounds are identical for both players and independent of history',()=>{
  const seed=987654321;
  for(let level=2;level<=40;level++){
    const a=Core.planRound(level,Core.duelRandom(seed,level));
    const b=Core.planRound(level,Core.duelRandom(seed,level));
    assert.deepEqual(a,b);
    a.swaps.forEach(([x,y])=>{assert.notEqual(x,y);assert.ok(x>=0&&x<level&&y>=0&&y<level);});
    assert.ok(a.correctId>=0&&a.correctId<level);
  }
  const other=Core.planRound(10,Core.duelRandom(seed+1,10));
  assert.notDeepEqual(other,Core.planRound(10,Core.duelRandom(seed,10)));
});

test('winner: higher level wins',()=>{
  assert.deepEqual(Core.duelOutcome({level:12,decisionMs:99999},{level:11,decisionMs:10}),{winner:'a',reason:'level'});
  assert.deepEqual(Core.duelOutcome({level:3,decisionMs:1},{level:30,decisionMs:99999}),{winner:'b',reason:'level'});
});

test('winner: same level, shorter cumulative decision time wins',()=>{
  assert.deepEqual(Core.duelOutcome({level:9,decisionMs:8000},{level:9,decisionMs:7999}),{winner:'b',reason:'decision_time'});
  assert.deepEqual(Core.duelOutcome({level:9,decisionMs:5000},{level:9,decisionMs:5001}),{winner:'a',reason:'decision_time'});
});

test('winner: exact tie is a draw; abandonment loses a level tie only',()=>{
  assert.deepEqual(Core.duelOutcome({level:7,decisionMs:4200},{level:7,decisionMs:4200}),{winner:'draw',reason:'draw'});
  assert.deepEqual(Core.duelOutcome({level:7,decisionMs:1,forfeit:true},{level:7,decisionMs:9000}),{winner:'b',reason:'forfeit'});
  assert.deepEqual(Core.duelOutcome({level:8,decisionMs:1,forfeit:true},{level:7,decisionMs:9000}),{winner:'a',reason:'level'});
});

test('decision statistics are computed from measured values only',()=>{
  const s=Core.decisionStats([1000,2000,3000,4000]);
  assert.deepEqual(s,{count:4,totalMs:10000,meanMs:2500,medianMs:2500,minMs:1000,maxMs:4000,sdMs:1118});
  assert.equal(Core.decisionStats([]).count,0);
  assert.equal(Core.decisionStats([500,NaN,-1]).count,1);
});

test('layout keeps every level on narrow phones without horizontal overflow',()=>{
  for(const width of [274,350,760,900]){
    for(let level=2;level<=60;level++){
      const g=Core.layout(level,width,82,width<420?8:10);
      assert.ok(g.width<=width,'level '+level+' width '+width);
      assert.ok(g.cols*g.rows>=level);
      if(level<=Core.WALL_LEVEL)assert.ok(g.box>=34,'box '+g.box+' at level '+level+' width '+width);
      if(level<=60)assert.ok(g.box>=24,'box '+g.box+' at level '+level+' width '+width);
    }
  }
});

test('THE WALL is level 30',()=>{
  assert.equal(Core.WALL_LEVEL,30);
  assert.equal(Core.isWall(29),false);
  assert.equal(Core.isWall(30),true);
});

test('history comparison and limit',()=>{
  assert.deepEqual(Core.compareWithHistory({level:5,totalDecisionMs:3000},[]),{runs:0});
  const history=[{level:4,decisions:3,totalDecisionMs:3000},{level:8,decisions:7,totalDecisionMs:7000},{level:5,decisions:4,totalDecisionMs:2000}];
  const c=Core.compareWithHistory({level:5,decisions:4,totalDecisionMs:4000},history);
  assert.deepEqual(c,{runs:3,bestLevel:8,meanLevel:5.7,rank:3,ofRuns:4,meanDecisionMs:833});
  let list=[];
  for(let i=0;i<70;i++)list=Core.appendHistory(list,{level:i});
  assert.equal(list.length,Core.HISTORY_LIMIT);
  assert.equal(list[list.length-1].level,69);
});
