const test=require('node:test'),assert=require('node:assert/strict');
const shortlist=require('../src/shortlist.js'),screen=require('../src/screening.js'),areas=require('../src/areas.js');
const {products}=require('../data/catalog.json'),{rules}=require('../data/screening.json'),groups=require('../data/hazard_groups.json');
const byId=new Map(products.map(p=>[p.product_id,p])),dates={start:'2020-07-01',end:'2020-07-03'};
const dc={mode:'point',lat:38.9,lon:-77.04,radiusKm:100,...dates};
const battery={...dc,lat:40.7006,lon:-74.0142,radiusKm:25,start:'2012-10-29',end:'2012-10-30'};
function rank(hazard,query,evidence=new Map(),measurementId=''){
  const ids=new Set([...groups.find(g=>g.id===hazard).products,...shortlist.measurement(hazard,measurementId)?.[2]||[]]);
  const rows=screen.evaluateAll(products,rules,query,'2026-11-25');
  return [...shortlist.rank(rows.filter(r=>ids.has(r.productId)),{byId,rules,evidence,hazard,query,measurementId,limit:3,
    offshore:rows.some(r=>r.landCheck?.land===false),regionalRain:hazard==='precipitation'&&rows.some(r=>r.productId==='stage_iv'&&r.status==='possible'&&r.spatialRelation==='within')})];
}
const file={level:2,label:'Files listed · global files'},stations={level:2,label:'Stations listed · In search radius'};
function listed(hazard){
  const ev=new Map(['nldas2_hourly_forcing_precip','daymet_v4r1_daily_prcp','smap_l3_enhanced_surface_moisture','gpm_imerg_final_v07b'].map(id=>[shortlist.key(id,hazard),file]));
  for(const id of hazard==='precipitation'?['ghcn_daily']:['usgs_streamflow','noaa_coops_water_level'])ev.set(shortlist.key(id,hazard),stations);
  return ev;
}
test('local precipitation observations and radar-gauge fit survive routine file availability',()=>{
  const ev=listed('precipitation');
  const baseline=rank('precipitation',dc);
  assert.deepEqual(baseline,['stage_iv','gpm_imerg_final_v07b','ghcn_daily']);
  assert.deepEqual(new Set(rank('precipitation',dc,ev)),new Set(baseline));
  assert.deepEqual(rank('flood',dc,ev),rank('flood',dc));
  assert.deepEqual(rank('precipitation',dc,listed('flood')),baseline);
  ev.set(shortlist.key('ghcn_daily','precipitation'),{level:-1});assert(!rank('precipitation',dc,ev).includes('ghcn_daily'));
});
test('coastal water level and discharge can both qualify, and flood context cannot displace direct flood sources',()=>{
  for(const ev of [new Map(),listed('flood')]){
    const picked=rank('flood',battery,ev);
    assert(picked.includes('noaa_coops_water_level'),picked);
    assert(picked.every(id=>!rules[id].context_for?.includes('flood')),picked);
  }
});
test('a new support type cannot outrank full-period and area alternatives on a country project',async()=>{
  for(const iso of ['MEX','CAN']){
    const b=await areas.load({kind:'country',id:iso}),q={...dates,mode:'area',geometry:b.geometry,areaSource:b.source,bufferKm:0};
    const list=rank('precipitation',q);assert(!list.some(id=>id.startsWith('mrms_')),list);
    assert(list.includes('ghcn_daily'));if(iso==='MEX')assert(list.some(id=>id.startsWith('chirps_v3')),list);
  }
});
test('explicit quantities retain regional eligibility and distinguish station and model extrema',()=>{
  const atlas='noaa_atlas14_precip_frequency', pilot='noaa_atlas15_montana_v1_pilot';
  const toronto={...dc,lat:43.65,lon:-79.38},montana={...dc,lat:45.78,lon:-108.5};
  assert.deepEqual(rank('flood',battery,new Map(),'design-rain'),[atlas]);
  assert.deepEqual(rank('precipitation',toronto,new Map(),'design-rain'),[]);
  assert.deepEqual(rank('precipitation',montana,new Map(),'design-rain'),[atlas,pilot]);
  assert.equal(rank('flood',battery,new Map(),'coastal-level')[0],'noaa_coops_water_level');
  const suva={...dc,lat:-18.15,lon:178.43};
  assert.deepEqual(rank('temperature',suva,new Map(),'daily-extrema'),['ghcn_daily']);
  assert.deepEqual(rank('temperature',suva,new Map(),'interval-extrema'),['era5_t2m_interval_extrema']);
  assert(rank('temperature',suva,new Map(),'hourly-air').includes('era5_t2m'));
  assert(rank('precipitation',toronto,new Map(),'subdaily-rain').includes('gpm_imerg_final_v07b'));
  assert.notEqual(shortlist.key('ghcn_daily','drought'),shortlist.key('ghcn_daily','drought','daily-rain'));
});
test('coastal Atlas 14 coverage requires a valid NOAA cell and preserves neighboring cautions',()=>{
  const id='noaa_atlas14_precip_frequency',at=(lat,lon)=>screen.evaluate(byId.get(id),rules[id],{...dc,lat,lon},'2026-11-25');
  assert.match(at(battery.lat,battery.lon).spatial,/published NOAA Atlas 14 Volume 10 grid cell/);
  for(const [lat,lon] of [[40.1,-73.5],[43.65,-79.38],[0,180]])assert.notEqual(at(lat,lon).spatialRelation,'within');
  for(const [lat,lon] of [[47.61,-122.33],[45.52,-122.68]]){
    const r=at(lat,lon);assert.notEqual(r.spatialRelation,'within');
    assert(r.reasons.some(line=>line.includes('Arkell')&&line.includes('Atlas 2')&&line.includes('49')));
  }
});
