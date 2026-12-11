const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const vm = require('node:vm');
const geometry = require('../src/geometry.js');

// A subprocess deadline can catch a synchronous UI freeze; an in-process timer cannot.
for (const id of ['montgomery-md', 'maryland', 'montgomery-multipart']) {
  test(`detailed area screening completes without losing coordinates: ${id}`, () => {
    const code = `
      const assert = require('node:assert/strict');
      const screen = require('./src/screening.js');
      const {products} = require('./data/catalog.json');
      const {rules} = require('./data/screening.json');
      const id = process.argv[1];
      const example = require('./data/geography.json').examples.find(e => e.id === (id === 'montgomery-multipart' ? 'montgomery-md' : id));
      let shape = example.geometry;
      if (id === 'montgomery-multipart') {
        // Explicit synthetic second part, translated from the retained real county boundary.
        const second = shape.coordinates.map(ring => ring.map(([lon, lat]) => [lon + 10, lat]));
        shape = {type:'MultiPolygon', coordinates:[shape.coordinates, second]};
      }
      const query = {mode:'area', geometry:shape, bufferKm:0, start:'2020-07-01', end:'2020-07-03'};
      const original = JSON.stringify(query);
      const start = performance.now();
      const results = screen.evaluateAll(products, rules, query, '2026-11-15');
      assert.equal(results.length, products.length);
      assert.equal(new Set(results.map(r => r.productId)).size, products.length);
      assert.ok(results.every(r => r.label !== 'Check inputs'));
      const byId = Object.fromEntries(results.map(r => [r.productId, r]));
      assert.equal(byId.chirps_v3_daily_rnl.spatialRelation, id==='montgomery-md'?'within':'partial');
      if(id!=='montgomery-md')assert.ok(byId.chirps_v3_daily_rnl.reasons.some(s=>s.includes('valid cells')));
      assert.equal(byId.era5_t2m.status, 'possible');
      assert.equal(byId.trmm_3b42_v7.label, 'Outside documented dates');
      assert.equal(byId.ghcn_daily.label, 'Find a station');
      assert.equal(JSON.stringify(query), original, 'All original coordinates must be retained');
      console.log(JSON.stringify({elapsedMs:performance.now() - start}));
    `;
    const run = spawnSync(process.execPath, ['-e', code, id], {
      cwd:path.join(__dirname, '..'), encoding:'utf8', timeout:10000,
    });
    assert.equal(run.error, undefined, `${id} exceeded the 10-second screening deadline: ${run.error}`);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(JSON.parse(run.stdout).elapsedMs < 10000);
  });
}

test('all 242 bundled countries complete full screening with their original polygon parts', () => {
  const code = `
    const assert = require('node:assert/strict');
    const screen = require('./src/screening.js');
    const {products} = require('./data/catalog.json');
    const {rules} = require('./data/screening.json');
    const {features} = require('./data/country-boundaries.json');
    assert.equal(features.length, 242);
    for (const feature of features) {
      const id = feature.properties.id, original = JSON.stringify(feature.geometry), start = performance.now();
      const results = screen.evaluateAll(products, rules, {mode:'area', geometry:feature.geometry, bufferKm:0, start:'2020-07-01', end:'2020-07-03'}, '2026-11-15');
      assert.equal(results.length, products.length, id);
      assert.ok(results.every(r => r.label !== 'Check inputs'), id);
      assert.ok(results.find(r => r.productId === 'mcd64a1').landCheck.countryIds.includes(id), id + ': exact land check retains the selected country');
      assert.equal(JSON.stringify(feature.geometry), original, id + ': coordinates retained');
      assert.ok(performance.now() - start < 10000, id + ': screening exceeded ten seconds');
    }
  `;
  const run = spawnSync(process.execPath, ['-e', code], {cwd:path.join(__dirname, '..'), encoding:'utf8', timeout:60000});
  assert.equal(run.error, undefined, String(run.error));
  assert.equal(run.status, 0, run.stderr);
});

test('land bounding boxes never replace exact holes, part gaps, touching edges or date-line intersections', () => {
  const polygon = (w,s,e,n) => ({type:'Polygon', coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]});
  const reference = {features:[
    {type:'Feature', properties:{id:'MID'}, geometry:polygon(-1,-1,1,1)},
    {type:'Feature', properties:{id:'PAC'}, geometry:polygon(179.5,-0.5,179.8,0.5)},
  ]};
  const context = {SiteGeometry:geometry, turf:require('../vendor/turf.min.js'), URL, Date,
    InventoryApp:{data:{countryBoundaries:reference}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/screening.js'), 'utf8'), context);
  const product = require('../data/catalog.json').products.find(p => p.product_id === 'mcd64a1');
  const rule = require('../data/screening.json').rules.mcd64a1;
  const cases = [
    ['hole', {type:'Polygon', coordinates:[polygon(-2,-2,2,2).coordinates[0],polygon(-1.5,-1.5,1.5,1.5).coordinates[0]]}, []],
    ['gap between parts', {type:'MultiPolygon', coordinates:[polygon(-5,0,-4,1).coordinates,polygon(4,0,5,1).coordinates]}, []],
    ['crossing', polygon(-2,-0.2,2,0.2), ['MID']],
    ['touching edge', polygon(1,0,2,1), ['MID']],
    ['split date line', geometry.rectangle(179,-1,-179,1), ['PAC']],
  ];
  for (const [name, shape, expected] of cases) {
    const result = context.SiteScreening.evaluate(product, rule, {mode:'area',geometry:shape,bufferKm:0,start:'2020-07-01',end:'2020-07-03'}, '2026-11-15');
    assert.deepEqual(Array.from(result.landCheck.countryIds), expected, name);
    assert.deepEqual(Array.from(result.landCheck.interiorCountryIds), name==='touching edge'?[]:expected, name+' positive area');
    assert.equal(result.landCheck.land, expected.length > 0, name);
  }
});

test('repeated area checks reuse successful country clips for the same polygon parts and reference layers', () => {
  const turf = require('../vendor/turf.min.js'), calls = [], ids = new WeakMap();
  const country = (id, shape) => {
    ids.set(shape.coordinates, id);
    return {type:'Feature', properties:{id}, geometry:shape};
  };
  const inside = country('IN', geometry.rectangle(.2,.2,.3,.3));
  const edge = country('EDGE', geometry.rectangle(1,0,2,1));
  const data = {countryBoundaries:{features:[inside,edge]}, lakeBoundaries:{features:[]}};
  let failNext;
  const context = {SiteGeometry:geometry, URL, Date, InventoryApp:{data}, turf:{...turf, intersect(collection) {
    const id = ids.get(collection.features[1].geometry.coordinates);
    if (id) {
      calls.push(id);
      if (id === failNext) {failNext = null; throw new Error('Country clip temporarily unavailable');}
    }
    return turf.intersect(collection);
  }}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/screening.js'), 'utf8'), context);
  const product = require('../data/catalog.json').products.find(p => p.product_id === 'mcd64a1');
  const rule = require('../data/screening.json').rules.mcd64a1;
  const shape = geometry.rectangle(0,0,1,1);
  const query = {mode:'area', geometry:shape, bufferKm:0, start:'2020-07-01', end:'2020-07-03'};
  const check = q => context.SiteScreening.evaluate(product, rule, q, '2026-11-15').landCheck;
  const first = check(query);
  assert.deepEqual(Array.from(first.countryIds), ['IN','EDGE']);
  assert.deepEqual(Array.from(first.interiorCountryIds), ['IN']);
  assert.deepEqual(calls.splice(0), ['IN','EDGE']);
  assert.deepEqual(check({...query, end:'2020-08-03'}), first);
  assert.deepEqual(calls, [], 'Both positive overlap and boundary-only contact are reused');

  const hole = geometry.normalize({type:'Polygon', coordinates:[shape.coordinates[0],geometry.rectangle(.1,.1,.4,.4).coordinates[0]]});
  assert.deepEqual(Array.from(check({...query, geometry:hole}).interiorCountryIds), []);
  assert.deepEqual(calls.splice(0), ['EDGE'], 'A hole with the same exterior gets its own check');
  const multi = geometry.normalize({type:'MultiPolygon', coordinates:[shape.coordinates,geometry.rectangle(5,5,6,6).coordinates]});
  for (const end of ['2020-07-05','2020-07-06']) assert.deepEqual(Array.from(check({...query, geometry:multi, end}).interiorCountryIds), ['IN']);
  assert.deepEqual(calls.splice(0), ['IN','EDGE'], 'Disjoint parts do not add clips; the second check reuses the first');

  data.countryBoundaries = {features:[inside,country('EDGE', geometry.rectangle(.8,0,2,1))]};
  failNext = 'EDGE';
  assert.equal(check(query).areaLandCoverage, 'unknown');
  assert.deepEqual(calls.splice(0), ['IN','EDGE'], 'Changed reference invalidates the earlier query and both clips');
  const recovered = check({...query});
  assert.deepEqual(Array.from(recovered.interiorCountryIds), ['IN','EDGE']);
  assert.equal(recovered.areaLandCoverage, 'partial');
  assert.deepEqual(calls.splice(0), ['EDGE'], 'A failed intersection can be retried');
  data.lakeBoundaries = {features:[{type:'Feature', properties:{name:'Added lake'}, geometry:geometry.rectangle(.22,.22,.28,.28)}]};
  assert.ok(check(query).lakeFraction > 0, 'Replaced lake coverage is evaluated on the original query');
});

test('editing a raw area between checks cannot reuse stale validated polygons', () => {
  const screen = require('../src/screening.js');
  const products = require('../data/catalog.json').products.filter(p => p.product_id === 'chirps_v3_daily_rnl');
  const {rules} = require('../data/screening.json');
  const query = {mode:'area',geometry:structuredClone(geometry.rectangle(31,1,31.4,1.4)),bufferKm:0,start:'2020-07-01',end:'2020-07-03'};
  assert.equal(screen.evaluateAll(products,rules,query,'2026-11-15')[0].spatialRelation,'within');
  for (const point of query.geometry.coordinates[0]) point[1] += 70;
  assert.equal(screen.evaluateAll(products,rules,query,'2026-11-15')[0].spatialRelation,'outside');
  query.geometry.coordinates[0][1][1] = 95;
  assert.equal(screen.evaluateAll(products,rules,query,'2026-11-15')[0].label,'Check inputs');
});

test('an edited point cannot inherit the previous jurisdiction, radar coverage or reporting zone', () => {
  const screen=require('../src/screening.js'),{rules}=require('../data/screening.json');
  const ids=['usdm_weekly_drought','mrms_radaronly_qpe','ncei_storm_events_hail'];
  const products=require('../data/catalog.json').products.filter(p=>ids.includes(p.product_id));
  const q={mode:'point',lat:38.9,lon:-77.04,radiusKm:10,start:'2024-08-16',end:'2024-08-19'};
  const single=()=>products.map(p=>screen.evaluate(p,rules[p.product_id],q));
  const batch=()=>screen.evaluateAll(products,rules,q);
  assert.ok(single().every(r=>r.spatialRelation==='within'));
  assert.ok(batch().every(r=>r.spatialRelation==='within'));
  for(const [lat,lon] of [[43.65,-79.38],[32.37,-64.70]]){
    Object.assign(q,{lat,lon});
    assert.deepEqual(single(),products.map(p=>screen.evaluate(p,rules[p.product_id],{...q})));
    assert.deepEqual(batch(),screen.evaluateAll(products,rules,{...q}));
  }
});

test('a Lake Erie footprint enclosing an island has mixed land and water even with all corners in water',()=>{
  const screen=require('../src/screening.js'),{rules}=require('../data/screening.json');
  const product=require('../data/catalog.json').products.find(p=>p.product_id==='smap_l4_surface_rootzone_moisture');
  const shape=geometry.rectangle(-82.70,41.73,-82.62,41.84);
  const check=geometry=>screen.evaluate(product,rules[product.product_id],{mode:'area',geometry,bufferKm:0,start:'2020-07-01',end:'2020-07-31'});
  const result=check(shape);
  assert.deepEqual(result.landCheck.lakeNames,['Lake Erie']);
  assert.equal(result.landCheck.withinLake,false);
  assert.equal(result.partial,true);
  assert.match(result.maskQualification,/Mapped inland water covers 60\.33%/);
  assert.deepEqual(check({type:'Feature',geometry:shape,properties:{}}),result);
  assert.equal(check(geometry.rectangle(-82.70,41.73,-82.69,41.74)).landCheck.withinLake,true);
});

test('coarse mask fractions count lakes and coastal gaps once and reserve partial fit for at least 1%', () => {
  const product=require('../data/catalog.json').products.find(p=>p.product_id==='esa_cci_sm_combined_v09_2');
  const rule=require('../data/screening.json').rules[product.product_id];
  const rectangle=(w,e)=>geometry.rectangle(w,0,e,1);
  const feature=(g,properties)=>({type:'Feature',geometry:g,properties});
  const check=(landEnd,lake,footprint=rectangle(0,10))=>{
    const data={countryBoundaries:{features:[feature(rectangle(-1,landEnd),{id:'TST'})]},
      lakeBoundaries:{features:lake?[feature(lake,{name:'Test Lake'})]:[]}};
    const context={SiteGeometry:geometry,turf:require('../vendor/turf.min.js'),URL,Date,InventoryApp:{data}};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/screening.js'),'utf8'),context);
    return context.SiteScreening.evaluate(product,rule,{mode:'area',geometry:footprint,bufferKm:0,start:'2020-07-01',end:'2020-07-31'},'2026-11-24');
  };
  const overlap=check(9.96,rectangle(9.93,10));
  assert(Math.abs(overlap.landCheck.maskFraction-0.007)<1e-10);
  assert(Math.abs(overlap.landCheck.outsideFraction-0.004)<1e-10);
  assert(Math.abs(overlap.landCheck.lakeFraction-0.007)<1e-10);
  assert.equal(overlap.partial,false);assert.match(overlap.maskQualification,/^Mapped inland water and area outside.*0.7%.*Test Lake/);
  for(const [coast,partial] of [[9.9001,false],[9.9,true],[9.8999,true],[4,true]]){
    const result=check(coast,null);
    assert.equal(result.partial,partial,String(coast));assert.match(result.maskQualification,/^Area outside.*native land\/water mask/);
    assert.equal(result.spatialRelation,partial?'partial':'within');
    assert.equal(!!result.partialFromLimitedLakes,false);
  }
  for(const [lakeEnd,partial,eligible] of [[2.0999,false,false],[2.1,true,true],[2.49999,true,true],[2.5,true,false],[2.51,true,false]]){
    const result=check(11,rectangle(2,lakeEnd));
    assert.equal(result.partial,partial,String(lakeEnd));assert.equal(!!result.partialFromLimitedLakes,eligible,String(lakeEnd));
    assert.match(result.maskQualification,/^Mapped inland water covers/);
    if(lakeEnd===2.49999)assert.match(result.maskQualification,/<5%/);
  }
  assert.equal(!!check(9.91,rectangle(2,2.03)).partialFromLimitedLakes,false,'coast dominates');
  assert.equal(!!check(9.94,rectangle(2,2.06)).partialFromLimitedLakes,false,'equal contributions');
  assert.equal(!!check(9.9,rectangle(2,2.2)).partialFromLimitedLakes,false,'outside reaches 1%');
  const tangency=check(11,rectangle(10,11));
  assert.equal(tangency.landCheck.lakeFraction,0);assert.equal(tangency.partial,false);
  assert.match(tangency.maskQualification,/touches the mapped shoreline/);assert.doesNotMatch(tangency.maskQualification,/covers/);
  const split={type:'MultiPolygon',coordinates:[rectangle(0,1).coordinates,rectangle(2,3).coordinates,rectangle(8,9).coordinates]};
  assert(Math.abs(check(2.5,null,split).landCheck.maskFraction-0.5)<1e-10);
  const inLake=check(11,rectangle(-1,11));
  assert.equal(inLake.landCheck.withinLake,true);assert.match(inLake.label,/lake mask/i);
  const waterWithIsland=geometry.normalize({type:'Polygon',coordinates:[geometry.rectangle(-1,-1,11,2).coordinates[0],geometry.rectangle(2,.2,8,.8).coordinates[0]]});
  const mixed=check(11,waterWithIsland);
  const sin=d=>Math.sin(d*Math.PI/180);
  assert(Math.abs(mixed.landCheck.lakeFraction-(1-0.6*(sin(.8)-sin(.2))/sin(1)))<1e-10);
  assert.equal(mixed.landCheck.withinLake,false);
  assert.equal(check(11,waterWithIsland,waterWithIsland).landCheck.withinLake,true);
  const holed=geometry.normalize({type:'Polygon',coordinates:[rectangle(0,10).coordinates[0],geometry.rectangle(2,.2,3,.8).coordinates[0]]});
  assert.equal(check(11,geometry.rectangle(2.1,.3,2.9,.7),holed).landCheck.maskFraction,0);
});

test('a small coastal mismatch cannot establish jurisdiction across a foreign edge or a detached offshore part',()=>{
  const {products}=require('../data/catalog.json'),{rules}=require('../data/screening.json');
  const prism=products.find(p=>p.product_id==='prism_conus_daily_ppt');
  const rect=(w,e)=>geometry.rectangle(w,30,e,31),land=(id,w,e)=>({type:'Feature',properties:{id},geometry:rect(w,e)});
  const evaluate=(end,extra=[],footprint=rect(-100,-90))=>{
    const data={countryBoundaries:{features:[land('USA',-101,end),...extra]},lakeBoundaries:{features:[]}};
    const context={SiteGeometry:geometry,turf:require('../vendor/turf.min.js'),URL,Date,InventoryApp:{data}};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/screening.js'),'utf8'),context);
    return context.SiteScreening.evaluate(prism,rules[prism.product_id],{mode:'area',geometry:footprint,bufferKm:0,start:'2020-07-01',end:'2020-07-31'},'2026-11-24');
  };
  assert.equal(evaluate(-90.04).spatialRelation,'within');
  assert.equal(evaluate(-90.1).label,'Check extent edge');
  for(const west of [-90,-90.01]){
    const result=evaluate(-90.04,[land('CAN',west,-89)]);
    assert.equal(result.label,'Check extent edge');assert.match(result.spatial,/CAN/);
  }
  const split={type:'MultiPolygon',coordinates:[rect(-100,-91).coordinates,rect(-90,-89.99).coordinates]};
  assert.equal(evaluate(-90.5,[],split).label,'Check extent edge');
});
