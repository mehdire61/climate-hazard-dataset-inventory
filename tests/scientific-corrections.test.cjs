const test=require('node:test'), assert=require('node:assert/strict');
const geometry=require('../src/geometry'), screening=require('../src/screening'), chart=require('../src/observation-chart'), access=require('../src/access');
const {products}=require('../data/catalog.json'),{rules}=require('../data/screening.json');
const point=(lat,lon,day='2020-07-01')=>({mode:'point',lat,lon,radiusKm:0,start:day,end:day});
const area=(w,s,e,n)=>({...point(0,0),mode:'area',geometry:geometry.rectangle(w,s,e,n),bufferKm:0});
const row=(id,q)=>screening.evaluate(products.find(p=>p.product_id===id),rules[id],q,'2026-11-25');
test('well discovery includes both halves of Pacific and Alaska station bounds',()=>{
  const id='usgs_groundwater_discrete_levels';
  for(const q of [point(61.29,-149.6),point(64.8,-147.7),point(13.48,144.8),point(55,179),point(55,-179),area(178,54,-178,56),point(39,-77)])assert.notEqual(row(id,q).status,'excluded');
  assert.equal(row(id,point(47,8)).status,'excluded');
});
test('a zero H precipitation is unquantified and a genuine zero or an hourly temperature stays usable',()=>{
  const range={start:'2020-01-01',end:'2020-01-02'};
  const model=(key,vals)=>chart.model({key,cadenceMs:86400000,points:vals.map(([value,flag],i)=>({time:i?range.end:range.start,value,flags:{measurementFlag:flag}}))},range,'ghcn_daily');
  const one=model('PRCP',[[0,'H']]);assert.equal(one.sum,null);assert.equal(one.peak,null);assert.equal(one.ambiguousRainCount,1);
  const evidence=require('../src/shortlist').previewEvidence('ghcn_daily','precipitation',{station:{id:'FRM00007156'},window:range,series:[{key:'PRCP',points:[{time:range.start,value:0,flags:{measurementFlag:'H'}}]}]});
  assert.match(evidence.label,/indeterminate/);assert.equal(evidence.observationDays,undefined);
  const mixed=model('PRCP',[[0,'H'],[4,'']]);assert.equal(mixed.sum,4);assert.equal(mixed.lowerBound,true);assert.equal(mixed.complete,false);assert.equal(mixed.peak.value,4);
  assert.equal(model('PRCP',[[0,''],[0,'']]).complete,true);assert.equal(model('TMAX',[[0,'H'],[10,'H']]).peak.value,10);
});
test('positive-area bounds distinguish a raster edge, partial overlap and different editions',()=>{
  const edge=area(9,50,10,51);assert.equal(row('chirps_v2_daily',edge).status,'excluded');assert.equal(row('chirps_v3_daily_rnl',edge).spatialRelation,'within');
  assert.equal(row('chirps_v2_daily',area(9,49.9,10,51)).spatialRelation,'partial');
  assert.equal(row('chirps_v2_daily',area(-100,49.9,-99,50)).spatialRelation,'within');
  assert.equal(row('chirps_v2_daily',area(-71,-51,-70,-50)).status,'excluded');
});
test('JRC preserves scenario semantics and qualifies polar native coverage',()=>{
  const id='jrc_glofas_rp100_depth';assert.equal(row(id,point(-84,0)).status,'excluded');
  const gr=row(id,point(70,-40));assert.equal(gr.spatialRelation,'unknown');assert.match(gr.reasons.join(' '),/Greenland.*Antarctica.*500/);
  for(const q of [point(39,-77),point(30,31)])assert.equal(row(id,q).label,'100-year scenario');
});
test('VIIRS dated archive routes and first-day calibration follow the active platforms',()=>{
  const id='viirs_375_active_fire';assert.equal(row(id,point(46,-114,'2012-01-18')).status,'excluded');
  assert.match(row(id,point(-15,29,'2012-01-19')).temporalQualifications.join(' '),/calibration/);
  const count=day=>access.prepare(id,point(0,30,day)).manifest.requests.length;
  assert.equal(count('2018-01-14'),1);assert.equal(count('2018-01-15'),2);assert.equal(count('2023-02-10'),3);
});
test('HURDAT2 adjacent cells, one-basin defaults, and ambiguous archive selection',()=>{
  assert.equal(row('hurdat2',area(-75.15,26,-74.85,26.3)).spatialRelation,'within');
  assert.match(access.prepare('hurdat2',point(21.98,-159.5,'1992-09-11')).files[0].name,/nepac/);
  const options=q=>access.describe('hurdat2',q).options[0];
  assert.equal(options(point(26,-75)).value,'atlantic');
  const shared=rules.hurdat2.domain.regions.find(r=>r.name.includes('Pacific')&&rules.hurdat2.domain.regions.some(a=>a.name.includes('Atlantic')&&String(a.bounds)===String(r.bounds)));
  const [w,s,e,n]=shared.bounds;assert.equal(options(point((s+n)/2,(w+e)/2)).value,'');assert.ok(access.prepare('hurdat2',point((s+n)/2,(w+e)/2)).errors.length);
});
