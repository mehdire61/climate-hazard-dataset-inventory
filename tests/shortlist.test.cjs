const test=require('node:test'), assert=require('node:assert/strict');
const S=require('../src/shortlist.js'),screen=require('../src/screening.js');
const {products}=require('../data/catalog.json'),{rules}=require('../data/screening.json');
const groups=require('../data/hazard_groups.json'),byId=new Map(products.map(p=>[p.product_id,p]));
const point=(lat,lon,start='2017-08-24',end='2017-09-03')=>({mode:'point',lat,lon,radiusKm:25,start,end});
function ids(hazard,query,evidence=new Map(),limit=3,measurementId='') {
  const all=screen.evaluateAll(products,rules,query,'2026-11-18'), group=groups.find(g=>g.id===hazard);
  const scoped=all.filter(r=>group.products.includes(r.productId));
  const regionalRain=hazard==='precipitation' && scoped.some(r=>r.productId==='stage_iv'&&r.status==='possible'&&r.spatialRelation==='within');
  return [...S.rank(scoped,{byId,rules,evidence,hazard,query,offshore:all.some(r=>r.landCheck?.land===false),regionalRain,limit,measurementId})];
}
test('drought measurements select physically compatible products with geographic and edition-specific limits',()=>{
  const maryland=point(39,-77,'2020-07-01','2020-07-31'), kenya={...maryland,lat:-1.3,lon:36.82};
  const shortlist=(measurement,query=maryland)=>ids('drought',query,new Map(),10,measurement);
  assert.deepEqual(shortlist('daily-flow'),['usgs_streamflow','grdc_discharge']);
  assert.deepEqual(shortlist('daily-flow',kenya),['grdc_discharge']);
  assert.deepEqual(new Set(shortlist('actual-et')),new Set(['gleam_v4_2a_actual_evaporation','openet_ensemble_monthly_v2','modis_mod16a2gf_actual_et']));
  assert(!shortlist('actual-et',kenya).includes('openet_ensemble_monthly_v2'));
  assert.deepEqual(shortlist('storage-anomaly'),['grace_jpl_mascon_cri_rl063_v04']);
  assert.deepEqual(shortlist('storage-anomaly',{...maryland,start:'1999-07-01',end:'1999-07-31'}),[]);
  for(const year of ['1990','2025'])assert.deepEqual(shortlist('spei',{...maryland,start:year+'-01-01',end:year+'-12-31'}),['spei_gd_v2']);
  assert.deepEqual(shortlist('spei',{...maryland,start:'2026-01-01',end:'2026-02-01'}),[]);
  assert(groups.find(g=>g.id==='drought').products.includes('spei_gd_v1'));
});
test('drought handoff facts retain units, temporal support, access and unresolved references',()=>{
  const facts=(id,product,...options)=>Object.fromEntries(S.measurementFacts('drought',id,product,...options));
  assert.match(facts('daily-flow','usgs_streamflow')['Discharge statistic'],/00060.*00003/);
  assert.match(facts('daily-flow','grdc_discharge')['Access and qualification'],/directory.*GRDC terms/);
  assert.match(facts('actual-et','gleam_v4_2a_actual_evaporation')['Variable and support'],/mm\/day/);
  assert.match(facts('actual-et','openet_ensemble_monthly_v2')['Variable and support'],/mm per calendar month/);
  assert.match(facts('actual-et','modis_mod16a2gf_actual_et')['Variable and support'],/5 or 6 days/);
  const storage=facts('storage-anomaly','grace_jpl_mascon_cri_rl063_v04');
  assert.match(storage['Storage reference'],/2004.*2009/);
  assert.match(storage['Spatial and time support'],/0\.5°.*3°.*leakage/);
  for(const w of ['5','30','90','180','360'])assert.equal(facts('spei','spei_gd_v2',{window:w})['SPEI accumulation window'],w+'-day accumulation');
  for(const w of ['',7])assert.match(facts('spei','spei_gd_v2',{window:w})['SPEI accumulation window'],/Choose/);
  assert.match(facts('spei','spei_gd_v2')['Edition and reference'],/fitting reference unspecified/);
  assert.deepEqual(facts('spei','spei_gd_v1'),{});
  assert.deepEqual(facts('spei','usgs_streamflow'),{});
  for(const hazard of ['drought','',null]) assert.deepEqual(S.measurementFacts(hazard,'','spei_gd_v2',{window:'90'}),[['SPEI accumulation window','90-day accumulation']]);
  assert.deepEqual(facts('','spei_gd_v2',{window:'7'}),{});
  assert.deepEqual(facts('','spei_gd_v1',{window:'90'}),{});
  assert.deepEqual(S.measurementFacts('snow','actual-et','gleam_v4_2a_actual_evaporation'),[]);
});
test('daily rain includes native MRMS totals and aggregatable NLDAS hourly amounts within their geography and era',()=>{
  const regional=['mrms_radaronly_qpe','mrms_multisensor_qpe','nldas2_hourly_forcing_precip'];
  for(const hazard of ['precipitation','drought']){
    const daily=S.measurement(hazard,'daily-rain');
    for(const id of regional)assert(daily[2].includes(id));
    assert.match(daily[3],/common ending hour.*overlap.*24 non-overlapping hourly amounts.*incomplete/);
    assert.match(daily[3],/Rainf covers the previous hour.*01:00 through the next 00:00 UTC.*following date/);
  }
  const dailyAt=(lat,lon,year)=>ids('precipitation',point(lat,lon,year+'-07-01',year+'-07-01'),new Map(),40,'daily-rain');
  const maryland=dailyAt(39,-77,2024),kenya=dailyAt(-1.3,36.82,2024),early=dailyAt(39,-77,1970);
  for(const id of regional){assert(maryland.includes(id),id);assert(!kenya.includes(id),id);assert(!early.includes(id),id);}
  const info=require('../src/access.js').describe('nldas2_hourly_forcing_precip');
  assert.match(info.temporalDelivery,/kg m⁻².*mm.*interval bounds.*time zone.*24 valid, non-overlapping hourly amounts.*incomplete/);
  assert.match(info.notes.join(' '),/omit the first 00:00.*00:00 file after the final day/);
});

test('historical subdaily precipitation includes ERA5 over the ocean and ERA5-Land within its land domain and dates',()=>{
  const atmospheric='era5_single_level_water_balance',land='era5_land_water_balance';
  const subdaily=(lat,lon,year)=>ids('precipitation',point(lat,lon,year+'-07-01',year+'-07-03'),new Map(),20,'subdaily-rain');
  const atlantic=subdaily(30,-45,1960),rockville=subdaily(39.084,-77.153,1960),early=subdaily(39.084,-77.153,1945);
  assert(atlantic.includes(atmospheric));assert(!atlantic.includes(land));
  for(const id of [atmospheric,land,'ghcnh_hourly','isd_global_hourly'])assert(rockville.includes(id),id);
  assert(early.includes(atmospheric));assert(!early.includes(land));
});
test('summer drought starts with regional classification, local gauges and moisture indicators',()=>{
  for (const [lat,lon] of [[33.45,-112.07],[25.76,-80.19],[38.90,-77.04]]) {
    const q=point(lat,lon,'2020-07-01','2020-07-03');
    const live=new Map(['usgs_streamflow','daymet_v4r1_daily_prcp','smap_l3_enhanced_surface_moisture','smap_l4_surface_rootzone_moisture'].map(id=>[S.key(id,'drought'),{level:2}]));
    for (const ev of [new Map(),new Map([[S.key('usgs_streamflow','drought'),{level:2}]]),live]) {
      const shortlist=ids('drought',q,ev);
      assert.ok(shortlist.includes('usdm_weekly_drought'),shortlist);
      assert.ok(shortlist.some(id=>/smap|cci_sm|spei/.test(id)),shortlist);
      assert.ok(!shortlist.some(id=>/snodas|snotel/.test(id)),shortlist);
      if(ev.size) assert.equal(shortlist[0],'usgs_streamflow');
    }
    const all=ids('drought',q,new Map(),40);
    assert.ok(all.indexOf('openet_ensemble_monthly_v2')<all.indexOf('nohrsc_snodas_daily_swe'));
  }
});
test('hourly station shortlists prefer GHCNh for equal fits and preserve historical ISD evidence',()=>{
  const current='ghcnh_hourly',archive='isd_global_hourly';
  for(const [lat,lon] of [[51.507,-.128],[-1.286,36.818],[35.68,139.65]]){
    const q=point(lat,lon,'2020-07-01','2020-07-31');
    assert(ids('wind',q).includes(current));
    for(const hazard of ['wind','temperature','precipitation']){
      const all=ids(hazard,q,new Map(),71);
      assert(all.includes(current)&&all.includes(archive)&&all.indexOf(current)<all.indexOf(archive),hazard);
    }
    assert(ids('wind',q,new Map([[S.key(current,'wind'),{level:-1}]])).includes(archive));
  }
});
test('the external GHCNh lookup keeps its station screening status and shortlist position',()=>{
  const query=point(39.084,-77.153,'2020-07-01','2020-07-03');
  const results=screen.evaluateAll(products,rules,query,'2026-12-04');
  const hourly=results.find(r=>r.productId==='ghcnh_hourly');
  assert.equal(hourly.status,'unresolved');
  assert.equal(hourly.label,'Look up station at NOAA');
  assert(S.isObservationLookup(hourly,rules.ghcnh_hourly));
  assert.equal(results.find(r=>r.productId==='ghcn_daily').label,'Find a station');
  for(const hazard of ['temperature','precipitation','wind']){
    const ids=groups.find(g=>g.id===hazard).products;
    const selected=results.filter(r=>ids.includes(r.productId));
    const previous=selected.map(r=>r===hourly?{...r,label:'Find a station'}:r);
    const options={byId,rules,hazard,query,evidence:new Map(),limit:selected.length};
    assert.deepEqual([...S.rank(selected,options)],[...S.rank(previous,options)]);
  }
});
test('station snowfall uses new snow, distinguishes multi-day reports and requires land stations',()=>{
  const q=point(42.94,-78.73,'2022-11-17','2022-11-20'), id='ghcn_daily';
  assert.deepEqual(ids('snow',q,new Map(),3,'daily-snowfall'),[id]);
  assert.deepEqual(ids('snow',{...q,lat:30,lon:-45},new Map(),3,'daily-snowfall'),[]);
  for(const choice of ['snow-cover','measured-swe','modelled-swe'])assert(!ids('snow',q,new Map(),10,choice).includes(id));
  const receipt={station:{id:'A'},window:q,series:[{key:'PRCP',points:[{time:q.start,value:42,flags:{}}]}]};
  assert.equal(S.previewEvidence(id,'snow',receipt),null);
  receipt.series.push({key:'SNOW',points:[{time:q.start,value:null,flags:{},multiDay:{element:'MDSF',value:15,days:2}}]});
  assert.equal(S.previewEvidence(id,'snow',receipt).label,'Multi-day snowfall reported');
  receipt.series[1].points=[{time:q.start,value:0,flags:{}}];
  assert.deepEqual(S.previewEvidence(id,'snow',receipt).observationDays,[q.start]);
  const station={variables:[{key:'PRCP',start:q.start,end:q.end,providerRecordCoveragePercent:99},{key:'MDSF',start:q.start,end:q.end,providerRecordCoveragePercent:90}]};
  assert.equal(S.ghcnHint(station,'snow',q),null);
  station.variables.push({key:'SNOW',start:q.start,end:q.end,providerRecordCoveragePercent:50});
  assert.equal(S.ghcnHint(station,'snow',q).key,'SNOW');
});
test('a monitored lake center can fall in a point radius or polygon and outside a polygon hole',()=>{
  const lake='c3s_lake_water_level',q=point(37.09,88.42,'2020-07-01','2020-07-03');
  const listed=query=>ids('drought',query,new Map(),40).includes(lake);
  assert.ok(listed(q));
  const geometry=require('../src/geometry.js'),outer=geometry.rectangle(88.41,37.08,88.43,37.10);
  const area={...q,mode:'area',geometry:outer,bufferKm:0};
  assert.ok(listed(area));
  const hole=geometry.rectangle(88.415,37.085,88.425,37.095);
  assert.ok(!listed({...area,geometry:{type:'Polygon',coordinates:[outer.coordinates[0],hole.coordinates[0]]}}));
  assert.ok(!listed({...q,lon:88.48,radiusKm:1}));
});
test('the Nile drought shortlist retains a qualified soil-moisture record and its partial mask warning',async()=>{
  const basin=require('../src/global-basins.js'),area=await basin.load('mrb','1229');
  const query={mode:'area',geometry:area.geometry,bufferKm:0,start:'2020-07-01',end:'2020-07-31'};
  const soil='esa_cci_sm_combined_v09_2',atmosphere='era5_single_level_water_balance';
  const evaluate=(id,q)=>screen.evaluate(byId.get(id),rules[id],q,'2026-11-24');
  const record=evaluate(soil,query);
  assert.equal(record.label,'Part of area fits');assert.equal(record.spatialRelation,'partial');
  assert.match(record.maskQualification,/2.55%/);assert.equal(record.partialFromLimitedLakes,true);
  assert(ids('drought',query).includes(soil));
  const pair=[{...record,productId:soil},{...evaluate(atmosphere,query),productId:atmosphere}];
  const rank=(hazard,evidence=new Map(),records=pair)=>[...S.rank(records,{byId,rules,query,hazard,evidence,limit:2})];
  const withoutException=pair.map(r=>({...r,partialFromLimitedLakes:false}));
  assert.equal(rank('drought')[0],soil);assert.equal(rank('drought',new Map(),withoutException)[0],atmosphere);
  assert.deepEqual(rank('flood'),rank('flood',new Map(),withoutException));
  assert.equal(rank('drought',new Map([[S.key(atmosphere,'drought'),{level:2}]]))[0],soil);
  for(const [start,end] of [['2015-03-01','2015-04-30'],['2022-08-10','2022-08-20'],['1970-07-01','1970-07-31']]){
    const smap=evaluate('smap_l4_surface_rootzone_moisture',{...query,start,end});
    assert(!smap.partialFromLimitedLakes,start);assert.match(smap.maskQualification,/2.55%/);
  }
});
test('land flood archives stay off open-ocean shortlists even with a global file listing',()=>{
  const land=['dfo_event_archive','fathom_gfm3','gfd_modis_v1'],q=point(35,-50,'2010-07-01','2010-07-03');
  const ev=new Map([[S.key('gfd_modis_v1','flood'),S.fileEvidence({spatialMode:'global'},{files:[{}]},q)]]);
  const sea=ids('flood',q,ev,50);
  assert.ok(sea.includes('era5_single_level_water_balance'),sea);
  for(const id of land) assert.ok(!sea.includes(id),id);
  const inland=ids('flood',{...q,lat:29.76,lon:-95.37},new Map(),50);
  for(const id of land) assert.ok(inland.includes(id),id);
});
test('SNOTEL is a station search in its network and stays off distant snow shortlists',()=>{
  const id='nrcs_snotel_daily_swe';
  const idaho=point(45.04315,-116.13253,'2024-04-01','2024-04-03');
  const alaska=point(64.9,-147.5), maryland=point(39.08,-77.15);
  for(const q of [idaho,alaska]){
    const r=screen.evaluate(byId.get(id),rules[id],q);
    assert.equal(r.label,'Find a station');
    assert.equal(r.networkInScope,true);
    assert.ok(ids('snow',q).includes(id));
  }
  const remote=screen.evaluate(byId.get(id),rules[id],maryland);
  assert.equal(remote.networkInScope,false);
  assert.notEqual(remote.status,'excluded');
  assert.ok(!ids('snow',maryland).includes(id));
});
test('local snow storage, monitored lakes, dated fire routes and offshore settings inform the top three',()=>{
  const idaho=point(45.04315,-116.13253,'2024-04-01','2024-04-03'),snow=ids('snow',idaho);
  assert.ok(snow.includes('nohrsc_snodas_daily_swe') && snow.includes('nrcs_snotel_daily_swe'),snow);
  assert.ok(!ids('drought',idaho).includes('c3s_lake_water_level'));
  assert.ok(!ids('fire',point(51.5,-0.12,'2024-07-01','2024-07-03')).includes('gfed4_1s_legacy'));
  const sea=point(30,-45);
  for(const id of [...ids('flood',sea),...ids('drought',sea)])assert.ok(!['c3s_lake_water_level','gesla3','gesla41','cems_rapid_mapping','cems_gfm','nasa_coolr'].includes(id),id);
});
test('regional jurisdiction, event match and radar reach take precedence over agency recognition',()=>{
  assert.deepEqual(ids('flood',point(29.76,-95.37)).slice(0,2),['usgs_hwm_harvey_2017','usgs_streamflow']);
  assert.equal(ids('precipitation',point(29.76,-95.37))[0],'stage_iv');
  const kenya=ids('flood',point(-.10,34.75,'2020-04-05','2020-04-15'));
  assert.ok(kenya.includes('grdc_discharge') && !kenya.includes('usgs_streamflow') && !kenya.includes('noaa_coops_water_level'));
  assert.ok(!ids('precipitation',point(32.37,-64.67,'2024-08-16','2024-08-19')).some(id=>id.startsWith('mrms_')));
});
test('verified rain can lead, complete empty lists remove suggestions, and an unavailable check remains eligible',()=>{
  const q=point(29.76,-95.37),ev=new Map(),k=S.key('ghcn_daily','precipitation');
  ev.set(k,{level:3});assert.equal(ids('precipitation',q,ev)[0],'ghcn_daily');
  ev.set(k,{level:-1});assert.ok(!ids('precipitation',q,ev).includes('ghcn_daily'));
  ev.set(k,{level:0});assert.ok(ids('precipitation',q,ev).includes('ghcn_daily'));
  ev.clear();ev.set(S.key('ghcn_daily','temperature'),{level:3});assert.equal(ids('precipitation',q,ev)[0],'stage_iv');
});
test('a comparable public-service provider wins the final tie independently of input and alphabetical order',()=>{
  const testIds=['gsim_indices','grdc_discharge'],two=new Map(testIds.map((id,i)=>[id,{product_name:i?'Z':'A',provider:i?'GRDC and contributing national hydrological services':'Research team'}]));
  const sample=testIds.map(productId=>({productId,status:'unresolved',label:'Find a station',spatialRelation:'within'}));
  for(const scoped of [sample,[...sample].reverse()])assert.equal([...S.rank(scoped,{byId:two,rules,evidence:new Map(),hazard:'flood',offshore:false,regionalRain:false,limit:1})][0],'grdc_discharge');
});
test('station evidence distinguishes variables, buffers, incomplete listings and unlocated records',()=>{
  const q=point(38.9,-77.04),station={relation:'nearby',variables:[{key:'TMAX',start:'2000-01-01',end:'2020-12-31'}]};
  const response={stations:[station],complete:true};
  assert.equal(S.stationEvidence('ghcn_daily','precipitation',response,q).level,-1);
  assert.equal(S.stationEvidence('ghcn_daily','temperature',response,{...q,mode:'area'}).label,'Stations listed · In project buffer');
  assert.equal(S.stationEvidence('ghcn_daily','precipitation',{stations:[],complete:false},q).level,0);
  assert.equal(S.stationEvidence('ghcn_daily','temperature',{stations:[{variables:[]}],complete:true},q).level,0);
});
test('empty NOAA responses and location-only recovery leave GHCN eligible without claiming support',()=>{
  const q=point(39.157,-77.065),scan=fields=>S.stationEvidence('ghcn_daily','precipitation',{complete:true,stations:[],...fields},q);
  for(const fields of [{},{searchedRecordsTotal:0},{searchedRecords:0,paginationComplete:true}]){
    const e=scan(fields);
    assert.equal(e.level,0);assert.equal(e.coverage.complete,false);assert.equal(e.coverage.emptyDirectory,true);
    assert.match(e.detail,/NOAA.*coverage remains unresolved/i);
    assert.ok(ids('precipitation',q,new Map([[S.key('ghcn_daily','precipitation'),e]])).includes('ghcn_daily'));
  }
  for(const stations of [[],[{variables:[],start:null,end:null}]]){
    const e=scan({directorySource:'ghcn-station-file',stations,complete:false,searchedRecordsTotal:133041,paginationComplete:true});
    assert.equal(e.level,0);assert.equal(e.coverage.locationsOnly,true);assert.equal(e.coverage.matching,0);
    assert.equal(e.coverage.unresolved,stations.length);assert.match(e.detail,/locations only/i);
  }
  assert.equal(scan({complete:false,error:{}}).coverage.emptyDirectory,undefined);
  assert.equal(scan({searchedRecordsTotal:2,searchedRecords:0}).level,-1);
  assert.equal(scan({otherStations:[{variables:[{key:'PRCP',start:'1900-01-01',end:'1901-01-01'}]}]}).level,-1);
  assert.equal(S.stationEvidence('usgs_streamflow','flood',{complete:true,stations:[],searchedRecordsTotal:0},q).level,-1);
});
test('station counts distinguish empty geography, open questions, conflicts and reviewed date mismatches',()=>{
  const q=point(40,-77),id='usgs_streamflow',outside={start:'1990-01-01',end:'1990-12-31'};
  const scan=(stations,extra={})=>S.stationEvidence(id,'drought',{stations,complete:true,...extra},q);
  assert.equal(scan([]).level,-1);
  assert.match(scan([]).coverage.summary,/0 stations within your search radius .*No listed stations/);
  assert.equal(scan([outside]).coverage.summary,'1 station within your search radius · 0 matching daily discharge records for your dates.');
  for(const n of [2,7,76]){
    const result=scan(Array.from({length:n},(_,i)=>({...outside,id:'S'+i})));
    assert.equal(result.coverage.withinRadius,n);assert.equal(result.coverage.outsidePeriod,n);
    assert.equal(result.coverage.summary,n+' stations within your search radius · 0 matching daily discharge records for your dates.');
  }
  for(const e of [scan([{}]),scan([{...outside,locationConflict:{}}]),scan([{start:'2001-01-01'}]),scan([outside],{complete:false}),scan([outside],{cancelled:true}),scan([outside],{error:{}}),scan([outside],{savedExample:true})]){
    assert.equal(e.level,0);assert.doesNotMatch(e.coverage.summary,/0 matching/);
  }
});
test('weather coverage follows the requested element and does not count unrelated overlap as rain',()=>{
  const q=point(45,-113),result={stations:[{variables:[
    {key:'PRCP',start:'2001-01-01',end:'2016-12-31'},{key:'TMAX',start:q.end,end:'2020-04-01'}
  ]}],complete:true};
  const evidence=h=>S.stationEvidence('ghcn_daily',h,result,q);
  assert.equal(evidence('temperature').level,2);
  assert.equal(evidence('precipitation').coverage.outsidePeriod,1);
  assert.match(evidence('precipitation').coverage.summary,/0 matching precipitation records/);
  assert.equal(evidence('snow').coverage.unlisted,1);
  result.stations[0].variables.push({key:'MDPR',start:q.start,end:null});
  assert.equal(evidence('precipitation').coverage.unresolved,1);
  assert.equal(evidence('precipitation').level,0);
  result.stations[0].variables[2].end=q.start;
  assert.equal(evidence('precipitation').coverage.matching,1);
});
test('NOAA water-level screening distinguishes mismatches from unchecked products and required datums',()=>{
  const q=point(41,-73),id='noaa_coops_water_level';
  const scan=(...states)=>S.stationEvidence(id,'flood',{complete:true,stations:states.map(state=>({coopsAvailability:{state}}))},q);
  const miss=scan('outside_period','product_not_listed');
  assert.equal(miss.level,-1);assert.match(miss.coverage.summary,/2 stations .*0 matching water level/);
  for(const state of ['unchecked','unresolved','datum_required']){
    const pending=scan('outside_period',state);
    assert.equal(pending.level,0);assert.doesNotMatch(pending.coverage.summary,/0 matching/);
  }
  const mixed=scan('match','partial','unchecked','outside_period').coverage;
  assert.deepEqual([mixed.total,mixed.matching,mixed.unresolved,mixed.outsidePeriod],[4,2,1,1]);
});
test('operating dates and GRDC catalogue years are not daily observation counts',()=>{
  const q=point(40,-77);
  const summarise=(id,...states)=>S.stationSummary(id,'',{complete:true,stations:states.map(dateState=>({dateState}))},q);
  assert.match(summarise('grdc_discharge','Outside project years').summary,/0 matching discharge records for your years/);
  const m=summarise('grdc_discharge','Outside project years','Check dates','Year ranges overlap');
  assert.deepEqual([m.matching,m.unresolved,m.outsidePeriod],[1,1,1]);
  assert.match(summarise('nrcs_snotel_daily_swe','outside_period').summary,/0 station operating periods/);
});
test('file lists, valid zeroes, QC failures and multi-day amounts carry different evidence',()=>{
  const q=point(38.9,-77.04),data={station:{id:'A'},window:q,series:[{key:'PRCP',points:[{time:q.start,value:0,flags:{}}]}]};
  assert.equal(S.previewEvidence('ghcn_daily','precipitation',data).level,3);
  assert.deepEqual(S.previewEvidence('ghcn_daily','precipitation',data).observationDays,[q.start]);
  assert.equal(S.previewEvidence('ghcn_daily','temperature',data),null);
  data.series[0].points[0].flags.qualityFlag='X';assert.equal(S.previewEvidence('ghcn_daily','precipitation',data),null);
  for(const [flag,label] of [['P','presumed zero'],['T','trace'],['H','H-flagged']]){
    data.series[0].points=[{time:q.start,value:0,flags:{measurementFlag:flag}}];
    const evidence=S.previewEvidence('ghcn_daily','precipitation',data);
    assert.equal(evidence.level,2);assert.match(evidence.detail,new RegExp(label));assert.equal(evidence.observationDays,undefined);
    assert.match(evidence.label,/^No quantified daily amount/);
    data.series[0].points.push({time:q.end,value:0,flags:{}});
    assert.deepEqual(S.previewEvidence('ghcn_daily','precipitation',data).observationDays,[q.end]);
    assert.equal(S.previewEvidence('ghcn_daily','precipitation',data).label,'Quantified values · 1 day');
  }
  data.series[0].points=[{time:q.start,value:null,multiDay:{value:7.4,days:7}}];assert.equal(S.previewEvidence('ghcn_daily','precipitation',data).level,2);
  assert.equal(S.fileEvidence({spatialMode:'global'},{files:[{}]},q).label,'Files listed · global files');
  assert.equal(S.fileEvidence({},{files:[],complete:false},q).level,0);
  assert.equal(S.fileEvidence({},{files:[],complete:true},q).level,-1);
});

test('GHCN candidate hints use relevant element coverage and the overlap with the requested dates',()=>{
  const q=point(38.9,-77.04,'2020-07-01','2020-07-31');
  const station={variables:[{key:'PRCP',start:'2019-01-01',end:'2020-07-02',providerRecordCoveragePercent:100},
    {key:'TMIN',start:'2019-01-01',end:'2021-01-01',providerRecordCoveragePercent:98}]};
  assert.ok(S.ghcnHint(station,'precipitation',q).score<7);
  assert.equal(S.ghcnHint(station,'temperature',q).score,98);
  assert.equal(S.ghcnHint({variables:[{key:'PRCP',start:q.start,providerRecordCoveragePercent:null}]},'precipitation',q),null);
});
test('tide-gauge evidence retains the returned station, sampling product, datum and days',()=>{
  const saved=require('../data/examples.json').examples.find(e=>e.id==='battery-sandy').result;
  const evidence=S.previewEvidence('noaa_coops_water_level','',saved);
  assert.deepEqual(evidence.waterLevelScope,{product:'water_level',datum:'MSL'});
  assert.match(evidence.label,/2 days.*8518750.*Six-minute.*datum MSL/);
  assert.match(evidence.detail,/2012-10-29 to 2012-10-30/);
  const hourly={...saved,window:{...saved.window,product:'hourly_height'},provenance:{datumCode:'MLLW'},
    series:[{key:'hourly_height',points:[{time:'2012-10-29T00:00:00Z',value:0}]}]};
  const next=S.previewEvidence('noaa_coops_water_level','',hourly);
  assert.deepEqual(next.waterLevelScope,{product:'hourly_height',datum:'MLLW'});
  assert.match(next.detail,/Verified hourly heights.*datum MLLW/);
});
test('initial Missoula fire shortlist uses combined Terra and Aqua dates before a file search',()=>{
  const modis='modis_active_fire_standard';
  for(const [start,end,expected] of [
    ['2000-08-06','2000-08-17',false],['2001-06-16','2001-07-02',false],['2022-10-12','2022-10-20',true]
  ])assert.equal(ids('fire',point(46.87,-113.99,start,end)).includes(modis),expected,start);
});
