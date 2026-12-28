const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const access=require('../src/access.js');
const catalog=require('../data/catalog.json').products;
const point={mode:'point',lat:38.9,lon:-77.04,radiusKm:100,start:'2020-07-01',end:'2020-07-03'};
const area={mode:'area',areaName:'County test',areaSource:{kind:'test',vintage:'2020'},bufferKm:50,
 geometry:{type:'Polygon',coordinates:[[[-78,38],[-76,38],[-76,40],[-78,40],[-78,38]],[[-77.5,38.5],[-77.5,39],[-77,39],[-77,38.5],[-77.5,38.5]]]},start:point.start,end:point.end};

test('daily MRMS defaults reach the actual request and explicit passes are respected',()=>{
  const query={...point,start:'2021-07-01',end:'2021-07-03'};
  for(const hazard of ['precipitation','drought'])for(const id of ['mrms_multisensor_qpe','mrms_radaronly_qpe']){
    const field=access.describe(id,query,hazard,'daily-rain').options[0].value;
    assert.match(field,/_24H_/);
    const prefix=options=>new URL(access.prepare(id,query,options,hazard,'daily-rain').manifest.requests[0].url).searchParams.get('prefix');
    assert.equal(prefix({}),field+'20210701/');
    if(id==='mrms_multisensor_qpe'){
      const mrmsField='CONUS/MultiSensor_QPE_24H_Pass2_00.00/';
      assert.equal(prefix({mrmsField}),mrmsField+'20210701/');
    }
  }
});
test('missing access choices keep provider acronyms readable',()=>{
  assert.deepEqual(access.prepare('spei_gd_v2',point).errors,['Choose a value for “SPEI accumulation window”.']);
  assert.match(access.prepare('mrms_radaronly_qpe',point,{mrmsField:'bad'}).errors[0],/MRMS domain/);
});
test('HadEX3 scopes every published file to its index family and rejects cross-hazard requests',()=>{
  const query={...point,start:'2000-01-01',end:'2000-01-03'};
  const choices=hazard=>access.describe('hadex3',query,hazard).options[0].choices.map(c=>c.value).filter(Boolean);
  const rain=choices('precipitation'),temp=choices('temperature');
  assert.equal(new Set([...rain,...temp]).size,rain.length+temp.length);
  assert.deepEqual([...rain,...temp].sort(),choices().sort());
  for(const [hazard,good,bad] of [['temperature',temp.find(v=>v.includes('TX90p')),rain[0]],['precipitation',rain.find(v=>v.includes('Rx1day')),temp[0]]]){
    assert.deepEqual(access.prepare('hadex3',query,{indexFile:good},hazard).files.map(f=>f.url),[good]);
    assert(access.prepare('hadex3',query,{indexFile:bad},hazard).errors.length);
  }
});
test('a date-only partial overlap qualifies the access manifest and preserves the requested period',()=>{
 for(const [id,start,end] of [['gpm_imerg_final_v07b','2025-09-29','2025-10-02'],['nohrsc_snodas_daily_swe','2005-07-30','2005-08-01'],['gleam_v4_2a_actual_evaporation','2023-12-31','2024-01-02']]){
  const query={...point,start,end}, plan=access.prepare(id,query);
  assert.ok(plan.notes.some(note=>/partial nominal overlap/.test(note)),id);
  assert.equal(plan.manifest.query.start,start);assert.equal(plan.manifest.query.end,end);
 }
});
test('Every original record has an explicit reviewed access route',()=>{
 const published=require('./fixtures/inventory-v02.json').productIds;
 assert.ok(published.every(id=>catalog.some(product=>product.product_id===id)));
 for(const product of catalog){const p=access.describe(product.product_id);assert.ok(['station','files','request','external'].includes(p.kind));
  for(const key of ['summary','auth','spatialDelivery','temporalDelivery','providerUrl','docsUrl'])assert.ok(p[key],product.product_id+' '+key);
  assert.ok(p.verification.label);assert.ok(p.verification.checkedAt);}
});
test('SNODAS selects dated masked archives, preserves documented SWE gaps and distinguishes dry and missing cells',()=>{
 const id='nohrsc_snodas_daily_swe',receipt=require('../docs/evidence/snodas/receipt.json');
 const plan=(start,end=start,location=point)=>access.prepare(id,{...location,start,end});
 assert.equal(plan('2024-04-01').manifest.requests[0].url,receipt.url);
 assert.deepEqual(receipt.cells.map(c=>c.sweMm),[609,0,null]);
 assert.equal(receipt.validTime,'2024-04-01T06:00:00Z');
 const leap=plan('2024-02-28','2024-03-01');
 assert.deepEqual(leap.manifest.requests.map(r=>r.url.split('/').slice(-2).join('/')),
   ['02_Feb/SNODAS_20240228.tar','02_Feb/SNODAS_20240229.tar','03_Mar/SNODAS_20240301.tar']);
 const gap=plan('2005-07-30','2005-08-03');
 assert.deepEqual(gap.manifest.requests.map(r=>r.date),['2005-07-30','2005-08-03']);
 assert.deepEqual(gap.manifest.uncoveredIntervals.map(r=>r.start),['2005-07-31','2005-08-01','2005-08-02']);
 assert.match(gap.manifest.uncoveredIntervals[0].reason,/erroneous zeros/);
 for(const day of ['2003-09-29','2003-10-30','2005-07-31','2012-12-20'])assert.ok(plan(day).errors.length,day);
 assert.deepEqual(plan('2003-09-30').errors,[]);
 assert.ok(plan('2024-04-01','2024-04-01',{...point,lat:61,lon:-150}).errors.length);
});
test('Three existing station routes are retained and have no new automatic discovery mode',()=>{
 for(const id of ['ghcn_daily','noaa_coops_water_level','usgs_streamflow'])assert.equal(access.describe(id).kind,'station');
});
test('GFED5.1 separates the ecosystem burned-area files from the two emissions archives',()=>{
 const id='gfed_5_1',audit=require('../docs/evidence/access/science/gfed5-archive-review.json');
 const prepare=year=>access.prepare(id,{...point,start:year+'-01-01',end:year+'-01-31'});
 const pre=prepare('2001'),all=prepare('2002');
 assert.deepEqual(pre.files.map(f=>f.name),['GFED5.1_monthly.zip','GFED5.1_daily.zip']);
 assert.equal(pre.manifest.transferSummary.knownBytes,20186187027);
 assert.equal(all.manifest.transferSummary.knownBytes,20490528814);
 assert.equal(all.manifest.transferSummary.unknownCount,0);
 assert.equal(all.manifest.transferSummary.requiresConfirmation,true);
 assert.equal(prepare('2023').files.length,0);
 const [monthly,daily,eco]=all.files;
 assert.match(monthly.temporalSupportNote,/No burned-area field/);
 assert.match(daily.temporalSupportNote,/cannot establish daily burned area/);
 assert.match(eco.temporalSupportNote,/burned_area in m² per month/);
 const guide=require('../src/access-guide.js');
 assert.match(guide.text(guide.forPlan(access.describe(id),pre),'2001'),/ecosystem\.zip for monthly burned area.*2002.*2022/);
 for(const f of all.files){
   const r=audit.archives[f.name];
   assert.equal(f.sizeBytes,r.archiveBytes);
   assert.equal(f.checksum,r.providerChecksum);
   assert.equal(f.url,r.directory.url);
   assert.equal(r.directory.status,206);
 }
 for(const year of [1997,2001,2022]){
   const sample=audit.samples['GFED5.1_monthly_'+year+'.nc'];
   assert.equal(sample.fields.C,'g C per month');
   assert.equal(Object.hasOwn(sample.fields,'burned_area'),false);
   assert.equal(sample.gridDegrees,year<2001?1:0.25);
 }
 for(const year of [2002,2022])assert.equal(audit.samples['GFED5.1_ecosystem_'+year+'.nc'].fields.burned_area,'m2 per month');
 assert.equal(audit.samples['GFED5.1_daily_1997-01.nc'].fields.C,'g C per day');
});
test('GFD preserves all dated downloads and stores verification receipts for provider data',()=>{
  const id='gfd_modis_v1';
  const files=require('../data/access.json').profiles[id].files;
  const listing=require('../docs/evidence/access/science/gfd-all-files.json');
  const events=require('../docs/evidence/access/science/gfd-events.json');
  const zip=require('../docs/evidence/access/science/public-payload-inspection.json')['DFO_1587_From_20000217_to_20000311.zip'];
  for(const receipt of [events,listing]){
    assert.equal(Object.hasOwn(receipt,'rawText'),false);
    assert.equal(receipt.credit.sourceDataLicense,'https://creativecommons.org/licenses/by-nc/4.0/');
    assert.match(receipt.sha256,/^[a-f0-9]{64}$/);
  }
  assert.equal(Object.hasOwn(zip,'properties'),false);
  assert.equal(zip.propertiesReceipt.bytes,581);
  assert.equal(zip.propertiesReceipt.fieldCount,23);
  assert.equal(events.dataRows,913);
  assert.equal(events.uniqueEventIds,913);
  assert.equal(listing.eventZipCount,913);
  assert.equal(files.length,listing.eventZipCount);
  const manifest=files.map(f=>[f.name,f.generation,f.sizeBytes,f.md5Base64].join('\t')).sort().join('\n')+'\n';
  assert.equal(createHash('sha256').update(manifest).digest('hex'),listing.downloadIndexSha256);
  for(const file of files){
    const encoded='DFO_'+file.eventId+'_From_'+file.start.replaceAll('-','')+'_to_'+file.end.replaceAll('-','')+'.zip';
    assert.equal(file.name,encoded);
    assert.equal(file.id,file.url);
    assert.equal(file.url,'https://storage.googleapis.com/gfd_v1_4/'+file.name+'?generation='+file.generation);
  }
  const sample=files.find(f=>f.eventId==='1587');
  const plan=access.prepare(id,{...point,start:sample.start,end:sample.start});
  assert.deepEqual(plan.errors,[]);
  assert.ok(plan.files.some(f=>f.url===sample.url));
  assert.ok(plan.files.every(f=>f.start<=sample.start && f.end>=sample.start));
});
test('JRC selects raw RP100 footprint tiles independently of dates and station buffers',()=>{
 const id='jrc_glofas_rp100_depth',receipt=require('../docs/evidence/jrc-flood/receipt.json');
 const p=access.prepare(id,point),polygon=access.prepare(id,{...area,start:'1980-01-01',end:'1980-01-31',bufferKm:500});
 assert.deepEqual(p.errors,[]);assert.deepEqual(polygon.errors,[]);
 assert.deepEqual(p.files.map(f=>f.url),[receipt.layers.depth.url]);
 assert.deepEqual(polygon.files.map(f=>f.url),p.files.map(f=>f.url));
 assert.equal(p.manifest.screening.status,'special');assert.equal(p.manifest.screening.label,'100-year scenario');
 assert.equal(p.files[0].sizeBytes,receipt.layers.depth.bytes);
 assert.equal(p.manifest.accessProfile.files.length,271);assert.equal(receipt.returnPeriodYears,100);
 assert.ok(p.manifest.accessProfile.files.every(f=>/_RP100_depth\.tif$/.test(f.name)));
 assert.ok(Math.abs(receipt.cells[0].depth-9.747)<0.001);
 assert.equal(receipt.cells[1].depth,receipt.layers.depth.nodata);
 const offshore=access.prepare(id,{...point,lat:0,lon:-150,radiusKm:1000});
 assert.deepEqual(offshore.files,[]);assert.ok(offshore.notes.some(n=>n.includes('No tile')));
});
test('GLEAM screens the frozen archive and separates grid-cell values, time units and reuse terms',()=>{
 const id='gleam_v4_2a_actual_evaporation';
 const {errors,files,manifest}=access.prepare(id,area);
 assert.deepEqual(errors,[]);assert.deepEqual(files,[]);assert.deepEqual(manifest.query.geometry,area.geometry);
 assert.equal(manifest.accessCapability,'external');
 assert.ok(access.prepare(id,{...point,start:'2024-01-01',end:'2024-01-02'}).errors.length);
 const record=catalog.find(p=>p.product_id===id),receipt=require('../docs/evidence/gleam/receipt.json');
 assert.equal(record.commercial_use_status,'UNKNOWN');assert.equal(record.redistribution_status,'UNKNOWN');
 assert.equal(record.license_id,'PROVIDER_LICENSE_TEXT_CONFLICT');
 assert.equal(manifest.referencedSources.GLEAM42_DEPOSIT_RIGHTS.url,receipt.rights.depositMetadata);
 assert.equal(record.license_url,receipt.rights.providerPolicy);
 assert.equal(receipt.dailyHeader.units,'mm.day-1');assert.equal(receipt.annual.units,'mm.year-1');
 assert.equal(receipt.dailyHeader.numericDailyValuesInspected,false);
 assert.ok(manifest.verification.label.includes(receipt.annual.cells[0].value.toFixed(3)));
 assert.equal(receipt.annual.cells[1].value,null);
});
test('SNOTEL keeps spatial hits before opening and after closure without offering out-of-period requests',()=>{
 const id='nrcs_snotel_daily_swe';
 const arrow={...point,lat:39.9155,lon:-105.76083,radiusKm:1,start:'2026-12-07',end:'2026-12-13'};
 const brundage={...point,lat:45.04315,lon:-116.13253,radiusKm:1,start:'1983-04-01',end:'1983-04-02'};
 for(const [q,stationTriplet,bound] of [[arrow,'305:CO:SNTL','2013-10-01'],[brundage,'370:ID:SNTL','1985-10-01']]){
   const {stationDirectory,options}=access.describe(id,q);
   assert.deepEqual(stationDirectory.map(s=>[s.id,s.distanceKm,s.dateState]),[[stationTriplet,0,'outside_period']]);
   assert.ok(stationDirectory[0].label.includes(bound));
   assert.deepEqual(options[0].choices.map(c=>c.value),['']);
   assert.match(options[0].choices[0].label,/operating dates/);
   assert.equal(access.hasSnotelStation(q),false);
   assert.ok(access.prepare(id,q,{stationTriplet}).errors.length);
   const onDate={...q,start:bound,end:bound},eligible=access.describe(id,onDate);
   assert.equal(eligible.stationDirectory[0].dateState,'match');
   assert.deepEqual(eligible.options[0].choices.map(c=>c.value),['',stationTriplet]);
   assert.equal(access.hasSnotelStation(onDate),true);
   assert.deepEqual(access.prepare(id,onDate,{stationTriplet}).errors,[]);
 }
 const mixed=access.describe(id,{...arrow,radiusKm:25});
 assert.equal(mixed.stationDirectory[0].id,'305:CO:SNTL');
 assert.ok(mixed.stationDirectory.some(s=>s.dateState==='match'&&s.end===null));
 assert.deepEqual(mixed.options[0].choices.slice(1).map(c=>c.value),mixed.stationDirectory.filter(s=>s.dateState==='match').map(s=>s.id));
});
test('SNOTEL retains one unresolved directory entry for a station with an unknown start',()=>{
 const id='nrcs_snotel_daily_swe',s={id:'test',name:'Unknown start',lat:point.lat,lon:point.lon,start:null,end:null};
 const context={SiteGeometry:require('../src/geometry.js'),InventoryApp:{data:{access:require('../data/access.json'),snotelStations:{stations:[s,s]}}}};
 require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../src/access.js'),'utf8'),context);
 const {stationDirectory,options}=context.SiteAccess.describe(id,point);
 assert.equal(stationDirectory.length,1);
 assert.equal(stationDirectory[0].dateState,'unresolved');
 assert.match(stationDirectory[0].label,/start unknown/);
 assert.deepEqual(Array.from(options[0].choices,c=>c.value),['',s.id]);
 assert.equal(context.SiteAccess.hasSnotelStation(point),true);
});
test('SNOTEL keeps only daily WTEQ periods extending beyond the archived station dates',()=>{
 const {stations,wteqPeriods}=require('../data/snotel-stations.json');
 const folder=require('node:path').join(__dirname,'../docs/evidence/snotel');
 const receipt=require('../docs/evidence/snotel/receipts.json').find(r=>r.file==='daily-wteq-elements.json.gz');
 const payload=require('node:zlib').gunzipSync(fs.readFileSync(folder+'/'+receipt.file));
 assert.equal(createHash('sha256').update(payload).digest('hex'),wteqPeriods.sourceSha256);
 assert.equal(receipt.url,wteqPeriods.sourceUrl);
 assert.equal(receipt.retrievedAt,wteqPeriods.checkedAt);
 const directory=JSON.parse(payload),byId=new Map(directory.map(s=>[s.stationTriplet,s]));
 assert.equal(byId.size,directory.length);
 assert.equal(byId.size,stations.length);
 const expected={};
 for(const station of stations){
   const s=byId.get(station.id);
   assert.deepEqual([s.latitude,s.longitude,s.beginDate.slice(0,10),s.endDate.slice(0,10)],
     [station.lat,station.lon,station.start,station.end||'2100-01-01']);
   assert.equal(s.stationElements.length,1);
   const [element]=s.stationElements;
   assert.deepEqual([element.elementCode,element.durationName,element.ordinal,element.storedUnitCode],['WTEQ','DAILY',1,'in']);
   const start=element.beginDate.slice(0,10),end=element.endDate.slice(0,10);
   if(start<station.start||end>(station.end||'2100-01-01'))expected[station.id]={start,end:end==='2100-01-01'?null:end};
 }
 assert.equal(Object.keys(expected).length,122);
 assert.deepEqual(wteqPeriods.exceptions,expected);
});
test('SNOTEL permits unresolved WTEQ checks before the station start without asserting a period match',()=>{
 const id='nrcs_snotel_daily_swe',stationTriplet='1214:UT:SNTL';
 const q={...point,lat:40.46182,lon:-112.25233,radiusKm:1,start:'2012-09-28',end:'2012-09-30'};
 const {stationDirectory,options}=access.describe(id,q),[station]=stationDirectory;
 assert.equal(station.id,stationTriplet);
 assert.equal(station.start,'2012-10-01');
 assert.equal(station.dateState,'unresolved');
 assert.deepEqual(station.wteqPeriod,{start:'2012-05-09',end:null});
 assert.equal(access.hasSnotelStation(q),true);
 assert.deepEqual(options[0].choices.map(c=>c.value),['',stationTriplet]);
 assert.match(station.label,/WTEQ.*2012-05-09.*unresolved/i);
 const plan=access.prepare(id,q,{stationTriplet});
 assert.deepEqual(plan.errors,[]);
 const {manifest}=plan,{sourceUrl,checkedAt,sourceSha256}=require('../data/snotel-stations.json').wteqPeriods;
 assert.deepEqual(manifest.query,q);
 assert.deepEqual(manifest.station.wteqSource,{sourceUrl,checkedAt,sourceSha256});
 assert.deepEqual(manifest.station.wteqPeriod,station.wteqPeriod);
 assert.equal(manifest.station.dateState,'unresolved');
 assert.match(manifest.notes.join(' '),/WTEQ.*unresolved/i);
 assert.ok(plan.artifacts.find(a=>a.role==='instructions').text.includes(sourceUrl));
 const receipt=require('../docs/evidence/snotel/receipts.json').find(r=>r.file==='bevans-cabin-daily-wteq.json');
 assert.equal(manifest.requests[0].url,receipt.url);
 const [reading]=require('../docs/evidence/snotel/bevans-cabin-daily-wteq.json');
 assert.equal(reading.stationTriplet,stationTriplet);
 const [{stationElement,values}]=reading.data;
 assert.deepEqual([stationElement.elementCode,stationElement.durationName,stationElement.storedUnitCode],['WTEQ','DAILY','in']);
 assert.deepEqual(values.map(v=>[v.date,v.value,v.qcFlag]),[
   ['2012-09-28',0,'V'],['2012-09-29',0,'V'],['2012-09-30',0,'V']]);
 for(const [day,state] of [['2012-05-08','outside_period'],['2012-05-09','unresolved'],['2012-10-01','match']]){
   const daily={...q,start:day,end:day},[hit]=access.describe(id,daily).stationDirectory;
   assert.equal(hit.dateState,state);
   assert.equal(!!hit.wteqPeriod,state==='unresolved');
   assert.equal(access.hasSnotelStation(daily),state!=='outside_period');
 }
});
test('SNOTEL distinguishes an open WTEQ end from confirmed post-closure observations',()=>{
 const id='nrcs_snotel_daily_swe',stationTriplet='1106:MT:SNTL';
 const q={...point,lat:46.4845,lon:-110.7125,radiusKm:1,start:'2023-07-12',end:'2024-01-01'};
 const [hit]=access.describe(id,q).stationDirectory;
 assert.equal(hit.end,'2023-07-11');
 assert.equal(hit.dateState,'unresolved');
 assert.deepEqual(hit.wteqPeriod,{start:'2008-07-09',end:null});
 assert.equal(access.hasSnotelStation(q),true);
 const {manifest,errors}=access.prepare(id,q,{stationTriplet});
 assert.deepEqual(errors,[]);
 assert.deepEqual(manifest.requests.map(r=>[r.start,r.end]),[[q.start,'2023-12-31'],['2024-01-01',q.end]]);
 assert.match(manifest.notes.join(' '),/open WTEQ end.*after closure/i);
 // An element may start after the station opens, or end before its last actual reading.
 for(const [key,lat,lon,day] of [['370:ID:SNTL',45.04315,-116.13253,'1986-09-30'],
    ['1175:AK:SNTL',67.9297,-162.2906,'2012-01-04'],[stationTriplet,q.lat,q.lon,hit.end]]){
   const query={...q,lat,lon,start:day,end:day};
   const station=access.describe(id,query).stationDirectory.find(s=>s.id===key);
   assert.equal(station.dateState,'match');
   assert.equal(station.wteqPeriod,undefined);
   assert.deepEqual(access.prepare(id,query,{stationTriplet:key}).errors,[]);
 }
});
test('SNOTEL links use the selected station, original project dates, daily WTEQ and provider flags',()=>{
 const id='nrcs_snotel_daily_swe',q={...point,lat:45.04315,lon:-116.13253,start:'2024-04-01',end:'2024-04-03'};
 const choice={stationTriplet:'370:ID:SNTL'};
 assert.ok(access.prepare(id,q).errors.length);
 const {errors,files,manifest}=access.prepare(id,q,choice);
 assert.deepEqual(errors,[]);assert.deepEqual(files,[]);
 assert.equal(manifest.accessCapability,'request');assert.deepEqual(manifest.query,q);
 assert.equal(manifest.verification.status,'sample-payload-checked');
 assert.equal(manifest.requests[0].url,manifest.referencedSources.NRCS_SNOTEL_WTEQ_SAMPLE.url);
 const url=new URL(manifest.requests[0].url);
 assert.equal(url.searchParams.get('stationTriplets'),'370:ID:SNTL');
 assert.deepEqual(manifest.station.name,'Brundage Reservoir');
 const crossing=access.prepare(id,{...q,start:'2023-12-31',end:'2024-01-02'},choice);
 assert.deepEqual(crossing.manifest.requests.map(r=>[r.start,r.end]),[['2023-12-31','2023-12-31'],['2024-01-01','2024-01-02']]);
 assert.ok(access.prepare(id,{...q,lat:44,lon:-110,radiusKm:1},choice).errors.length);
 assert.ok(access.prepare(id,q,{stationTriplet:'*:*:SNTL'}).errors.length);
 const geometry=require('../src/geometry.js');
 const polygon={...q,mode:'area',geometry:geometry.rectangle(-116.2,45,-116.1,45.1),bufferKm:0};
 assert.deepEqual(access.prepare(id,polygon,choice).errors,[]);
 const [station]=access.describe(id,polygon).stationDirectory;
 assert.deepEqual([station.id,station.name,station.relation,station.dateState,station.start,station.end],
   [choice.stationTriplet,'Brundage Reservoir','inside','match','1985-10-01',null]);
 const hole=[...geometry.rectangle(-116.15,45.02,-116.12,45.06).coordinates[0]].reverse();
 const withHole={...polygon,geometry:{type:'Polygon',coordinates:[...polygon.geometry.coordinates,hole]}};
 assert.ok(access.prepare(id,withHole,choice).errors.length);
 assert.deepEqual(access.describe(id,withHole).stationDirectory,[]);
 const [nearby]=access.describe(id,{...withHole,bufferKm:2,start:'1983-04-01',end:'1983-04-02'}).stationDirectory;
 assert.deepEqual([nearby.id,nearby.relation,nearby.dateState],[choice.stationTriplet,'nearby','outside_period']);
 assert.ok(nearby.distanceKm>0&&nearby.distanceKm<=2);
 const folder=require('node:path').join(__dirname,'../docs/evidence/snotel');
 const receipts=JSON.parse(fs.readFileSync(folder+'/receipts.json'));
 for(const receipt of receipts){
   const raw=fs.readFileSync(folder+'/'+receipt.file);
   const response=receipt.file.endsWith('.gz')?require('node:zlib').gunzipSync(raw):raw;
   assert.equal(require('node:crypto').createHash('sha256').update(response).digest('hex'),receipt.responseSha256);
   assert.equal(response.length,receipt.responseBytes);
   if(receipt.file==='daily-wteq-stations.json.gz'){
     const directory=require('../data/snotel-stations.json');
     assert.equal(directory.sourceSha256,receipt.responseSha256);
     assert.deepEqual(directory.stations,JSON.parse(response).map(s=>({
       id:s.stationTriplet,name:s.name,lat:s.latitude,lon:s.longitude,elevationFt:s.elevation,start:s.beginDate?.slice(0,10)||null,
       end:s.endDate?.startsWith('2100-01-01')?null:s.endDate?.slice(0,10)||null
     })));
   }
 }
 const {stationElement,values}=JSON.parse(fs.readFileSync(folder+'/brundage-daily-wteq.json'))[0].data[0];
 assert.equal(stationElement.elementCode,'WTEQ');assert.equal(stationElement.storedUnitCode,'in');
 assert.deepEqual(values.map(v=>[v.date,v.value,v.qcFlag,v.qaFlag]),[
   ['2024-04-01',24,'V','P'],['2024-04-02',23.6,'V','P'],['2024-04-03',24,'V','P']]);
});
test('CHIRPS plans retain monthly file support and exact original polygon including holes/source',()=>{
 const before=JSON.stringify(area),p=access.prepare('chirps_v2_daily',area);
 assert.deepEqual(p.errors,[]);assert.equal(p.files.length,1);assert.equal(p.files[0].start,'2020-07-01');assert.equal(p.files[0].end,'2020-07-31');
 assert.deepEqual(p.manifest.query,area);assert.equal(JSON.stringify(area),before);
 const geo=JSON.parse(p.artifacts.find(a=>a.role==='geometry').text);assert.deepEqual(geo.geometry,area.geometry);assert.deepEqual(geo.properties.source,area.areaSource);
 assert.ok(p.notes.some(n=>/clipping/i.test(n)));
});
test('All matched file links remain in a multi-year plan without a display cap',()=>{
 const p=access.prepare('chirps_v2_daily',{...point,start:'1981-01-01',end:'2025-12-31'});assert.deepEqual(p.errors,[]);assert.equal(p.files.length,540);
 assert.equal(p.manifest.files.length,540);assert.ok(p.artifacts.find(a=>a.name.endsWith('.py')).text.includes(p.files.at(-1).url));
});
test('Out-of-scope and invalid inputs cannot prepare data or request artifacts',()=>{
 for(const q of [{...point,lat:70},{...point,start:'2020-02-30'},{...point,lon:181}]){
  const p=access.prepare('chirps_v2_daily',q);assert.ok(p.errors.length);assert.equal(p.files.length,0);assert.equal(p.artifacts.length,0);assert.equal(p.manifest,null);}
});
test('SPEI requires a deliberate accumulation-window choice for its restricted provider workflow',()=>{
 assert.ok(access.prepare('spei_gd_v1',point).errors.length);
 const p=access.prepare('spei_gd_v1',point,{window:'30'});assert.deepEqual(p.errors,[]);assert.equal(p.files.length,0);assert.equal(p.manifest.accessCapability,'external');assert.match(p.manifest.accessProfile.auth,/restricted/i);
 assert.ok(p.notes.some(n=>/disagree/i.test(n)));assert.equal(p.manifest.selection.window,'30');
});
test('the v2 SPEI archive list matches the requested window and date blocks and retains its source evidence',()=>{
 const id='spei_gd_v2',edge={...point,start:'2021-12-31',end:'2022-01-01'};
 for(const invalid of [{},{window:'7'}])assert(access.prepare(id,edge,invalid).errors.length);
 for(const window of ['5','30','90','180','360']){
   const p=access.prepare(id,edge,{window});
   assert.deepEqual(p.errors,[]);assert.equal(p.manifest.selection.window,window);
   assert.deepEqual(p.files.map(f=>f.name),['SPEI_'+window+'Day_2012_2021.zip','SPEI_'+window+'Day_2022_2025.zip']);
   assert(p.files.every(f=>f.url.startsWith('https://zenodo.org/api/records/24197933/')&&/^md5:[0-9a-f]{32}$/.test(f.checksum)));
   assert.equal(p.manifest.transferSummary.knownBytes,p.files.reduce((n,f)=>n+f.sizeBytes,0));
   assert(p.manifest.transferSummary.requiresConfirmation);
 }
 assert(access.prepare(id,{...point,start:'2026-01-01',end:'2026-01-02'},{window:'30'}).errors.length);
 const {profiles}=require('../data/access.json');
 const sample=require('../docs/evidence/spei/v2-sample.json');
 assert.equal(profiles[id].files.length,25);assert.equal(sample.legacyAccess.httpStatus,403);
 assert(profiles[id].verification.evidenceFiles.includes('docs/evidence/spei/v2-sample.json'));
 const members=sample.archives.flatMap(a=>a.annualMembers);
 const leap=members.find(m=>m.time.first==='2024-01-01');
 assert.equal(leap.time.count,366);assert.equal(leap.time.calendar,'proleptic_gregorian');
 const cells=members.flatMap(m=>m.cells||[]);
 assert.equal(cells.length,7);assert(cells.some(c=>c.spei==='NaN'));
 assert.equal(cells.find(c=>c.date==='2022-01-01'&&c.longitude===-77.125).spei,-1.2019788026809692);
 assert(profiles[id].referenceInspection.source.includes('/24197933/'));
 assert.match(profiles.esa_cci_sm_combined_v09_2.referenceInspection.flagPolicy,/64.*barren/);
});
test('HadEX3 lists only observed user-selected file and retains annual/monthly index semantics',()=>{
 const q={...point,start:'2000-01-01',end:'2000-12-31'},profile=access.describe('hadex3');
 assert.ok(access.prepare('hadex3',q).errors.length);
 const chosen=profile.options[0].choices.find(c=>c.value);const p=access.prepare('hadex3',q,{indexFile:chosen.value});assert.deepEqual(p.errors,[]);assert.equal(p.files.length,1);assert.equal(p.files[0].url,chosen.value);
 assert.equal(p.files[0].start,'1901-01-01');assert.equal(p.files[0].end,'2018-12-31');
});
test('Storm reports select actual annual details plus locations files and preserve event type/time qualification',()=>{
 const p=access.prepare('ncei_storm_events_hail',{...point,start:'2019-12-31',end:'2020-01-01'});assert.deepEqual(p.errors,[]);assert.equal(p.files.length,4);
 assert.ok(p.files.every(f=>/d2019_|d2020_/.test(f.name)));assert.equal(p.manifest.accessProfile.eventType,'Hail');assert.ok(p.manifest.accessProfile.temporalDelivery.includes('CZ_TIMEZONE'));
});
test('2026 Storm Events retains location evidence by revision and only covers reported months',()=>{
 for(const type of ['hail','thunderstorm_wind','tornado']){
   const plan=day=>access.prepare('ncei_storm_events_'+type,{...point,start:day,end:day});
   const june=plan('2026-06-01'),aug=plan('2026-08-01'),sep=plan('2026-09-01');
   assert.deepEqual(june.errors,[]);assert.equal(june.files.length,4);
   for(const pair of [june.files.filter(f=>f.name.includes('c20261026')),june.files.filter(f=>f.name.includes('c20261119')),aug.files]){
     assert.equal(pair.length,2);assert.ok(pair.some(f=>f.name.includes('_locations-')));assert.ok(pair.some(f=>f.name.includes('_details-')));
   }
   assert.ok(aug.files.every(f=>f.name.includes('c20261119')));
   assert.equal(sep.files.length,0);
 }
});
test('GESLA ERDDAP prepared URLs use exclusive next day and retain both quality flags',()=>{
 const p=access.prepare('gesla41',point);assert.deepEqual(p.errors,[]);assert.equal(p.files.length,0);assert.ok(p.manifest.requests.length);
 const url=decodeURIComponent(p.manifest.requests[0].url);assert.ok(url.includes('time<2020-07-04T00:00:00Z'));assert.ok(url.includes('flag1,flag2'));assert.ok(url.includes('longitude>=281'));
 assert.ok(p.artifacts.some(a=>a.name.endsWith('.py')));
});
test('Longitude convention conversion preserves Greenwich and dateline coverage',()=>{
 assert.deepEqual(access._test.lon360Boxes([-5,10,5,20]),[[355,10,360,20],[0,10,5,20]]);
 assert.deepEqual(access._test.lon360Boxes([-180,-90,180,90]),[[0,-90,360,90]]);
 assert.deepEqual(access._test.lon360Boxes([-180,0,-170,1]),[[180,0,190,1]]);
});
test('GESLA filters stations with the selected area buffer, including a gauge outside the polygon',()=>{
 const g=require('../src/geometry.js'),station={lat:21.306694,lon:-157.867};
 const q={...area,geometry:g.rectangle(-157.852,21.308,-157.851,21.309),bufferKm:3};
 assert.equal(g.classify(q,station).relation,'nearby');
 for(const bufferKm of [0,3]){
  const plan=access.prepare('gesla41',{...q,bufferKm});
  const [w,s,e,n]=plan.manifest.requests[0].providerBounds;
  assert.equal(station.lon+360>=w&&station.lon+360<=e&&station.lat>=s&&station.lat<=n,bufferKm>0);
  assert.equal(plan.manifest.query.bufferKm,bufferKm);
 }
 for(const [lon,lat] of [[179.99,50],[0,40],[-90,89.98]]){
  const a={...q,geometry:g.rectangle(lon-.005,lat-.005,lon+.005,lat+.005)};
  const boxes=g.searchBoxes(a).flatMap(access._test.lon360Boxes);
  assert.deepEqual(access.prepare('gesla41',a).manifest.requests.map(r=>r.providerBounds),boxes);
 }
});
test('an edited project geometry cannot reuse a previous lake match, and Feature inputs export valid GeoJSON',()=>{
 const g=require('../src/geometry.js'),query={...area,bufferKm:0,geometry:structuredClone(g.rectangle(6.1,46.2,6.2,46.3))};
 const hasLeman=()=>access.projectLakes(query).some(r=>r.choice.value==='southern_europe/leman');
 assert(hasLeman());
 query.geometry.coordinates=structuredClone(g.rectangle(0,0,.1,.1).coordinates);
 assert(!hasLeman());
 query.geometry={type:'Feature',properties:{},geometry:g.rectangle(6.1,46.2,6.2,46.3)};
 assert(hasLeman());
 const plan=access.prepare('chirps_v2_daily',query);
 assert.deepEqual(plan.manifest.query,query);
 assert.deepEqual(JSON.parse(plan.artifacts.find(a=>a.role==='geometry').text).geometry,query.geometry.geometry);
});
test('unsupported IMS transitions and partly out-of-release ESA periods leave no actionable handoff',()=>{
 for(const [id,start,end,opts] of [
  ['ims_snow_ice','2014-12-02','2014-12-03',{grid:'4km',minorVersion:'1.3'}],
  ['esa_cci_sm_combined_v09_2','2024-12-31','2025-01-01',{}]]){
  const plan=access.prepare(id,{...point,start,end},opts);
  assert(plan.errors.length);assert.equal(plan.manifest,null);assert.deepEqual(plan.artifacts,[]);assert.deepEqual(plan.files,[]);
 }
});
test('file interval counts preserve leap days and skip checksum links without normalizing invalid calendar dates',()=>{
 const id='chirps_v2_daily',q={...point,start:'2020-02-28',end:'2020-03-01'};
 const rows=[{start:'2020-02-28',end:'2020-02-29'},{start:'2020-02-29',end:'2020-02-29'},{role:'checksum'}];
 const c=access.fileCoverage(id,rows,q,{complete:true});
 assert.equal(c.requestedIntervals,3);assert.equal(c.listedIntervals,2);assert.deepEqual(c.missingIntervals,[{start:'2020-03-01',end:'2020-03-01',count:1}]);
 for(const bad of ['2020-02-30','2020-02-30T00:00:00Z','2020-02-29T24:00:00Z',null,42]){
  const result=access.fileCoverage(id,[...rows,{start:bad,end:bad}],q);
  assert.equal(result.assessed,false);assert.equal(result.undatedFiles,1);
 }
 assert.equal(access.fileCoverage(id,rows,{...q,start:'2020-02-30'}).assessed,false);
});

test('NLDAS counts distinct hourly endings after the opening midnight through the following midnight',()=>{
 const id='nldas2_hourly_forcing_precip',q={...point,start:'2020-12-31',end:'2020-12-31'};
 const files=Array.from({length:25},(_,i)=>{const stamp=new Date(Date.parse(q.start)+i*3600000).toISOString();return {start:stamp,end:stamp};});
 const c=access.fileCoverage(id,[...files,files[12]],q,{complete:true});
 assert.equal(c.basis,'hour_ending_utc');assert.equal(c.listedIntervals,24);
 assert.equal(c.firstListed,'2020-12-31T01:00Z');assert.equal(c.lastListed,'2021-01-01T00:00Z');
 assert.deepEqual(access.fileCoverage(id,files.slice(0,-1),q).missingIntervals,[{start:c.lastListed,end:c.lastListed,count:1}]);
 assert.equal(access.fileCoverage(id,[{start:files[0].start,end:files[1].end}],q).assessed,false);
});

test('SMAP uses three-hour averages while TRMM windows cross UTC midnight on both ends',()=>{
 const q={...point,start:'2020-02-29',end:'2020-02-29'},smap='smap_l4_surface_rootzone_moisture',trmm='trmm_3b42_v7';
 const at=(h,adjust=0)=>new Date(Date.parse(q.start)+h*3600000+adjust).toISOString();
 const hourly=Array.from({length:9},(_,i)=>({start:at(3*i-3),end:at(3*i)}));
 const centered=Array.from({length:9},(_,i)=>({start:at(3*i-1.5),end:at(3*i+1.5,-1)}));
 const model=access.fileCoverage(smap,hourly,q),rain=access.fileCoverage(trmm,centered,q);
 assert.deepEqual([model.requestedIntervals,model.listedIntervals,model.firstListed,model.lastListed],[8,8,'2020-02-29T00:00Z','2020-02-29T21:00Z']);
 assert.equal(access.fileCoverage(smap,hourly.slice(0,1),q).listedIntervals,0);
 assert.equal(access.fileCoverage(smap,hourly.filter((_,i)=>i!==4),q).missingIntervals[0].start,'2020-02-29T09:00Z');
 assert.deepEqual([rain.requestedIntervals,rain.listedIntervals,rain.firstListed,rain.lastListed],[9,9,'2020-02-28T22:30Z','2020-02-29T22:30Z']);
 assert.equal(access.fileCoverage(trmm,centered,{...q,end:'2020-03-01'}).requestedIntervals,17);
 assert.equal(access.fileCoverage(trmm,hourly,q).assessed,false);
 assert.equal(access.fileCoverage(smap,centered,q).assessed,false);
});

test('MERRA-2 daily containers do not certify wind values or 24 distinct internal samples',()=>{
 const q={...point,end:point.start},id='merra2_wind10',file={start:q.start+'T00:00:00Z',end:q.start+'T23:00:00Z'};
 const c=access.fileCoverage(id,[file,file],q);
 assert.equal(c.listedIntervals,1);assert.equal(c.basis,'daily_file_dates');assert.match(c.qualification,/24 distinct/);
 assert.equal(access.fileCoverage(id,[{...file,end:q.start+'T22:00:00Z'}],q).assessed,false);
});

test('Prepared payload manifests retain unknown sizes rather than report an empty zero-byte selection',()=>{
 for(const [id,options] of [['esa_cci_sm_combined_v09_2',{}],['ims_snow_ice',{grid:'4km',minorVersion:'1.3'}],['gesla41',{}]]){
  const plan=access.prepare(id,point,options),summary=plan.manifest.transferSummary;
  assert.deepEqual(plan.errors,[]);assert.ok(plan.manifest.requests.length>0);
  assert.equal(summary.fileCount,plan.manifest.requests.length);assert.equal(summary.unknownCount,summary.fileCount);
  assert.equal(summary.requiresConfirmation,true);assert.equal(summary.unit,'prepared file requests');
 }
 const discovery=access.prepare('gpm_imerg_final_v07b',point);
 assert.ok(discovery.manifest.requests.length>0);assert.equal(discovery.manifest.transferSummary.fileCount,0,'CMR metadata URLs are not payload files');
});
test('Portal handoff names unresolved choices without inventing a Fathom scenario',()=>{
 const p=access.prepare('fathom_gfm3',area);assert.deepEqual(p.errors,[]);assert.equal(p.files.length,0);assert.equal(p.manifest.requests.length,0);
 assert.ok(p.manifest.requiredSelections.includes('Return period'));assert.ok(!p.artifacts.some(a=>a.name.endsWith('.py')));assert.ok(p.artifacts.find(a=>a.role==='instructions').text.includes('not translated into a scenario'));
});
test('Source caveats and referenced provenance stay attached to prepared access',()=>{
 const p=access.prepare('chirps_v3_daily_sat',{...point,start:'1998-06-01',end:'1998-06-03'});
 assert.deepEqual(p.errors,[]);assert.equal(p.files.length,0);assert.equal(p.manifest.screening.status,'possible');assert.match(p.manifest.screening.reasons.join(' '),/other provider formats/);assert.ok(p.manifest.sourceRecord.limitations.length);assert.ok(Object.keys(p.manifest.referencedSources).length);
});
test('Download scripts are review-only by default, avoid overwriting and retain failed partial files',()=>{
 const script=access._test.rawDownloadScript('test',[{url:'https://example.org/data.zip',name:'data.zip'}]);
 assert.ok(script.includes('if not args.download:'));assert.ok(script.includes('partial.open("xb")'));assert.ok(script.includes('raise FileExistsError'));assert.ok(script.includes('Expected ZIP signature'));
 assert.ok(!script.includes('unlink('));
});
