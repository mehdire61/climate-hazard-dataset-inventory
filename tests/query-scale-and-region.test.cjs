const test=require('node:test');
const assert=require('node:assert/strict');
const screen=require('../src/screening.js');
const geo=require('../src/geometry.js');
const {products}=require('../data/catalog.json');
const {rules}=require('../data/screening.json');
const county=require('../data/geography.json').examples.find(e=>e.id==='montgomery-md').geometry;
const harvey={mode:'point',lat:29.76,lon:-95.37,radiusKm:25,start:'2017-08-24',end:'2017-09-03'};
const queryFor=g=>({...harvey,mode:'area',geometry:g,bufferKm:0});
function check(id,q){return screen.evaluate(products.find(p=>p.product_id===id),rules[id],q,'2026-11-17');}

test('a contained county has ordinary regional eligibility without implying observations, marks or valid pixels',()=>{
  const results=screen.evaluateAll(products,rules,queryFor(county),'2026-11-17');
  for(const id of ['usgs_streamflow','noaa_coops_water_level','stage_iv','mtbs','ncei_storm_events_hail']){
    const r=results.find(r=>r.productId===id);
    assert.equal(r.spatialRelation,'within',id);
    assert.equal(r.spatial,'Inside mapped provider region',id);
    assert.ok(r.reasons.some(reason=>reason.includes('Verify local stations')),id);
  }
  assert.equal(results.find(r=>r.productId==='usgs_streamflow').label,'Find a station');
});

test('border crossing, foreign land in a broad box, offshore, and distant foreign network lookup retain qualifications',()=>{
  for(const shape of [geo.rectangle(-111,48,-109,50),geo.rectangle(-79.5,43.6,-79.3,43.75),geo.rectangle(-75.5,37,-74.5,38)]){
    for(const id of ['usgs_streamflow','stage_iv'])assert.equal(check(id,queryFor(shape)).spatialRelation,'near',id);
  }
  assert.equal(check('usgs_streamflow',{...harvey,lat:-1.2921,lon:36.8219}).spatialRelation,'unknown');
  const coast=geo.rectangle(-77.4,38.8,-77.2,39);
  const outside=geo.rectangle(-75.2,37.2,-75,37.5);
  const multipart={type:'MultiPolygon',coordinates:[coast.coordinates,outside.coordinates]};
  assert.equal(check('stage_iv',queryFor(multipart)).spatialRelation,'near');
});

test('a project can touch the generalized provider boundary without extending across it',()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const ref={type:'Feature',properties:{id:'USA'},geometry:geo.rectangle(-96,29,-95,30)};
  const context={SiteGeometry:geo,turf:require('../vendor/turf.min.js'),InventoryApp:{data:{countryBoundaries:{features:[ref]}}},Date,URL};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/screening.js'),'utf8'),context);
  const p=products.find(x=>x.product_id==='stage_iv');
  const relation=shape=>context.SiteScreening.evaluate(p,rules.stage_iv,queryFor(shape),'2026-11-17').spatialRelation;
  assert.equal(relation(geo.rectangle(-95.9,29.3,-95.4,29.6)),'within');
  assert.equal(relation(geo.rectangle(-95.9,29.3,-95,29.6)),'near');
});

test('short submonthly requests preserve archive dates and distinguish aggregate statistics from within-file daily data',()=>{
  for(const [id,label] of [['gpcc_monthly_v2025','Monthly totals only'],['hadex3','Monthly or coarser indices']]){
    const r=check(id,harvey);
    assert.equal(r.label,label);assert.equal(r.status,'possible');
    assert.ok(r.temporalSegments.every(s=>s.kind==='documented'));
    assert.equal(r.resolutionChecks[0].dimension,'time');
    assert.equal(check(id,{...harvey,start:'2016-02-01',end:'2016-02-29'}).resolutionChecks.length,0);
    assert.equal(check(id,{...harvey,start:'2016-02-01',end:'2016-02-28'}).resolutionChecks.length,1);
  }
  assert.equal(check('mcd64a1',harvey).resolutionChecks.length,0);
  assert.equal(check('stage_iv',harvey).resolutionChecks.length,0);
});

test('outside dates and missing GRACE months cannot complete an aggregate within the archive',()=>{
  for(const [id,start,end,warning] of [
    ['openet_ensemble_monthly_v2','2024-12-31','2025-01-31','Monthly ET totals only'],
    ['gpcc_monthly_v2025','1890-12-01','1891-01-01','Monthly totals only'],
    ['grace_jpl_mascon_cri_rl063_v04','2017-06-30','2018-06-01','Monthly storage estimates'],
    ['usdm_weekly_drought','1999-12-01','2000-01-04','Weekly drought classification'],
    ['modis_mod16a2gf_actual_et','1999-12-01','2000-01-07','Composite ET totals only']
  ]){
    const r=check(id,{...harvey,start,end});
    assert.equal(r.label,'Part of dates fit',id);
    assert.ok(r.notices.includes(warning),id);
    assert.ok(r.temporalSegments.some(s=>s.kind==='outside'),id);
  }
  for(const [id,start,end] of [
    ['openet_ensemble_monthly_v2','2024-12-01','2025-01-31'],
    ['openet_ensemble_monthly_v2','2025-01-01','2025-01-02'],
    ['grace_jpl_mascon_cri_rl063_v04','2017-06-30','2018-06-30'],
    ['modis_mod16a2gf_actual_et','1999-12-01','2000-01-08'],
    ['usdm_weekly_drought','1999-12-01','2000-01-10']
  ])assert.ok(!check(id,{...harvey,start,end}).resolutionChecks.some(c=>c.dimension==='time'),id);
});

test('GRACE warns about point and small-polygon support independently of monthly solutions',()=>{
  const id='grace_jpl_mascon_cri_rl063_v04';
  const period={start:'2020-07-01',end:'2020-07-31'};
  const r=check(id,{...queryFor(county),...period});
  assert.equal(r.label,'Monthly solution documented');assert.equal(r.temporalSegments[0].kind,'documented');
  const space=r.resolutionChecks.find(c=>c.dimension==='space');
  assert.ok(space.projectAreaKm2>1300&&space.projectAreaKm2<1320);
  assert.ok(space.nativeMeanAreaKm2>112000&&space.nativeMeanAreaKm2<113000);
  assert.equal(space.evidenceId,'GRACE_GUIDE');
  const point=check(id,{...harvey,start:'2020-07-01',end:'2020-07-03'});
  assert.deepEqual(point.resolutionChecks.map(c=>c.dimension),['time','space']);
  for(const end of ['2020-07-01','2020-07-03']){
    const short=check(id,{...harvey,start:'2020-07-01',end});
    assert.equal(short.status,'possible');assert.equal(short.label,'Monthly storage estimates');
    assert(short.notices.includes('Regional storage scale'));
    assert.equal(short.monthlySolutions[0].month,'2020-07');assert.match(short.reasons.join(' '),/JPL lists sampling bounds/);
  }
  assert.equal(point.resolutionChecks[1].projectAreaKm2,null);
  const large=geo.rectangle(-110,28,-90,43);
  assert.equal(check(id,{...queryFor(large),...period}).resolutionChecks.length,0);
  const outer=geo.rectangle(170,-20,-170,-10);
  assert.ok(geo.areaKm2(outer)>2000000);
  const hole=geo.rectangle(-108,29,-100,35);
  assert.ok(Math.abs(geo.areaKm2({type:'Polygon',coordinates:[large.coordinates[0],hole.coordinates[0]]})-(geo.areaKm2(large)-geo.areaKm2(hole)))<0.01);
});

test('short drought and ET windows retain archive dates and report their measurement support',()=>{
  const time=(id,start,end)=>check(id,{...harvey,start,end}).resolutionChecks.map(c=>c.label);
  for (const [id,label] of [['openet_ensemble_monthly_v2','Monthly ET totals only'],['usdm_weekly_drought','Weekly drought classification'],['modis_mod16a2gf_actual_et','Composite ET totals only']]) {
    assert.deepEqual(time(id,'2020-07-01','2020-07-03'),[label]);
    assert.deepEqual(time(id,'2020-07-01','2020-07-31'),[]);
  }
  assert.deepEqual(time('usdm_weekly_drought','2020-07-01','2020-07-07'),[]);
  assert.deepEqual(time('modis_mod16a2gf_actual_et','2020-12-26','2020-12-31'),[]);
  assert.deepEqual(time('modis_mod16a2gf_actual_et','2019-12-27','2019-12-31'),[]);
  assert.deepEqual(time('modis_mod16a2gf_actual_et','2020-12-27','2020-12-31'),['Composite ET totals only']);
});

test('U.S. footprints distinguish foreign land, regional volumes and the national drought polygon archive',()=>{
  const at=(id,lat,lon)=>check(id,{...harvey,lat,lon});
  for (const id of ['prism_conus_daily_ppt','openet_ensemble_monthly_v2','gridmet_daily_precipitation','usdm_weekly_drought','noaa_atlas14_precip_frequency'])
    assert.notEqual(at(id,43.65,-79.38).spatialRelation,'within',id);
  for(const [lat,lon] of [[47.61,-122.33],[45.52,-122.68]]) {
    const result=at('noaa_atlas14_precip_frequency',lat,lon);
    assert.match(result.spatial,/Check published Atlas 14 volume/);
    assert.match(result.reasons.join(' '),/Atlas 2/);
  }
  assert.equal(at('noaa_atlas14_precip_frequency',43.62,-116.20).spatialRelation,'within');
  for(const [lat,lon] of [[61.22,-149.9],[21.31,-157.86],[18.26,-66.5]])
    assert.equal(at('usdm_weekly_drought',lat,lon).spatialRelation,'within');
  const island=at('usdm_weekly_drought',18.34,-64.93);
  assert.equal(island.status,'excluded');assert.match(island.reasons.join(' '),/separate island assessments/);
});

test('Daymet assigns island dates to Puerto Rico and preserves mixed footprints and calendar gaps',()=>{
  const id='daymet_v4r1_daily_prcp',q={...harvey,lat:18.47,lon:-66.11,start:'1970-06-01',end:'1970-06-30'};
  const island=check(id,q);
  assert.equal(island.status,'possible');assert.equal(island.temporalSegments[0].kind,'documented');
  for(const [lat,lon] of [[38.9,-77.04],[21.31,-157.86],[43.65,-79.38]])
    assert.equal(check(id,{...q,lat,lon}).status,'excluded');
  const pr=geo.rectangle(-66.6,18.2,-66.5,18.3),md=geo.rectangle(-77.2,39,-77.1,39.1);
  assert.equal(check(id,{...q,...queryFor(pr),start:q.start,end:q.end}).status,'possible');
  const mixed=check(id,{...queryFor({type:'MultiPolygon',coordinates:[pr.coordinates,md.coordinates]}),start:q.start,end:q.end});
  assert.equal(mixed.status,'unresolved');assert.equal(mixed.temporal,'Dates partly fit across the area');
  assert.equal(check(id,{...q,start:'1968-12-31',end:'1968-12-31'}).status,'excluded');
});

test('Daymet applies regional dates on foreign land and retains uncertainty within the Puerto Rico file envelope',()=>{
  const id='daymet_v4r1_daily_prcp',early={start:'1970-06-01',end:'1970-06-30'};
  const at=(lat,lon)=>check(id,{...harvey,lat,lon,...early});
  for(const [lat,lon] of [[23.11,-82.37],[14.63,-90.51],[25.04,-77.35],[66.94,-53.67],[26,-72]]){
    const r=at(lat,lon);assert.equal(r.status,'excluded');assert.deepEqual(r.temporalSegments.map(s=>s.kind),['outside']);
  }
  const cuba=geo.rectangle(-82.45,23.06,-82.29,23.15),stThomas=geo.rectangle(-64.96,18.33,-64.91,18.36);
  const mixed={type:'MultiPolygon',coordinates:[stThomas.coordinates,cuba.coordinates]};
  for(const r of [at(18.34,-64.93),at(17.45,-65.3),check(id,{...queryFor(stThomas),...early}),check(id,{...queryFor(mixed),...early})]){
    assert.equal(r.status,'unresolved');assert.equal(r.temporal,'Regional dates need checking');
    assert.deepEqual(r.temporalSegments.map(s=>s.kind),['uncertain']);assert.ok(!r.notices.includes('Part of dates fit'));
    assert.match(r.reasons.join(' '),/Puerto Rico.*1950-01-01/);
  }
  assert.equal(at(17.45,-65.3).landCheck.land,false);
  assert.equal(check(id,{...harvey,lon:-64.93,lat:18.34,start:'1972-12-31',end:'1972-12-31'}).status,'excluded');
  const later=check(id,{...harvey,lon:-82.37,lat:23.11,start:'1985-06-01',end:'1985-06-30'});
  assert.equal(later.status,'unresolved');assert.equal(later.spatialRelation,'near');assert.equal(later.temporalSegments[0].kind,'documented');
});

test('Stage IV screens the selected regional archive and leaves partly intersecting grids qualified',()=>{
  const id='stage_iv',early={start:'2010-06-01',end:'2010-06-30'};
  const at=(lat,lon,dates=early)=>check(id,{...harvey,lat,lon,...dates});
  for(const [lat,lon] of [[18.49,-69.93],[18.42,-64.64],[17.45,-65.3]]){
    const r=at(lat,lon);assert.equal(r.status,'excluded');assert.deepEqual(r.temporalSegments.map(s=>s.kind),['outside']);
    const start=at(lat,lon,{start:'2017-03-31',end:'2017-04-01'});
    assert.deepEqual(start.temporalSegments.map(s=>s.kind),['outside','documented']);
    assert.equal(start.spatialRelation,'near');
  }
  const mixed=check(id,{...queryFor(geo.rectangle(-83,18,-66,24)),...early});
  assert.equal(mixed.status,'unresolved');assert.deepEqual(mixed.temporalSegments.map(s=>s.kind),['uncertain']);
  for(const [lat,lon,region] of [[43.5,-87,'CONUS'],[18.50,-66.12,'Puerto Rico'],[61.20,-150.10,'Alaska']]){
    const r=at(lat,lon,{start:'2020-06-01',end:'2020-06-01'});
    assert.equal(r.spatial,`Inside ${region} grid envelope`);assert.match(r.reasons.join(' '),/valid cell/);
  }
});

test('SMAP safe mode separates the missing L3 retrievals from ongoing model-only L4 estimates',()=>{
  const l3='smap_l3_enhanced_surface_moisture',l4='smap_l4_surface_rootzone_moisture';
  const range=(id,start,end)=>check(id,{...harvey,start,end});
  assert.equal(range(l3,'2019-06-20','2019-07-22').status,'excluded');
  assert.equal(range(l3,'2019-06-19','2019-07-23').partial,true);
  for(const date of ['2019-06-19','2019-07-23'])assert.equal(range(l3,date,date).status,'possible');
  const model=range(l4,'2019-06-20','2019-07-22');
  assert.equal(model.status,'possible');assert.match(model.reasons.join(' '),/without contemporaneous SMAP/);
});
