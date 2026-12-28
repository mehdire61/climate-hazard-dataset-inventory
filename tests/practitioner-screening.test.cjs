const test=require('node:test');
const assert=require('node:assert/strict');
const areas=require('../src/areas.js'),geo=require('../src/geometry.js'),screen=require('../src/screening.js');
const access=require('../src/access.js'),short=require('../src/shortlist.js'),basins=require('../src/global-basins.js');
const {rules}=require('../data/screening.json'),{products}=require('../data/catalog.json');
const groups=require('../data/hazard_groups.json'),byId=new Map(products.map(p=>[p.product_id,p]));
const point=(lat,lon,radiusKm=25)=>({mode:'point',lat,lon,radiusKm,start:'2020-07-01',end:'2020-07-31'});
const area=geometry=>({...point(0,0),mode:'area',geometry,bufferKm:0});
const run=(id,q)=>screen.evaluate(byId.get(id),rules[id],q);
function shortlist(hazard,q,choice='',catalog=byId,limit=3){
  const selected=new Set([...groups.find(g=>g.id===hazard).products,...short.measurement(hazard,choice)?.[2]||[]]);
  const results=screen.evaluateAll(products.filter(p=>selected.has(p.product_id)),rules,q);
  return [...short.rank(results,{query:q,byId:catalog,rules,hazard,measurementId:choice,evidence:new Map(),offshore:results.some(r=>r.landCheck?.land===false),limit})];
}
test('mapped U.S. shoreline points and opposite-bank cities retain distinct jurisdiction and product limits',()=>{
  for(const [lat,lon] of [[40.7128,-74.006],[31.7619,-106.485],[25.7617,-80.1918],[38.9784,-76.4922]]){
    for(const id of ['stage_iv','prism_conus_daily_ppt','usdm_weekly_drought'])assert.equal(run(id,point(lat,lon)).spatialRelation,'within',id);
  }
  for(const [lat,lon,id] of [[31.6904,-106.4245,'MEX'],[46.5168,-84.3333,'CAN'],[46.5219,-84.3461,'CAN']]){
    const r=run('usdm_weekly_drought',point(lat,lon));assert.deepEqual(r.landCheck.countryIds,[id]);
    assert(!shortlist('drought',point(lat,lon)).includes('usdm_weekly_drought'));
  }
  assert.equal(run('prism_conus_daily_ppt',point(18.4655,-66.1057)).status,'excluded');
});
test('source ring split conserves both lobes, holes and area while raw uploads stay strict',async()=>{
  const pinched=[[0,0],[2,0],[2,2],[4,2],[4,4],[2,4],[2,2],[0,2],[0,0]];
  const hole=[[2.5,2.5],[2.5,3],[3,3],[3,2.5],[2.5,2.5]];
  const feature={type:'Feature',properties:{GEOID:'4835000'},geometry:{type:'Polygon',coordinates:[pinched,hole]}};
  assert.throws(()=>geo.normalize(feature),/repeats a vertex/);
  const result=await areas.load({kind:'place',layer:28,id:'4835000',name:'Fixture'},{fetchImpl:async()=>Response.json({type:'FeatureCollection',features:[feature]})});
  assert.match(result.source.processing,/Split provider rings/);
  assert(Math.abs(geo.areaKm2(result.geometry)*1e6-require('../vendor/turf.min.js').area(feature))<0.01);
  const q=area(result.geometry);
  for(const [lon,lat,covered] of [[1,1,true],[3.5,3.5,true],[2.7,2.7,false],[1,3,false]])assert.equal(geo.includesStation(q,{lon,lat}),covered);
  assert.equal(areas.censusJurisdiction(geo.rectangle(0,0,1,1)),undefined);
});
test('cross-border river outlines and hard grid-edge contacts are never promoted to a domestic whole-area fit',async()=>{
  const saved=require('../data/geography.json').examples.find(a=>a.id==='maryland');
  const maryland={...area(geo.normalize(saved.geometry)),areaSource:saved.source};
  assert(shortlist('drought',maryland).includes('usdm_weekly_drought'));
  assert.match(run('usdm_weekly_drought',maryland).maskQualification,/generalized land outline/);
  for(const id of ['4219','4406','4238']){
    const b=await basins.load('mrb',id),q={...area(b.geometry),areaSource:b.source};
    const result=run('usdm_weekly_drought',q);assert(!result.domesticLandAssessment);assert.notEqual(result.spatialRelation,'within');
  }
  for(const id of ['nldas2_hourly_forcing_precip','noaa_atlas15_montana_v1_pilot']){
    const [w,s,e,n]=rules[id].domain.bounds, mid=(s+n)/2;
    assert.equal(run(id,area(geo.rectangle(e,mid,e+0.1,mid+.1))).spatialRelation,'outside');
    const montana=id==='noaa_atlas15_montana_v1_pilot';
    // The catalog envelope extends into North Dakota and Idaho. Test Montana's actual eastern boundary.
    assert.equal(run(id,area(geo.rectangle(montana?-104.1:e-.01,mid,e+.1,mid+.1))).spatialRelation,'partial');
    assert.equal(run(id,area(geo.rectangle(montana?-109:w+.01,mid,montana?-108.9:w+.1,mid+.1))).spatialRelation,'within');
  }
});
test('station, daily rainfall and altimetry shortlists respect measurement, location, dates and units',()=>{
  assert(!shortlist('snow',point(31.7619,-106.485,100)).includes('nrcs_snotel_daily_swe'));
  assert(shortlist('snow',point(45.04315,-116.13253)).includes('nrcs_snotel_daily_swe'));
  for(const [lat,lon] of [[60.17,24.94],[64.1466,-21.94],[63.43,10.4],[62.03,129.73]]){
    const ids=shortlist('drought',point(lat,lon),'daily-rain',byId,15);
    for(const id of ['ghcn_daily','gpm_imerg_final_v07b','era5_single_level_water_balance'])assert(ids.includes(id),ids.join(','));
    assert(!ids.includes('gpcc_monthly_v2025'));
  }
  assert.match(short.measurement('drought','daily-rain')[3],/half-hourly rates/);
  assert.notEqual(short.key('ghcn_daily','drought','daily-rain'),short.key('ghcn_daily','precipitation','daily-rain'));
  assert(access.projectLakes(point(46.2044,6.1432)).some(r=>r.choice.value.endsWith('/leman')&&r.basis==='mapped lake outline'));
  const caspian=point(42,50,0);
  assert(shortlist('drought',caspian).includes('c3s_lake_water_level'));
  assert(!shortlist('drought',point(0,-148)).includes('c3s_lake_water_level'));
});
test('Census shoreline corroborates terrestrial portions of Sabine estuary units while the Lake Michigan unit keeps its lake warning',async()=>{
  for(const [layer,id,expected] of [['l5','7050047840',true],['l6','7060047850',true],['l5','7050450430',false]]){
    const b=await basins.load(layer,id),query={...area(b.geometry),areaSource:b.source},r=run('usdm_weekly_drought',query);
    assert.equal(shortlist('drought',query).includes('usdm_weekly_drought'),expected);
    assert(r.maskQualification);
    if(expected){assert.match(r.reasons.join(' '),/finer Census cartographic outline/);assert.notEqual(r.spatialRelation,'within');}
    else assert.equal(r.label,'Check lake mask');
  }
});
test('rainfall tie decisions are invariant to display names and distinguish whole months from short events',()=>{
  const renamed=new Map([...byId].map(([id,p])=>[id,{...p,product_name:id==='gpm_imerg_final_v07b'?'ZZZ':'AAA '+id}]));
  const month=point(28.6139,77.209),storm={...month,end:'2020-07-03'};
  for(const q of [month,storm])assert.deepEqual(shortlist('precipitation',q),shortlist('precipitation',q,'',renamed));
  assert(shortlist('precipitation',storm).includes('gpm_imerg_final_v07b'));
  assert(!shortlist('precipitation',storm).includes('gpcc_monthly_v2025'));
  for(const id of ['jrc_glofas_rp100_depth','usgs_groundwater_discrete_levels','gfed4_1s_legacy'])assert(short.publisher(byId.get(id).provider).publicService);
});
test('French territories are exact components of the original feature and the earlier country name remains searchable',async()=>{
  const france=await areas.load({kind:'country',id:'FRA'});
  assert.match(france.name,/overseas/);
  for(const [name,lon,lat] of [['French Guiana',-53,4],['Reunion',55.5,-21.1]]){
    const {items}=await areas.search({kind:'country',text:name});assert.equal(items.length,1);
    const part=await areas.load(items[0]);
    assert(geo.includesStation(area(part.geometry),{lon,lat}));
    assert(!geo.includesStation(area(part.geometry),{lon:2.35,lat:48.85}));
    assert(geo.includesStation(area(france.geometry),{lon,lat}));
  }
  assert.equal((await areas.search({kind:'country',text:'Swaziland'})).items[0].id,'SWZ');
});
test('generic NAD83 imports use the documented operation only inside its verified mainland extent',()=>{
  const crs={type:'name',properties:{name:'EPSG:4269'}};
  for(const [x,y] of [[-77,39],[-79.5,43.8],[-150,64]]){
    const input={type:'Feature',crs,properties:{},geometry:geo.rectangle(x,y,x+.01,y+.01)};
    const prepared=areas.uploadedShape(input);
    assert.equal(prepared.operation,'EPSG:1188');assert.deepEqual(prepared.shape,input.geometry);
    assert.match(prepared.notes[0],/4 m/);assert.equal(input.crs,crs);
  }
  for(const [x,y] of [[-157.9,21.3],[-103,25],[3,49]])assert.throws(()=>areas.uploadedShape({...geo.rectangle(x,y,x+.01,y+.01),crs}),/outside the verified mainland/);
});
test('a crossing introduced by WBD generalization falls back to a separately validated full response',async()=>{
  const id='220300010200',calls=[];
  const fetchImpl=async url=>{
    calls.push(url);
    const screening=new URL(url).searchParams.has('maxAllowableOffset');
    const ring=screening?[[0,0],[2,0],[0,2],[2,2],[0,0]]:[[0,0],[2,0],[2,2],[0,2],[0,0]];
    return Response.json({type:'FeatureCollection',features:[{type:'Feature',properties:{huc12:id,states:'AS',name:'Test'},
      geometry:{type:'Polygon',coordinates:[ring]}}]});
  };
  const result=await areas.load({kind:'huc12',id},{fetchImpl});
  assert.equal(calls.length,2);assert.equal(result.source.requestedDetail,'screening');
  assert.equal(result.source.generalized,false);assert.equal(result.source.maxAllowableOffsetDegrees,0);
  assert.notEqual(result.source.request.rawSha256,result.source.screeningRequest.rawSha256);
  assert.match(result.source.processing,/validated the full USGS geometry/);
});
test('design rainfall decisions respect the published volume and the Montana pilot footprint',()=>{
  const id='noaa_atlas14_precip_frequency',pilot='noaa_atlas15_montana_v1_pilot';
  for(const [lat,lon] of [[47.61,-122.33],[45.52,-122.68],[43.65,-79.38],[32.52,-117.04],[25.04,-77.36],[1.45,173],[0,180]]){
    const r=run(id,point(lat,lon));assert.notEqual(r.status,'special');assert.match(r.temporal,/duration and annual exceedance/);
  }
  assert.equal(run(id,point(47.61,-122.33)).label,'Check published PFDS volume');
  assert.equal(run(id,point(46.41,-117.01)).status,'special'); // Lewiston, Idaho, Atlas 14 Volume 12
  assert.equal(run(pilot,point(45.78,-108.5)).status,'special');
  for(const [lat,lon] of [[44.62,-110.55],[49.69,-112.83],[46.41,-117.01],[46.64,-104.02]])assert.equal(run(pilot,point(lat,lon)).status,'excluded');
});
test('a positive Montana intersection does not hide distant or in-envelope parts outside the pilot',()=>{
  const pilot='noaa_atlas15_montana_v1_pilot';
  const a=geo.rectangle(-110,46,-109.9,46.1),b=geo.rectangle(-108,46,-107.9,46.1);
  const distant=geo.rectangle(-100,46,-99.9,46.1),idaho=geo.rectangle(-115.98,44.52,-115.90,44.66);
  const relation=(...parts)=>run(pilot,area({type:'MultiPolygon',coordinates:parts.map(p=>p.coordinates)})).spatialRelation;
  assert.equal(relation(a,b),'within');
  assert.equal(relation(distant,a),'partial');
  assert.equal(relation(a,idaho),'partial');
  assert.equal(relation(idaho,distant),'outside');
});
test('domestic and foreign country selections use positive-area station jurisdiction',async()=>{
  for(const id of ['USA','PRI','CAN','MEX']){
    const b=await areas.load({kind:'country',id}),q={...area(b.geometry),areaSource:b.source};
    const domestic=['USA','PRI'].includes(id);
    assert.equal(shortlist('drought',q).includes('usdm_weekly_drought'),domestic,id);
    assert.equal(run('usgs_streamflow',q).networkInScope,domestic,id);
    if(!domestic){assert(shortlist('flood',q).includes('grdc_discharge'),id);assert.deepEqual(shortlist('drought',q,'groundwater'),[]);}
  }
  for(const [lat,lon] of [[43.65,-79.38],[49.28,-123.12],[32.52,-117.04],[25.04,-77.36],[1.45,173]])assert.deepEqual(shortlist('drought',point(lat,lon),'groundwater'),[]);
  assert.deepEqual(shortlist('drought',point(13.46,144.78),'groundwater'),['usgs_groundwater_discrete_levels']);
});
test('daily and recent drought choices respect rainfall method, checked dates, and high-latitude retrievals',async()=>{
  for(const [lat,lon] of [[38.89,-77.03],[45.04,-116.13],[29.76,-95.37]])assert.equal(shortlist('drought',point(lat,lon),'daily-rain')[0],'prism_conus_daily_ppt');
  assert.match(shortlist('drought',point(-1.28,36.82),'daily-rain')[0],/^chirps_v3_/);
  const recent={...point(38.89,-77.03),start:'2026-11-20',end:'2026-11-24'};
  const ranked=shortlist('drought',recent);assert(ranked.includes('usdm_weekly_drought'));assert(ranked.some(id=>id.startsWith('smap_')));
  assert(!ranked.includes('daymet_v4r1_daily_prcp'));
  const id='usdm_weekly_drought',prior=structuredClone(rules[id]);
  prior.time.known_through='2026-11-17';
  assert.equal(screen.evaluate(byId.get(id),prior,recent,'2026-11-24').status,'unresolved');
  assert.equal(run(id,recent).status,'possible');
  assert.equal(run(id,{...recent,start:'2026-12-23',end:'2026-12-26'}).status,'unresolved');
  const recentRain=shortlist('drought',recent,'daily-rain');
  assert(recentRain.some(id=>['prism_conus_daily_ppt','gridmet_daily_precipitation'].includes(id)));assert(!recentRain.includes('daymet_v4r1_daily_prcp'));
  const mackenzie=await basins.load('mrb','4123');assert(shortlist('precipitation',area(mackenzie.geometry)).includes('era5_single_level_water_balance'));
});
test('a mapped watershed or small island retains terrestrial candidates and an open-ocean point retains its mask',async()=>{
  const id='smap_l3_enhanced_surface_moisture',b=await basins.load('l6','2060619050'),q={...area(b.geometry),areaSource:b.source};
  assert.equal(run(id,q).landCheck.unmappedBasin,true);assert(shortlist('drought',q,'soil-moisture').includes(id));
  for(const [lat,lon] of [[19.28,166.65],[28.21,-177.37]])assert.notEqual(run(id,point(lat,lon,0)).landCheck.land,false);
  assert.equal(run(id,point(0,180,0)).landCheck.land,false);
  for(const [lat,lon] of [[18.127,-65.44],[18.31,-65.30]]){assert.equal(run('stage_iv',point(lat,lon)).spatialRelation,'within');assert.equal(run('stage_iv',{...point(lat,lon),start:'2010-05-01',end:'2010-05-01'}).status,'excluded');}
});
test('all 311 provider lake centers are discoverable with a zero radius, including Lake Chad outside its mapped water',()=>{
  const choices=require('../data/access.json').profiles.c3s_lake_water_level.options[0].choices.filter(c=>c.value);
  for(const lake of choices){
    const match=access.projectLakes(point(lake.lat,lake.lon,0)).find(r=>r.choice.value===lake.value);
    assert(match,lake.value);
    if(lake.value==='northern_africa/tchad')assert.equal(match.basis,'provider lake center');
  }
});
test('NAD83 accepts eligible islands and coasts while protecting foreign land, the Aleutians and open ocean',()=>{
  const crs={type:'name',properties:{name:'EPSG:4269'}};
  for(const [lon,lat,ok] of [[-73.36,40.78,true],[-73.98,40.76,true],[-80.19,25.77,true],[-149.9,61.22,true],[-123.37,48.43,true],[-52.71,47.56,true],[-166.52,53.89,false],[-64.78,32.3,false],[-104,25,false],[-69,35,false]]){
    const p={...geo.rectangle(lon-.008,lat-.008,lon+.008,lat+.008),crs};
    if(ok)assert.equal(areas.uploadedShape(p).operation,'EPSG:1188');else assert.throws(()=>areas.uploadedShape(p),/EPSG:1188/);
  }
});
test('reopened projects bind provider, ID and detail to the verified footprint; an edited polygon cannot grant itself jurisdiction',async()=>{
  const projects=require('../src/project-state.js'),ids=['usdm_weekly_drought'],hazards=['drought'];
  const raw=require('node:zlib').gunzipSync(require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures/wbd/pimmit-huc12-screening.geojson.gz')));
  const from=await areas.load({kind:'huc12',id:'020700100103'},{fetchImpl:async()=>new Response(raw)});
  const saved={schema:'climate-inventory-project/1',hazard:'drought',selectedId:ids[0],query:{...area(from.geometry),areaName:from.name,areaSource:from.source}};
  const offline=async()=>{throw Error('Offline');};
  const reopened=await projects.openFile(JSON.stringify(saved),ids,hazards,true,{fetchImpl:offline});
  assert.equal(reopened.query.areaSource.footprintVerified,true);assert(areas.isWbd(reopened.query.geometry));
  assert.deepEqual(shortlist('drought',reopened.query),shortlist('drought',saved.query));
  const edited=geo.rectangle(-79.4,43.6,-79.3,43.7);
  const claimed={kind:'place',layer:28,id:'1245025',geometrySha256:await areas.sha256(JSON.stringify(edited)),url:'https://example.invalid/test'};
  const changed={...saved,query:{...saved.query,geometry:edited,areaSource:claimed}};
  let canonicalURL;
  const denied=await projects.openFile(JSON.stringify(changed),ids,hazards,true,{fetchImpl:async url=>{canonicalURL=new URL(url);return offline();}});
  assert.equal(canonicalURL.hostname,'tigerweb.geo.census.gov');assert(!denied.query.areaSource.footprintVerified);
  assert.equal(areas.censusJurisdiction(denied.query.geometry),undefined);assert.match(denied.query.areaSource.note,/could not be confirmed/);
});
