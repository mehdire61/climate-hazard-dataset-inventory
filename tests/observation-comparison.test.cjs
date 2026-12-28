const test=require('node:test');
const assert=require('node:assert/strict');
const {compare,singleTimeline}=require('../src/observation-comparison.js');
const returned=c=>c.timeline.filter(t=>t.a||t.b);

const day=86400000;
const period={start:'2020-07-01',end:'2020-07-12'};
const point=(d,value,flags={})=>({time:'2020-07-'+String(d).padStart(2,'0'),value,flags});
const weather=(points,key='PRCP',unit='mm',station='A')=>({
  item:{productId:'ghcn_daily',facts:[['Station ID',station]]},
  series:{key,unit,cadenceMs:day,points},window:period
});
const water=(id='A',datum='MSL',epoch='1983–2001')=>({
  item:{productId:'noaa_coops_water_level',facts:[['Station ID',id],['Datum',datum],['NOAA datum-table epoch',epoch]]},
  series:{key:'water_level',unit:'m',cadenceMs:360000,points:[{time:'2020-07-01T00:00:00Z',value:1.25}]},
  window:{start:period.start,end:period.start}
});
function sideBySide(result,why){
  assert.match(result.reason,why);
  assert.equal(result.paired,0);
  assert.equal(result.stats,null);
  assert.ok(!result.difference&&!result.overlay);
  assert.ok(result.timeline.every(row=>row.delta===null));
  assert.ok(result.left.rows.length&&result.right.rows.length);
}

test('the timeline covers both previews and statistics use only exact B minus A pairs',()=>{
  const a=weather([point(6,5),point(1,0),point(3,null),point(5,8)]);
  const b=weather([point(6,5),point(1,4),point(2,10),point(3,1),point(5,1)]);
  const before=structuredClone({a,b});
  const result=compare(a,b);
  assert.deepEqual(returned(result).map(r=>[r.ms,r.delta]),[1,2,3,5,6].map((d,i)=>[Date.parse(point(d).time),[4,null,null,-7,0][i]]));
  assert.deepEqual(result.timeline.map(r=>r.ms),Array.from({length:12},(_,i)=>Date.parse(point(i+1).time)));
  assert.deepEqual(result.timeline[3],{ms:Date.parse(point(4).time),a:null,b:null,aExpected:true,bExpected:true,delta:null});
  assert.ok(result.timeline.slice(6).every(r=>r.a===null&&r.b===null&&r.delta===null));
  assert.equal(result.timeline[1].a,null);
  assert.equal(result.timeline[2].a.value,null);
  assert.ok(result.daily&&result.overlay&&result.difference);
  assert.equal(result.paired,3);
  assert.deepEqual(result.stats,{min:-7,max:4,mean:-1});
  assert.match(result.warnings.join(' '),/reporting day/);
  assert.deepEqual({a,b},before);
});

test('flags, unquantified reports, traces and multi-day totals survive inspection without becoming daily differences',()=>{
  const rows=[point(1,0),point(2,91,{qualityFlag:'X'}),point(3,0,{measurementFlag:'T'}),point(4,0,{measurementFlag:'P'}),
    point(5,0,{measurementFlag:'H'}),{...point(6,null),multiDay:{value:9,days:3}},point(7,2,{sourceFlag:'D'})];
  const result=compare(weather(rows),weather(rows.map((r,i)=>point(i+1,1))));
  assert.deepEqual(returned(result).map(r=>r.delta),[1,null,null,null,null,null,-1]);
  assert.deepEqual(result.timeline.slice(7).map(r=>r.delta),Array(5).fill(null));
  assert.deepEqual(result.left.rows.filter(r=>r.usable).map(r=>r.value),[0,2]);
  assert.equal(result.left.quantifiedCount,result.paired);
  assert.equal(result.timeline[1].a.flags.qualityFlag,'X');
  assert.equal(result.timeline[5].a.multiDay.days,3);
  assert.match(result.warnings.join(' '),/flags/);
});

test('a duplicate invalidates every row at that time without suppressing unrelated pairs',()=>{
  const result=compare(weather([point(2,3),point(1,4),point(1,5)]),weather([point(1,11),point(2,4)]));
  assert.deepEqual(returned(result).map(r=>r.delta),[null,1]);
  assert.equal(result.timeline.length,12);
  assert.ok(result.timeline.every(t=>t.aExpected===null&&t.bExpected===true));
  assert.deepEqual(singleTimeline(result.left,'a').map(t=>t.a.value),[4,5,3]);
  assert.equal(result.left.rows.length,3);
  assert.ok(result.left.rows.slice(0,2).every(r=>r.duplicate&&!r.usable));
  assert.match(result.warnings.join(' '),/Repeated timestamps/);
});

test('different variables, incompatible units, unknown intervals and disjoint records stay side by side',()=>{
  const a=weather([point(1,3)]);
  sideBySide(compare(a,weather([point(1,4)],'SNOW')),/variable/);
  sideBySide(compare(a,weather([point(1,4)],'PRCP','in')),/units/);
  sideBySide(compare(a,weather([point(2,4)])),/No quantified/);
  sideBySide(compare(a,weather([point(1,4,{qualityFlag:'Q'})])),/No quantified/);
  const unknown=weather([point(1,3)]);unknown.series.cadenceMs=null;
  sideBySide(compare(unknown,unknown),/intervals/);
  const mixed=compare(a,water());
  sideBySide(mixed,/Daily.*UTC/);
  assert.deepEqual(mixed.timeline,[]);
  const hourly=water();hourly.series.key='hourly_height';hourly.series.cadenceMs=3600000;
  sideBySide(compare(water(),hourly),/intervals/);
  const local=water(),utc=water();
  local.item.facts.push(['Time convention','Local standard time']);utc.item.facts.push(['Time convention','UTC']);
  sideBySide(compare(local,utc),/time conventions/);
});

test('USGS daily mean discharge can use different series IDs while preserving provisional and estimated flags',()=>{
  const river=(id,key,value)=>({item:{productId:'usgs_streamflow',facts:[['Station ID',id]]},window:period,
    series:{key,unit:'ft^3/s',cadenceMs:day,points:[point(1,value,{approvalStatus:'Provisional',qualifier:['E']})]}});
  const a=river('USGS-00000001','first|ft^3/s',105),b=river('USGS-00000002','second|ft^3/s',96);
  const result=compare(a,b);
  assert.equal(result.stats.mean,-9);
  assert.ok(result.timeline[0].a.provisional&&result.timeline[0].a.estimated);
  assert.match(result.warnings.join(' '),/catchments/);
  sideBySide(compare(a,weather([point(1,3)])),/measurements/);
});

test('cancellation of equal totals does not display a spurious residual or erase a small one-way change',()=>{
  const daily=values=>weather(values.map((v,i)=>point(i+1,v)));
  assert.equal(compare(daily([10.5,0.2,0.1]),daily([0.1,10.5,0.2])).stats.mean,0);
  assert.equal(compare(daily([0]),daily([1e-18])).stats.mean,1e-18);
});

test('both archived Battery records cover 48 hours at six-minute intervals with a fixed station offset',()=>{
  const codec=require('../src/kept-series.js');
  const [a,b]=require('../data/cases/battery.json').keptResults.map(item=>({item,...codec.unpack(item.observations,item)}));
  const c=compare(a,b),reverse=compare(b,a);
  assert.equal(c.paired,480);
  assert.equal(c.timeline.length,480);
  assert.equal(c.left.peak.ms,c.right.peak.ms);
  assert.equal(c.left.peak.ms,Date.parse('2012-10-30T01:24:00Z'));
  for(const [i,t] of c.timeline.entries()){
    assert.equal(t.ms,Date.parse('2012-10-29T00:00:00Z')+i*360000);
    assert.equal(Math.round(t.b.value*1000)-Math.round(t.a.value*1000),783);
    assert.equal(t.delta,-reverse.timeline[i].delta);
  }
  assert.ok(Math.abs(c.stats.mean-0.783)<1e-12);
});

test('the two Battery peak facts give opposite signs in opposite orders at the same recorded UTC time',()=>{
  // These are only the two timestamped observations documented in the case, not reconstructed series.
  const [a,b]=require('../data/cases/battery.json').keptResults.map(item=>{
    const f=Object.fromEntries(item.facts);
    const row={time:f['Peak observation time'],value:Number(f['Highest quantified value']),flags:JSON.parse(f['Peak flags'])};
    return {item,window:item.scope,series:{key:f['Series ID'],unit:f.Units,cadenceMs:360000,points:[row]}};
  });
  const result=compare(a,b);
  assert.equal(result.paired,1);
  assert.equal(result.timeline.length,480);
  assert.deepEqual(returned(result).map(t=>t.ms),[Date.parse('2012-10-30T01:24:00Z')]);
  assert.ok(Math.abs(result.stats.mean-0.783)<1e-12);
  assert.equal(compare(b,a).stats.mean,-result.stats.mean);
  assert.match(result.warnings.join(' '),/MLLW.*MSL/);
  assert.match(result.warnings.join(' '),/same station/);
  assert.match(result.warnings.join(' '),/epoch/);
});

test('same-station datum differences use exact returned values and times, including changing offsets and gaps',()=>{
  const a=water(),b=water('A','MLLW','1983-2001');
  a.series.points.push({time:'2020-07-01T00:06:00Z',value:7},{time:'2020-07-01T00:18:00Z',value:9});
  b.series.points.push({time:'2020-07-01T00:12:00Z',value:6},{time:'2020-07-01T00:18:00Z',value:11});
  const result=compare(a,b);
  assert.deepEqual(returned(result).map(r=>r.delta),[0,null,null,2]);
  assert.equal(result.timeline.length,240);
  assert.ok(result.timeline.slice(4).every(t=>t.aExpected&&t.bExpected&&!t.a&&!t.b&&t.delta===null));
  assert.deepEqual(result.stats,{min:0,max:2,mean:1});
  assert.match(result.warnings.join(' '),/1983–2001/);
});

test('an irregular six-minute response keeps only exact pairs and warns about cadence',()=>{
  const a=water(),b=water();
  for(const record of [a,b])record.series.points=['07','13','24','30'].map(m=>({time:'2020-07-01T00:'+m+':00Z',value:1}));
  const c=compare(a,b);
  assert.equal(c.left.kind,'points');
  assert.equal(c.paired,4);
  assert.equal(c.timeline.length,4);
  assert.ok(c.timeline.every(t=>t.aExpected===null&&t.bExpected===null));
  assert.match(c.warnings.join(' '),/irregular/);
});

test('expected slots use precise UTC windows without filling outside either preview',()=>{
  const a=water(),b=water();
  const time=m=>'2020-07-01T00:'+String(m).padStart(2,'0')+':00Z';
  Object.assign(a.window,{startTime:time(4),endTime:time(24)});
  Object.assign(b.window,{startTime:time(12),endTime:time(31)});
  a.series.points=[{time:time(18),value:1}];
  b.series.points=[{time:time(18),value:2},{time:time(24),value:null,flags:{quality:'p'}}];
  const c=compare(a,b);
  assert.deepEqual(c.timeline.map(t=>[t.ms,t.aExpected,t.bExpected,t.delta]),[
    [Date.parse(time(6)),true,false,null],[Date.parse(time(12)),true,true,null],
    [Date.parse(time(18)),true,true,1],[Date.parse(time(24)),true,true,null],[Date.parse(time(30)),false,true,null]]);
  const separate=singleTimeline(c.right,'b');
  assert.deepEqual(separate.map(t=>t.ms),[12,18,24,30].map(m=>Date.parse(time(m))));
  assert.equal(separate[0].b,null);
  assert.equal(separate[2].b.flags.quality,'p');
  assert.ok(separate.every(t=>t.bExpected));
  assert.equal(c.right.rows.length,2);
  assert.equal(c.paired,1);
});

test('disjoint dates and different variables share station context without implying shared observations',()=>{
  const a=weather([point(2,1)]),b=weather([point(11,2)]);
  a.window={start:point(1).time,end:point(3).time};
  b.window={start:point(10).time,end:point(12).time};
  const apart=compare(a,b);
  assert.deepEqual(apart.timeline.map(t=>t.ms),[1,2,3,10,11,12].map(d=>Date.parse(point(d).time)));
  assert.ok(apart.timeline.every(t=>t.aExpected!==t.bExpected));
  for(const result of [apart,compare(a,weather([point(2,2)],'TMAX','°C')),compare(a,weather([point(2,null)]))]){
    assert.equal(result.paired,0);
    assert.match(result.warnings.join(' '),/same station/);
    assert.doesNotMatch(result.warnings.join(' '),/share observations|independent evidence/);
  }
  assert.match(compare(a,a).warnings.join(' '),/share observations/);
});

test('water levels need compatible stations, datums and epochs',()=>{
  sideBySide(compare(water(),water('B')),/vertical reference/);
  sideBySide(compare(water(),water('B','MLLW')),/vertical reference/);
  sideBySide(compare(water(),water('A','MSL','2002–2020')),/epochs differ/);
  sideBySide(compare(water(),water('A','')),/datum/);
  sideBySide(compare(water(),water('A','unknown')),/datum/);
  sideBySide(compare(water(),water('')),/station ID/);
  const shared=compare(water('A','NAVD',''),water('B','NAVD',''));
  assert.equal(shared.paired,1);
  assert.match(shared.warnings.join(' '),/realization/);
});
test('invalid calendar labels and date-only water levels cannot fabricate a paired timestamp',()=>{
  const d='2024-03-01',a=weather([{time:'2024-02-30',value:1}]),b=weather([{time:d,value:2}]);
  a.window=b.window={start:d,end:d};
  sideBySide(compare(a,b),/No quantified/);
  const x=water(),y=water();
  x.series.points[0].time='2020-07-01';
  sideBySide(compare(x,y),/No quantified/);
  x.series.points[0].time='2020-06-30T20:00:00-04:00';
  assert.equal(compare(x,y).paired,1);
  x.series.points[0].time='2020-06-30T24:00:00Z';
  sideBySide(compare(x,y),/No quantified/);
  x.series.points[0].time='2020-07-01T00:00:00.0001Z';
  sideBySide(compare(x,y),/No quantified/);
});
test('matching unknown units or internally contradictory products and datums cannot establish compatibility',()=>{
  for(const unit of [' ', 'unknown','N/A']){
    const record=weather([point(1,3)],'PRCP',unit);
    sideBySide(compare(record,record),/units/);
  }
  const a=water(),b=water();
  b.window.datum='MLLW';sideBySide(compare(a,b),/datum/);
  delete b.window.datum;b.series.cadenceMs=a.series.cadenceMs=3600000;
  sideBySide(compare(a,b),/intervals/);
  const daily=weather([point(1,0)]);daily.series.cadenceMs=3600000;
  sideBySide(compare(daily,daily),/daily reporting/);
  const river=weather([point(1,4)],'station-a|ft^3/s','m^3/s');
  river.item.productId='usgs_streamflow';sideBySide(compare(river,river),/units/);
});
test('a true small residual survives cancellation and a finite mean survives subtotal overflow',()=>{
  const series=values=>weather(values.map((value,i)=>point(i+1,value)));
  const a=series([0,0,1e15]),b=series([1e15,0.01,0]);
  assert.equal(compare(a,b).stats.mean,0.01/3);
  assert.equal(compare(b,a).stats.mean,-0.01/3);
  const huge=series([1e308,1e308]),zero=series([0,0]);
  assert.equal(compare(zero,huge).stats.mean,1e308);assert.equal(compare(huge,zero).stats.mean,-1e308);
  sideBySide(compare(huge,series([-1e308,-1e308])),/numeric range/);
});
