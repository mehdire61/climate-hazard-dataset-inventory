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
   if(receipt.file.endsWith('.gz')){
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
