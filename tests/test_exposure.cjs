const test=require('node:test');
const assert=require('node:assert/strict');
const {calculate,parseLinks}=require('../static/portfolio/exposure.js');
const ndx={name:'纳斯达克100',etf:'QQQ'};
const tracking={'159941':ndx,'159632':ndx,'040046':ndx};
const day='2026-09-30';
test('Netflix is an equity while unrecognized ETF products remain unresolved',()=>{
 const data={tracking,funds:{a:'021778'},reports:{
   '021778':{date:day,stocks:[{code:'159941',fund:true,pct:90.61}]},
   QQQ:{date:day,stocks:[{code:'NFLX',name:'Netflix Inc',pct:2},
     {code:'OTHER',name:'Other ETF',pct:1},{code:'123456',name:'海外ETF联接',pct:1}]}}};
 const r=calculate([{id:'a',code:'021778',shares:1,value:10000}],data,{proxy:true});
 assert.deepEqual(r.groups.map(x=>x.key),['NFLX']);
 assert.ok(Math.abs(r.estimate-181.22)<1e-6);
});
test('Korean numeric tickers and cross-listed issuers retain exchange currencies',()=>{
 const {security}=require('../static/portfolio/exposure.js');
 for (const [code,name] of [['000660','SK海力士'],['005930','三星电子']]) {
   const r=security({code,name},{});
   assert.equal(r.country,'韩国'); assert.equal(r.currency,'KRW');
   assert.notEqual(r.company,security({code,name:'境内股票'},{}).company);
 }
 assert.equal(security({code:'02899',name:'紫金矿业'},{}).company,'601899');
 assert.equal(security({code:'02899',name:'紫金矿业'},{}).currency,'HKD');
 assert.equal(security({code:'ROPSW'},{}).company,security({code:'ROP.CHF'},{}).company);
});
test('ring-fenced product values and unclassified remainder reconcile without overstating company coverage',()=>{
 const hs=['000218','003376','021778','270042'].map((code,i)=>({code,id:code,shares:1,value:100*(i+1)}));
 const funds=Object.fromEntries(hs.map(h=>[h.id,h.code]));
 const target={date:day,stocks:[{code:'159941',fund:true,pct:90}]};
 const data={funds,products:{'000218':'gold','003376':'bond'},portfolios:{'021778':'270042'},
   reports:{'021778':target,'270042':target,'159941':{date:day,stocks:[{code:'NVDA',pct:10}]}}};
 const r=calculate(hs,data);
 assert.equal(r.actual,63); assert.equal(r.unknown,637); assert.equal(r.overlap.length,0);
 assert.equal(r.unknown+r.actual+r.productValues.gold+r.productValues.bond,r.base);
});
const positions=[{id:'a',name:'纳指100',shares:20,value:1000},{id:'b',name:'另一账户',shares:10,value:500},
  {id:'c',name:'另一个基金',shares:10,value:500}];
const report=stocks=>({date:day,stocks});
const input={funds:{a:'000001',b:'000001',c:'000003'},reports:{
  '000001':report([{code:'NVDA',pct:20},{code:'GOOG',pct:15},{code:'GOOGL',pct:5}]),
  '000003':report([{code:'NVDA',pct:10},{code:'GOOG',pct:7}]),
  QQQ:report([{code:'NVDA',pct:10},{code:'GOOGL',pct:8}])}};
test('cross-account weights, overlap and concentration never inflate partial disclosure',()=>{
 const r=calculate(positions,input);
 assert.equal(r.base,2000);assert.equal(r.actual,685);assert.equal(r.top,685);
 assert.equal(r.unknown,1315);assert.equal(r.groups.length,2);
 assert.equal(r.groups[0].name,'英伟达');assert.equal(r.groups[0].amount,350);
 assert.equal(r.groups[0].parts.length,3);assert.equal(r.overlap.length,1);
 assert.equal(r.overlap[0].count,2);assert.equal(r.overlap[0].ratio,0.17);
});
test('two ETF layers multiply disclosed NAV weights, cyclic, missing and invalid nodes stay unknown',()=>{
 const links=parseLinks('000001 000010 80% 2026-09-30\n000010 QQQ 50 2026-09-30',day);
 const r=calculate([positions[0]],input,{links});
 assert.equal(r.groups[0].amount,40);assert.equal(r.actual,72);assert.equal(r.unknown,928);
 for(const child of ['000001','000099']) {
   links['000010'].stocks[0].code=child;
   assert.equal(calculate([positions[0]],input,{links}).unknown,1000);
 }
 for(const bad of ['000001 QQQ 101 2026-09-30','000001 QQQ 80 2026-12-31','000001 QQQ 4 2026-02-29',
    '000001 QQQ 60 2026-09-30\n000001 SPY 45 2026-09-30'])
   assert.throws(()=>parseLinks(bad,day));
});
test('proxy replaces disclosure for the matched holding only, date and exposure trace stay intact',()=>{
 const p={...positions[0],exposure:0.9};
 const r=calculate([p],{...input,tracking:{'000001':ndx}});
 assert.equal(r.estimate,162);assert.equal(r.actual,0);
 assert.match(r.groups[0].parts[0].path.join('/'),/QQQ 2026-09-30/);
 assert.equal(calculate([{...p,referenceSymbol:'sz159941',name:'纳斯达克100等权'}],{...input,tracking}).estimate,0);
});
test('a disclosed feeder retains its actual weight when only its target is proxied',()=>{
 const reports={...input.reports,'040046':report([{code:'159632',pct:90.01,fund:true}]),
   '159632':report([{code:'NVDA',pct:7.72}])};
 const data={tracking,funds:{a:'040046'},reports};
 const h={...positions[0],code:'040046',value:10000};
 const d=calculate([h],data,{proxy:false}), p=calculate([h],data,{proxy:true});
 assert.ok(Math.abs(d.highlights.NVDA-694.8772)<1e-6);
 assert.ok(Math.abs(p.highlights.NVDA-900.1)<1e-6);
 assert.equal(p.actual,0);
 assert.ok(Math.abs(p.unknown+p.estimate-10000)<1e-6);
});
test('HK and US lines merge by issuer, never by currency; missing price excluded',()=>{
 const data={funds:{a:'123456'},reports:{'123456':report([{code:'09988',pct:10},{code:'BABA',pct:20}])},direct:{d:'银行'}};
 const p=[positions[0],{id:'d',code:'600000',name:'浦发银行',value:200,shares:20},{id:'e',shares:1}];
 const run=group=>calculate(p,data,{group});
 assert.equal(run('company').groups[0].amount,300);
 assert.equal(run('country').groups[0].amount,500);
 assert.equal(run('currency').groups.length,3);
 assert.equal(run('industry').unknown,700);
 assert.equal(run('industry').missing,1);
});

test('default index first, partial coverage, failed source fallback and pure disclosure',()=>{
 const h={id:'a',code:'510310',shares:1,value:1000};
 const data={funds:{a:h.code},tracking:{[h.code]:{name:'沪深300',index:'000300',etf:'510300'}},
   reports:{'index:000300':report([{code:'600000',pct:30}]),'510300':report([{code:'600001',pct:20}]),
     '510310':report([{code:'600002',pct:10}])}};
 const run=options=>calculate([h],data,options);
 assert.deepEqual([run().actual,run().estimate,run().unknown],[0,300,700]);
 assert.equal(run({proxy:false}).actual,100);
 data.reports['index:000300']=null;
 assert.equal(run().estimate,200);
 data.reports['510300']=report([{code:'600001',pct:120}]);
 assert.equal(run().actual,100);
 delete data.reports['510310'];
 assert.equal(run().unknown,1000);
});
test('two parent weights and two overseas share classes reconcile',()=>{
 const links=parseLinks('000001 000010 80 2026-09-30\n000010 159941 50 2026-09-30',day);
 const data={...input,tracking,reports:{...input.reports,QQQ:report([{code:'GOOG',pct:10},{code:'GOOGL',pct:5}])}};
 const r=calculate([positions[0]],data,{links});
 assert.deepEqual([r.groups.length,r.actual,r.estimate,r.unknown],[1,0,60,940]);
 assert.match(r.groups[0].parts[0].path.join('/'),/80%.*50%.*纳斯达克100.*QQQ/);
});

test('a feeder with a truncated name cannot borrow the whole ETF weight',()=>{
 const data={...input,tracking:{'000001':{...ndx,feeder:true}}};
 const r=calculate([positions[0]],data);
 assert.deepEqual([r.actual,r.estimate,r.unknown],[400,0,600]);
 assert.ok(r.roots[0].issues.has('缺联接比例，按披露'));
});
