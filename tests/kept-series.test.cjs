const test=require('node:test');
const assert=require('node:assert/strict');
const kept=require('../src/kept-results.js');
const {pack,unpack}=require('../src/kept-series.js');
const chart=require('../src/observation-chart.js');
const provider=require('../src/providers.js')._test;
const {examples}=require('../data/examples.json');
const coops='noaa_coops_water_level',ghcn='ghcn_daily',usgs='usgs_streamflow';
const example=id=>examples.find(e=>e.productId===id).result;
const record=(sample,series,productId)=>({kind:'Station observations',productId,
  scope:{start:sample.window.start,end:sample.window.end},facts:kept.observation(sample,series,productId)});
const reopen=(sample,series,id)=>unpack(JSON.parse(JSON.stringify(pack(sample,series,id))),record(sample,series,id));

test('each bundled station example round-trips one selected series and its chart offline',()=>{
  for(const {productId:id,result:sample} of examples){
    const before=JSON.stringify(sample);
    for(const series of sample.series){
      const snapshot=pack({...sample,rawText:'EXCLUDED BODY',rawBytes:[123,88]},series,id);
      const json=JSON.stringify(snapshot);
      assert.doesNotMatch(json,/rawText|rawBytes|EXCLUDED BODY|requests|https:\/\//);
      const item={...record(sample,series,id),kind:'Saved observation example'};
      const opened=unpack(JSON.parse(json),item);
      assert.deepEqual(opened.series,series);
      assert.deepEqual(chart.model(opened.series,opened.window,id),chart.model(series,sample.window,id));
      if(id===coops){
        const msl=require('../data/cases/battery.json').keptResults.find(r=>Object.fromEntries(r.facts).Datum==='MSL');
        assert.equal(unpack(snapshot,msl).series.points.length,480);
      }
    }
    assert.equal(JSON.stringify(sample),before);
  }
});

test('project files retain both guided Battery datums while summary-only projects and links stay compatible',async()=>{
  global.SiteGeometry=require('../src/geometry.js');
  global.SiteScreening=require('../src/screening.js');
  const state=require('../src/project-state.js'),project=structuredClone(require('../data/cases/battery.json'));
  const open=doc=>state.openFile(state.serialize(doc),[coops],['flood']);
  const restored=await open(project);
  const values=restored.keptResults.map(item=>{
    const {series,window}=unpack(item.observations,item);
    const m=chart.model(series,window,coops);
    return [window.datum,m.quantifiedCount,m.peak.time,m.peak.value];
  });
  assert.deepEqual(values,[['MSL',480,'2012-10-30T01:24:00Z',3.501],['MLLW',480,'2012-10-30T01:24:00Z',4.284]]);
  assert.deepEqual((await open(restored)).keptResults,restored.keptResults);
  assert.doesNotMatch(decodeURIComponent(state.fragment(restored)),/observations|keptResults/);
  const corrupt=structuredClone(project);
  corrupt.keptResults[1].observations.rows[10][1]+=0.001; // Same counts, flags, timestamp and peak.
  await assert.rejects(open(corrupt),/station preview does not match its SHA-256/);
  project.keptResults[1].observations=project.keptResults[0].observations;
  await assert.rejects(open(project),/Invalid kept observation series/);
  for(const item of project.keptResults){delete item.observations;delete item.observationsSha256;}
  assert.deepEqual((await open(project)).keptResults,project.keptResults);
});

test('daily flags, holes and multi-day precipitation or snow remain distinct from individual daily amounts',()=>{
  const station={id:'US1VAGC0004'},window={start:'2026-01-01',end:'2026-01-08'};
  const rows=[
    {PRCP:4,PRCP_ATTRIBUTES:',,D,2400'},
    {PRCP:99,PRCP_ATTRIBUTES:',X,W'},
    {PRCP:0,PRCP_ATTRIBUTES:'T,,X'},
    {PRCP:0,PRCP_ATTRIBUTES:'P,,X'},
    {PRCP:0,PRCP_ATTRIBUTES:'H,,X'},
    {PRCP:-9999,MDPR:9,DAPR:3,MDPR_ATTRIBUTES:',,D',DAPR_ATTRIBUTES:',,D',MDSF:18,DASF:2},
    {PRCP:null}
  ].map((r,i)=>({...r,STATION:station.id,DATE:'2026-01-0'+(i+1)}));
  const series=provider.parseGHCN(rows,station,window);
  for(const key of ['PRCP','SNOW']){
    const source=series.find(s=>s.key===key),opened=reopen({station,window},source,ghcn);
    assert.deepEqual(opened.series,source);
    const m=chart.model(opened.series,opened.window,ghcn);
    assert.equal(m.absent,1);
    assert.equal(m.multiDay.length,1);
    assert.equal(m.multiDayMissing,1);
    if(key==='PRCP'){
      assert.deepEqual([m.failedCount,m.traceCount,m.presumedZeroCount,m.ambiguousRainCount],[1,1,1,1]);
      assert.equal(m.sum,4);
      assert.equal(m.peak.value,4);
      assert.equal(m.returnedMissing,2);
    }else assert.equal(m.sum,null);
  }
  assert.equal(pack({station,window},series[0],ghcn),undefined);
});

test('a NOAA station-file preview keeps the original two-day snow report without its raw file',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('./fixtures/ghcn-station-file/USW00023062-202201.dly'));
  const query={mode:'point',lat:39.75,lon:-104.9,radiusKm:100,start:'2022-01-21',end:'2022-01-21'};
  const sample=await require('../src/providers.js').retrieve(ghcn,{id:'USW00023062'},query,{
    checkStationFile:true,fetchImpl:async url=>new Response(url.endsWith('.dly')?source:'[]')
  });
  const snow=sample.series.find(s=>s.key==='SNOW'),snapshot=pack(sample,snow,ghcn);
  assert.equal(sample.rawFormat,'dly');
  assert.deepEqual(unpack(snapshot,record(sample,snow,ghcn)).series,snow);
  assert.equal(snow.points[0].multiDay.days,2);
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot))<source.length);
});

test('USGS qualifiers, repeated dates and revised records never turn into a regular series',()=>{
  const sample=example(usgs),source=sample.series[0],first=source.points[0];
  const series={...source,points:[{...first,flags:{...first.flags,qualifier:['e','Revised','e'],approvalStatus:'Provisional'}},...source.points]};
  const opened=reopen(sample,series,usgs);
  assert.deepEqual(opened.series,series);
  const m=chart.model(opened.series,opened.window,usgs);
  assert.equal(m.expected,null);assert.equal(m.kind,'points');
  assert.equal(m.estimatedCount,1);assert.equal(m.revisedCount,1);
});

test('a full daily preview can preserve one repeated date without counting it as a valid pair',()=>{
  const source=example(usgs),sample={...source,window:{start:'2020-07-01',end:'2020-07-31'}};
  const row=source.series[0].points[0];
  const points=Array.from({length:31},(_,i)=>({...row,time:'2020-07-'+String(i+1).padStart(2,'0'),value:i}));
  const a={...source.series[0],points},extra={...points[1],value:42,flags:{...row.flags,qualifier:'Revised'}};
  const b={...a,points:[...points,extra]},opened=reopen(sample,b,usgs);
  assert.deepEqual(opened.series,b);
  const result=require('../src/observation-comparison.js').compare(
    {item:record(sample,a,usgs),series:a,window:sample.window},{...opened,item:record(sample,b,usgs)});
  assert.equal(result.paired,30);
  assert.equal(result.timeline[1].delta,null);
  assert.equal(result.right.rows.filter(r=>r.duplicate&&!r.usable).length,2);
  assert.equal(pack(sample,{...a,points:[...points,extra,extra]},usgs),undefined);
  assert.equal(pack(sample,{...a,points:Array(32).fill(extra)},usgs),undefined);
});

test('CO-OPS retains precise UTC bounds, flags and tied peaks in both 28-day preview cadences',()=>{
  for(const [key,cadenceMs] of [['water_level',360000],['hourly_height',3600000]]){
    const hourly=key==='hourly_height',n=28*86400000/cadenceMs;
    const window={start:'2024-02-02',end:'2024-02-29',startTime:'2024-02-02T00:00:00.000Z',
      endTime:hourly?'2024-02-29T23:00:00.000Z':'2024-02-29T23:54:00.000Z',datum:'MSL',product:key};
    const sample={window,station:{id:'8518750'},provenance:{datumCode:'MSL',timeConvention:'UTC'}};
    const points=Array.from({length:n},(_,i)=>({time:new Date(Date.parse(window.startTime)+i*cadenceMs).toISOString(),
      value:i===10?null:i%5/10,flags:{quality:hourly?null:'p',dataFlags:hourly?'0,0':'2,0,0,0',sigma:String(i%20/1000)}}));
    const series={key,label:hourly?'Verified hourly height · MSL':'Observed water level · MSL',unit:'m',cadenceMs,points};
    const snapshot=pack(sample,series,coops),json=JSON.stringify(snapshot);
    assert.ok(Buffer.byteLength(json)<300000);
    assert.equal(snapshot.flags.length,20);
    const result=unpack(JSON.parse(json),record(sample,series,coops));
    assert.deepEqual(result,{series,window});
    const m=chart.model(result.series,result.window,coops);
    assert.equal(m.expected,n);assert.equal(m.missing.length,1);assert.ok(m.peakRows.length>1);
    const repeated={...series,points:[...points,{...points[0],value:-2}]};
    assert.deepEqual(reopen(sample,repeated,coops).series,repeated);
    const offGrid={...points[0],time:'2024-02-02T00:01:00Z'};
    assert.equal(pack(sample,{...series,points:[...points,offGrid]},coops),undefined);
    assert.equal(pack(sample,{...series,points:[...repeated.points,points[1]]},coops),undefined);
  }
});

test('invalid or excessive data fail before charting and cannot smuggle arbitrary payloads into projects',()=>{
  const sample=example(coops),series=sample.series[0],item=record(sample,series,coops);
  const snapshot=pack(sample,series,coops);
  for(const mutate of [
    s=>s.productId=ghcn,s=>s.stationId='8518751',s=>s.window.datum='MLLW',s=>s.window.product='hourly_height',
    s=>s.key='hourly_height',s=>s.label='Something else',s=>s.unit='ft',s=>s.cadenceMs=1,s=>s.window.end='2040-01-01',
    s=>s.window.startTime='2012-10-29T00:06:00Z',s=>s.window.endTime='2012-10-30T23:53:00Z',
    s=>s.rows[0][0]='2012-02-30T00:00:00Z',s=>s.rows[0][0]='2012-10-29T00:00:00',s=>s.rows[0][1]=Infinity,
    s=>s.rows[0][2]=999999,s=>s.rows[0][3]={value:5},s=>s.rows[0][1]=20,s=>s.rows.pop(),s=>s.rows.push(s.rows[0]),
    s=>s.rows=Array(6721).fill(s.rows[0]),s=>delete s.rows[1],s=>s.flags[0].quality='p',s=>s.flags[0].sigma={extra:'data'},
    s=>s.flags[0].dataFlags='X'.repeat(1000),s=>s.flags[0].rawText='body',s=>s.rawText='body'
  ]){
    const bad=structuredClone(snapshot);mutate(bad);
    assert.throws(()=>unpack(bad,item),/Invalid kept observation series/,String(mutate));
  }
  for(const name of ['Station ID','Sampling product','Series ID','Units','Retrieved period','Peak observation time','Peak flags',
    'Quantified values','Missing slots','Returned rows','Expected slots','Provider flag counts']){
    const facts=item.facts.filter(([key])=>key!==name);
    assert.throws(()=>unpack(snapshot,{...item,facts}),/Invalid kept observation series/,name);
  }
  assert.throws(()=>unpack(snapshot,{...item,kind:'Station directory'}),/kept observation/);
  assert.throws(()=>unpack(snapshot,{...item,scope:{...item.scope,start:'2012-10-30'}}),/project dates/);
  assert.throws(()=>unpack(snapshot,{...item,facts:[...item.facts,['Datum','MLLW']]}),/Datum/);
  assert.equal(pack(sample,null,coops),undefined);
  assert.equal(pack(sample,series,'unsupported'),undefined);
  assert.equal(pack({...sample,window:{...sample.window,datum:'MHHW'}},series,coops),undefined);
  assert.equal(pack(sample,{...series,points:new Array(6721)},coops),undefined);
});
test('kept rows reject conflicting source flags, numeric missing sentinels and inconsistent series identifiers',()=>{
  const station=example(ghcn),rain=station.series.find(s=>s.key==='PRCP');
  const item=record(station,rain,ghcn),original=pack(station,rain,ghcn);
  for(const change of [f=>f.attributes='T,,W,2400',f=>f.attributes=',X,W,2400',f=>f.missingSentinel='-9999']){
    const edit=structuredClone(original);change(edit.flags[edit.rows[0][2]]);
    assert.throws(()=>unpack(edit,item),/Invalid kept observation series/);
  }
  const altered=structuredClone(rain);altered.points[0].value=-9999;
  assert.equal(pack(station,altered,ghcn),undefined);
  const sample=example(usgs),source=sample.series[0];
  assert.equal(pack(sample,{...source,key:source.key+'|'+source.unit},usgs),undefined);
});
test('saved water levels cannot supply competing or reversed NOAA tidal epochs',()=>{
  const sample=example(coops),series=sample.series[0],snapshot=pack(sample,series,coops);
  const item=record(sample,series,coops);
  const tagged=(...epochs)=>({...item,facts:[...item.facts.filter(([key])=>key!=='NOAA datum-table epoch'),...epochs.map(e=>['NOAA datum-table epoch',e])]});
  assert.doesNotThrow(()=>unpack(snapshot,item));
  assert.doesNotThrow(()=>unpack(snapshot,tagged('1983–2001')));
  for(const bad of [tagged('1983-2001','2002-2020'),tagged('invalid'),tagged('2001-1983')]){
    assert.throws(()=>unpack(snapshot,bad),/datum-table epoch/);
  }
});
