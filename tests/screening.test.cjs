const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const screen = require('../src/screening.js');
const geometry = require('../src/geometry.js');
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '../data', name), 'utf8'));
const catalog = read('catalog.json');
const rules = read('screening.json').rules;
const sourceIds = new Set(read('sources.json').map((source) => source.evidence_id));
const products = Object.fromEntries(catalog.products.map((product) => [product.product_id, product]));
const withHorizon = (id,known_through) => ({...rules[id],time:{...rules[id].time,known_through}});
const base = {lat: 38.9, lon: -77.04, start: '2020-07-01', end: '2020-07-03'};
const evaluate = (id, query = {}, rule = rules[id]) => screen.evaluate(products[id], rule, {...base, ...query});

test('regional MRMS rollout dates constrain uncertain years, including queries crossing rollout',()=>{
  for(const id of ['mrms_radaronly_qpe','mrms_mesh']){
    const early={start:'2014-10-09',end:'2014-10-09',radiusKm:0};
    const conus=evaluate(id,{...early,lat:35,lon:-97});
    assert.equal(conus.status,'unresolved');
    assert.equal(conus.temporalSegments[0].kind,'uncertain');
    for(const [lat,lon] of [[65,-151],[21.32,-157.8],[13.45,144.78],[18.26,-66.49]]){
      const local={...early,lat,lon},r=evaluate(id,local);
      assert.equal(r.status,'excluded');
      assert.equal(r.temporal,'Outside documented dates for this area');
      assert.deepEqual(r.temporalSegments.map(s=>s.kind),['outside']);
      assert.ok(!r.notices.includes('Check documented dates'));
      assert.doesNotMatch(r.reasons.join(' '),/overlap an explicitly uncertain period/);
      const span=evaluate(id,{...local,end:'2020-10-15'});
      assert.deepEqual(span.temporalSegments.map(s=>[s.start,s.end,s.kind]),[
        ['2014-10-09','2020-10-13','outside'],['2020-10-14','2020-10-15','documented']]);
      assert.doesNotMatch(span.reasons.join(' '),/overlap: 2015-|include an explicitly uncertain period/);
    }
  }
});

test('SPEI v2 qualifies the first archive year without excluding cells, windows or dates',()=>{
  const receipt=require('../docs/evidence/spei/v2-early-1982.json');
  assert.deepEqual(receipt.archives.map(a=>a.windowDays),[5,30,90,180,360]);
  for(const archive of receipt.archives){
    assert.equal(archive.calendar,'proleptic_gregorian');
    const rows=Object.fromEntries(archive.samples.map(([day,...cells])=>[day,cells]));
    assert.deepEqual(rows['1982-01-01'],['NaN','NaN']);
    assert(rows['1982-12-31'].every(Number.isFinite));
    if(archive.windowDays===360)assert.deepEqual(rows['1982-06-30'],['NaN','NaN']);
    else assert(rows['1982-06-30'].every(Number.isFinite));
  }
  for(const dates of [['1982-01-01','1982-01-15'],['1982-06-30','1982-06-30'],['1982-12-31','1983-01-01']]){
    const result=evaluate('spei_gd_v2',{start:dates[0],end:dates[1]});
    assert.equal(result.status,'possible');
    assert.match(result.temporalQualifications[0],/two sampled land cells.*180-day.*360 days/);
    assert(result.reasons.includes(result.temporalQualifications[0]));
  }
  assert.deepEqual(evaluate('spei_gd_v2',{start:'1983-01-01',end:'1983-01-01'}).temporalQualifications,[]);
  assert.equal(evaluate('spei_gd_v2',{start:'1981-12-31',end:'1981-12-31'}).status,'excluded');
});
test('a historical GFM scene search retains archive-wide date scope separately from acquisitions',()=>{
  const project={lat:50.54,lon:7.1,start:'2021-07-18',end:'2021-07-18'};
  const previous=withHorizon('cems_gfm',null);
  Object.assign(previous.time,{latest_availability:'unchecked',recent_window_days:90});
  const r=evaluate('cems_gfm',project,previous);
  assert.equal(r.label,'Find a satellite pass');
  assert.match(r.reasons.join(' '),/catalog has no verified latest archive date/);
  assert.match(r.reasons.join(' '),/STAC search dates the acquisitions and assets/);
  assert.doesNotMatch(r.reasons.join(' '),/archive endpoint/i);
  const updated=evaluate('cems_gfm',project);
  assert.equal(updated.label,'Find a satellite pass');
  assert.match(updated.reasons.join(' '),/Global dates do not guarantee a pass/);
  assert.doesNotMatch(updated.reasons.join(' '),/catalog has no verified latest archive date/);
});
test('SWOT Version D retains a commissioning caveat and distinguishes RiverSP-only gaps',()=>{
  const check=(id,start,end=start)=>screen.evaluate(products[id],rules[id],{...base,start,end},'2026-12-26');
  for(const id of ['swot_raster_d','swot_riversp_d']){
    assert.equal(check(id,'2023-03-27').status,'unresolved');
    assert.match(check(id,'2023-03-28').temporalQualifications.join(' '),/cycle 474/);
    assert.deepEqual(check(id,'2023-03-30').temporalQualifications,[]);
    for(const day of ['2023-05-21','2023-07-19','2023-08-16','2023-09-22','2024-10-17'])assert.equal(check(id,day).status,'excluded');
    assert.deepEqual(check(id,'2026-12-22','2026-12-23').temporalSegments.map(x=>x.kind),['documented','unchecked']);
  }
  assert.equal(check('swot_raster_d','2023-12-26').label,'Find a satellite pass');
  assert.equal(check('swot_riversp_d','2023-12-26').status,'excluded');
  assert.match(products.swot_riversp_d.variable,/discharge estimates were unavailable/);
});
test('the ORNL legacy archive covers early monthly burned area and separate 2016 file families',()=>{
  const id='gfed4_1s_legacy',check=day=>evaluate(id,{start:day,end:day});
  assert.equal(check('1995-05-31').status,'excluded');
  for(const day of ['1995-06-01','1996-12-31']){
    assert.equal(check(day).status,'possible');assert.match(check(day).temporalQualifications[0],/only monthly GFED4.0 burned area/);
  }
  assert.deepEqual(check('1997-01-01').temporalQualifications,[]);
  assert.match(check('2016-12-31').temporalQualifications[0],/HDF5 files end in 2015/);
});

test('operational radar-only QPE and MESH keep the transition year separate from AWS access',()=>{
  for (const id of ['mrms_radaronly_qpe','mrms_mesh']) {
    for(const year of ['1700','1965']) assert.equal(evaluate(id,{start:year+'-06-01',end:year+'-06-30'}).status,'excluded');
    assert.equal(evaluate(id,{start:'2014-06-01',end:'2014-06-30'}).status,'unresolved');
    assert.equal(evaluate(id,{start:'2017-06-01',end:'2017-06-30'}).label,'Use another archive');
  }
});
test('operational MultiSensor QPE starts at the v12.0 transition, not the earlier radar service',()=>{
  const id='mrms_multisensor_qpe';
  for(const start of ['1700-06-01','1965-06-01','2014-06-01','2017-08-25','2020-10-13']){
    const r=evaluate(id,{start,end:start});
    assert.equal(r.status,'excluded');
    assert.equal(r.temporalSegments[0].kind,'outside');
    assert.match(r.reasons.join(' '),/2020-10-14.*v12\.0/);
  }
  const mixed=evaluate(id,{start:'2020-10-13',end:'2020-10-15'});
  assert.equal(mixed.temporal,'Dates partly fit');
  assert.deepEqual(mixed.temporalSegments.map(s=>[s.start,s.end,s.kind]),[
    ['2020-10-13','2020-10-13','outside'],['2020-10-14','2020-10-15','documented']]);
  assert.doesNotMatch(mixed.reasons.join(' '),/another provider archive/);
  assert.equal(evaluate(id,{start:'2020-10-14',end:'2020-10-14'}).status,'possible');
});
test('SNODAS warns of false zeros only during the documented mask problem without excluding whole days',()=>{
  for(const [start,affected] of [['2014-10-08',false],['2014-10-09',true],['2019-10-10',true],['2019-10-11',false]]){
    const r=evaluate('nohrsc_snodas_daily_swe',{start,end:start});
    assert.equal(r.status,'possible');
    assert.equal(r.temporalQualifications.some(s=>/false zero SWE.*unmasked grid/.test(s)),affected);
  }
});
test('masked SNODAS checks the country edge while NLDAS retains its cross-border grid',()=>{
  for(const [lat,lon] of [[43.65,-79.38],[25.69,-100.32],[32.5149,-117.0382]]){
    assert.equal(evaluate('nohrsc_snodas_daily_swe',{lat,lon}).label,'Check extent edge');
    assert.equal(evaluate('nldas2_hourly_forcing_precip',{lat,lon}).status,'possible');
  }
});
test('SMAP L3 preserves both 2022 gaps and the September 20 granule while L4 retains modeled estimates',()=>{
  const l3='smap_l3_enhanced_surface_moisture',l4='smap_l4_surface_rootzone_moisture';
  for(const day of ['2022-08-06','2022-09-20','2022-09-22'])assert.equal(evaluate(l3,{start:day,end:day}).status,'possible');
  for(const day of ['2022-08-07','2022-09-19','2022-09-21'])assert.equal(evaluate(l3,{start:day,end:day}).status,'excluded');
  assert.equal(evaluate(l3,{start:'2022-08-10',end:'2022-08-20'}).temporal,'Outside documented dates');
  const modeled=evaluate(l4,{start:'2022-08-10',end:'2022-08-20'});assert.equal(modeled.status,'possible');assert.match(modeled.reasons.join(' '),/October 3, 2022/);
});
test('December review distinguishes Terra retirement from Aqua coverage and a partial last day',()=>{
  const check=(id,start,end=start)=>screen.evaluate(products[id],rules[id],{...base,start,end},'2026-12-26');
  const snow='modis_snow_mod10a1',fire='modis_active_fire_standard';
  assert.deepEqual(check(snow,'2026-11-30').temporalQualifications,[]);
  assert.match(check(snow,'2026-12-01').temporalQualifications.join(' '),/199 MOD10A1/);
  assert.equal(check(snow,'2026-12-02').status,'excluded');
  assert.deepEqual(check(snow,'2026-11-30','2026-12-02').temporalSegments.map(x=>x.kind),['documented','outside']);
  assert.match(check(fire,'2026-12-01').temporalQualifications.join(' '),/14:00 UTC/);
  const aqua=check(fire,'2026-12-02');
  assert.equal(aqua.status,'unresolved');
  assert.equal(aqua.label,'Find a satellite pass');
  assert.equal(aqua.temporalSegments[0].kind,'documented');
  assert.match(aqua.reasons.join(' '),/Only Aqua/);
  assert.match(check(fire,'2026-12-26').temporalQualifications.join(' '),/09:50 UTC/);
});
test('recent listings support new horizons without filling unrelated gaps or promising later dates',()=>{
  const check=(id,start,end=start)=>screen.evaluate(products[id],rules[id],{...base,start,end},'2026-12-27');
  const l3='smap_l3_enhanced_surface_moisture';
  assert.equal(check(l3,'2026-10-18').status,'excluded');
  assert.equal(check(l3,'2026-11-19').status,'possible');
  for(const [id,through,next] of [
    [l3,'2026-12-25','2026-12-26'],['smap_l4_surface_rootzone_moisture','2026-12-24','2026-12-25'],
    ['merra2_wind10','2026-12-01','2026-12-02'],['mcd64a1','2026-10-31','2026-11-01'],
    ['stage_iv','2026-11-30','2026-12-01'],['usdm_weekly_drought','2026-12-22','2026-12-23'],
    ['nohrsc_snodas_daily_swe','2026-12-26','2026-12-27'],['modis_active_fire_standard','2026-12-26','2026-12-27']
  ]){
    assert.equal(rules[id].time.known_through,through,id);
    const result=check(id,through,next);
    assert.equal(result.confirmedThrough,through,id);
    assert.deepEqual(result.temporalSegments.map(b=>b.kind),['documented','unchecked'],id);
    assert.equal(check(id,next).status,'unresolved',id);
  }
  assert.equal(check('mcd64a1','2026-10-01','2026-10-31').status,'possible');
  assert.equal(check('merra2_wind10','2026-10-10','2026-10-15').status,'possible');
});
test('an IMS ASCII outage does not exclude other formats or falsely extend to a second grid',()=>{
  const id='ims_snow_ice';
  const both=evaluate(id,{start:'2017-11-03',end:'2017-11-06'});
  assert.deepEqual(both.temporalSegments.map(x=>x.kind),['documented','uncertain','documented']);
  assert.match(both.reasons.join(' '),/GeoTIFF and NetCDF/);
  assert.equal(evaluate(id,{start:'2017-11-04',end:'2017-11-05'}).status,'unresolved');
  const one=evaluate(id,{start:'2005-11-18',end:'2005-11-18'});
  assert.equal(one.status,'possible');assert.match(one.temporalQualifications[0],/24 km.*missing.*4 km.*listed/);
  assert.equal(rules[id].time.known_through,'2026-12-26');
});
test('MOD10A1 excludes days without any global granule and preserves partial tile days',()=>{
  const id='modis_snow_mod10a1';
  for(const day of ['2000-08-06','2001-06-16','2002-03-20','2002-04-15','2003-12-17','2008-12-21','2016-02-19','2022-10-11'])
    assert.equal(evaluate(id,{start:day,end:day}).status,'excluded',day);
  for(const day of ['2001-06-15','2002-03-19','2003-12-24','2016-02-18','2022-10-23'])
    assert.equal(evaluate(id,{start:day,end:day}).status,'possible',day);
});
test('SMAP L4 qualifies only overlapping instrument or recovery windows without removing model estimates',()=>{
  const id='smap_l4_surface_rootzone_moisture';
  const checked=(start,end=start)=>evaluate(id,{start,end});
  for(const day of ['2019-06-19','2019-07-01','2019-07-23','2022-08-06','2022-08-15','2022-09-20']){
    const r=checked(day);assert.equal(r.status,'possible',day);
    assert.match(r.temporalQualifications.join(' '),/land-model estimates without contemporaneous SMAP/);
  }
  for(const day of ['2019-06-18','2019-07-24','2022-08-05','2022-10-03'])assert.deepEqual(checked(day).temporalQualifications,[],day);
  for(const day of ['2022-09-21','2022-10-02'])assert.match(checked(day).temporalQualifications.join(' '),/reprocessed Version 8/);
  assert.equal(checked('2019-07-22','2022-08-07').temporalQualifications.length,2);
});
test('combined MODIS active-fire coverage excludes only gaps common to both platform archives',()=>{
  const id='modis_active_fire_standard', check=(start,end=start)=>evaluate(id,{lat:46.87,lon:-113.99,start,end});
  for(const [start,end] of [['2000-08-06','2000-08-17'],['2001-06-16','2001-07-02'],['2002-03-20','2002-03-27'],['2002-04-15','2002-04-15']]){
    const r=check(start,end);assert.equal(r.status,'excluded');assert.equal(r.temporalSegments[0].kind,'outside');
  }
  for(const day of ['2000-08-05','2000-08-18','2001-06-15','2001-07-03','2022-10-15'])assert.equal(check(day).temporalSegments[0].kind,'documented',day);
  const cross=check('2001-06-15','2001-07-03');
  assert.equal(cross.partial,true);
  assert.deepEqual(cross.temporalSegments.map(s=>s.kind),['documented','outside','documented']);
});
test('mapped lakes qualify terrestrial products while nearby land, open-water and atmospheric products keep their own scope',()=>{
  for(const id of ['prism_conus_daily_ppt','nohrsc_snodas_daily_swe','smap_l4_surface_rootzone_moisture','gleam_v4_2a_actual_evaporation'])
    assert.equal(evaluate(id,{lat:43,lon:-87}).label,'Check lake mask');
  assert.equal(evaluate('smap_l4_surface_rootzone_moisture',{lat:-1,lon:33}).label,'Check lake mask');
  assert.equal(evaluate('era5_t2m',{lat:43,lon:-87}).status,'possible');
  assert.equal(evaluate('c3s_lake_water_level',{lat:43,lon:-87}).label,'Choose a monitored lake');
  assert.equal(evaluate('prism_conus_daily_ppt',{lat:43,lon:-89.4}).status,'possible');
  const crossing=evaluate('smap_l4_surface_rootzone_moisture',{mode:'area',geometry:geometry.rectangle(-88,42.9,-87,43.1),bufferKm:0});
  assert.ok(crossing.partial);assert.ok(crossing.landCheck.lakeNames.includes('Lake Michigan'));assert.equal(crossing.landCheck.withinLake,false);
});

test('all catalog records have explicit rules and existing source evidence', () => {
  assert.equal(Object.keys(rules).length, catalog.products.length);
  assert.deepEqual(Object.keys(rules).sort(), Object.keys(products).sort());
  for (const [id, rule] of Object.entries(rules)) {
    assert.ok(rule.evidence_ids.length, id);
    assert.ok(rule.evidence_ids.every((evidence) => sourceIds.has(evidence)), id);
    assert.deepEqual(rule.evidence_ids, products[id].evidence_ids);
    assert.ok(rule.support_type && rule.time_step && rule.access_requirement && rule.note, id);
    assert.equal(rule.catalog_documentation_checked_on, products[id].last_checked_date);
    assert.ok(!evaluate(id).reasons.some((reason) => reason.includes('metadata is missing or invalid')), id);
  }
});
test('strict numeric WGS84 coordinates reject coercion and nonfinite values', () => {
  for (const value of [null, '', '38.9', NaN, Infinity, -Infinity, undefined]) {
    assert.ok(screen.validate({...base, lat: value}).length);
    assert.ok(screen.validate({...base, lon: value}).length);
  }
  for (const lat of [-90, 90]) for (const lon of [-180, 180]) assert.deepEqual(screen.validate({...base, lat, lon}), []);
  assert.ok(screen.validate({...base, lat: 90.0001}).length);
  assert.ok(screen.validate({...base, lon: -180.0001}).length);
});
test('Gregorian dates reject impossible days, year zero, timestamps and inverted ranges', () => {
  for (const start of ['1900-02-29', '2023-02-29', '2020-04-31', '0000-01-01', '2020-2-01', '2020-01-01T00:00:00Z', '2020-00-01']) {
    assert.ok(screen.validate({...base, start}).length, start);
  }
  assert.deepEqual(screen.validate({...base, start:'2000-02-29', end:'2000-02-29'}), []);
  assert.deepEqual(screen.validate({...base, start:'0001-01-01', end:'0001-01-01'}), []);
  assert.ok(screen.validate({...base, start:'2020-07-04'}).length);
});
test('historical mode has an explicit UTC future-date boundary', () => {
  assert.deepEqual(screen.validate({...base, start:'2026-11-13', end:'2026-11-13'}, '2026-11-13'), []);
  assert.match(screen.validate({...base, start:'2026-11-14', end:'2026-11-14'}, '2026-11-13').join(' '), /Historical/);
});
test('invalid input and absent/malformed rules fail closed to unresolved', () => {
  assert.equal(evaluate('era5_t2m', {lat:NaN}).status, 'unresolved');
  assert.equal(evaluate('era5_t2m', {}, null).status, 'unresolved');
  const bad = structuredClone(rules.era5_t2m);
  bad.time.intervals[0].start = '1940-02-31';
  assert.equal(evaluate('era5_t2m', {}, bad).status, 'unresolved');
  for (const patch of [{support_type:'not-a-real-kind'}, {evidence_ids:[]}, {evidence_ids:null}, {evidence_ids:['']},
    {curation_reviewed_on:'2026-02-30'}, {time_step:''}, {time_step:'every_42_minutes'}, {access_requirement:null}, {access_requirement:'definitely_free'}]) {
    assert.equal(evaluate('era5_t2m', {}, {...rules.era5_t2m,...patch}).status,'unresolved');
  }
});
test('station products need station/element checks even inside their country', () => {
  for (const id of ['usgs_streamflow', 'ghcn_daily', 'noaa_coops_water_level']) {
    assert.equal(evaluate(id).status, 'unresolved');
    assert.equal(evaluate(id, {lat:35.7, lon:51.4}).status, 'unresolved');
    assert.match(evaluate(id).temporal, /station/);
  }
});
test('land masks never become affirmative site coverage', () => {
  const ocean = evaluate('chirps_v3_daily_rnl', {lat:0, lon:-140});
  assert.equal(ocean.status, 'unresolved');
  assert.match(ocean.label, /Check/);
  assert.match(ocean.reasons.join(' '), /check the provider land mask/);
  assert.match(ocean.reasons.join(' '), /not a no-land or no-data finding/);
  const offshore = evaluate('chirps_v3_daily_rnl', {lat:37, lon:-75, radiusKm:100});
  assert.equal(offshore.landCheck.nearCoast,true);
  assert.equal(offshore.label,'Check land mask at point');
  assert.match(offshore.reasons[0],/100 km.*may be offshore/);
  assert.equal(evaluate('era5_t2m', {lat:37, lon:-75, radiusKm:100}).label,'Dates and area fit');
});
test('CHIRPS versions use different nominal latitude limits with inclusive edges', () => {
  assert.equal(evaluate('chirps_v2_daily', {lat:55}).status, 'excluded');
  assert.equal(evaluate('chirps_v3_daily_rnl', {lat:55}).status, 'possible');
  assert.equal(evaluate('chirps_v3_daily_rnl', {lat:60}).status, 'possible');
  assert.equal(evaluate('chirps_v3_daily_rnl', {lat:60.0001}).status, 'excluded');
  assert.equal(evaluate('chirps_v3_daily_rnl', {lat:-60.0001}).status, 'excluded');
});
test('CHIRPS sat official readme settles its 1998 start', () => {
  assert.equal(evaluate('chirps_v3_daily_sat', {start:'1999-01-01', end:'1999-12-31'}).status, 'possible');
  assert.equal(evaluate('chirps_v3_daily_sat', {start:'2000-12-31', end:'2001-01-01'}).status, 'possible');
  assert.equal(evaluate('chirps_v3_daily_sat', {start:'1997-01-01', end:'1997-12-31'}).status, 'excluded');
  assert.equal(evaluate('chirps_v3_daily_sat', {start:'2001-01-01', end:'2001-12-31'}).status, 'possible');
});
test('SPEI conflicting outer years and frozen endpoint are handled separately', () => {
  for (const year of [1982,2021]) assert.equal(evaluate('spei_gd_v1', {start:`${year}-01-01`,end:`${year}-12-31`}).status,'unresolved');
  assert.equal(evaluate('spei_gd_v1', {start:'1981-01-01',end:'1981-12-31'}).status,'excluded');
  assert.equal(evaluate('spei_gd_v1', {start:'2022-01-01',end:'2022-12-31'}).status,'excluded');
  assert.equal(evaluate('spei_gd_v1', {start:'1990-01-01',end:'1990-12-31'}).status,'possible');
});
test('event archives do not become continuous coverage or no-event evidence', () => {
  const flood = evaluate('gfd_modis_v1', {start:'2012-01-01',end:'2012-12-31'});
  assert.equal(flood.status,'event');
  assert.match(flood.reasons.join(' '), /not evidence.*dry/);
  assert.equal(evaluate('gfd_modis_v1').status,'excluded');
  assert.equal(evaluate('nasa_coolr').status,'event');
  assert.equal(evaluate('cems_rapid_mapping').status,'event');
});
test('DFO report dates stay uncertain past the stated period and Storm Events horizons remain dated',()=>{
  const day=(id,date)=>evaluate(id,{start:date,end:date});
  assert.equal(day('dfo_event_archive','2023-12-31').status,'event');
  for(const d of ['2024-01-01','2024-01-09']){
    const r=day('dfo_event_archive',d);
    assert.equal(r.status,'unresolved');assert.equal(r.label,'Check documented dates');
  }
  assert.equal(day('dfo_event_archive','2024-01-10').status,'excluded');
  for(const type of ['hail','thunderstorm_wind','tornado']){
    const id='ncei_storm_events_'+type, last=type==='tornado'?'2026-08-27':'2026-08-31';
    const on=day(id,last),after=day(id,type==='tornado'?'2026-08-28':'2026-09-01');
    assert.equal(on.status,'event');assert.equal(after.confirmedThrough,last);
    assert.equal(on.temporalSegments[0].kind,'documented');
    assert.equal(after.status,'event');assert.ok(after.notices.includes('Check recent files'));
    assert.equal(after.temporalSegments[0].kind,'unchecked');
  }
});
test('the latest complete NLDAS UTC day precedes the final listed hourly timestamp',()=>{
  const o=evaluate('nldas2_hourly_forcing_precip',{start:'2026-12-22',end:'2026-12-23'});
  assert.equal(o.confirmedThrough,'2026-12-22');
  assert.deepEqual(o.temporalSegments.map(s=>[s.kind,s.end]),[['documented','2026-12-22'],['unchecked','2026-12-23']]);
  assert.match(o.notices.join(' '),/12 of 24 hourly Rainf/);
  const earlier=evaluate('nldas2_hourly_forcing_precip',{start:'2026-12-22',end:'2026-12-22'});
  assert.deepEqual(earlier.temporalQualifications,[]);
});
test('a climate-state map does not use daily observation overlap', () => {
  assert.equal(evaluate('fathom_gfm3', {start:'1850-01-01',end:'1850-12-31'}).status,'special');
  assert.match(evaluate('fathom_gfm3').temporal,/Choose a scenario/);
});
test('known-through dates are soft, while frozen versions have hard endpoints', () => {
  const grace='grace_jpl_mascon_cri_rl063_v04', previous=structuredClone(rules[grace]);
  previous.time.solution_calendar.pop();previous.time.known_through='2026-09-30';
  for (const [id,rule,month] of [['stage_iv',withHorizon('stage_iv','2026-09-30'),'10'],['stage_iv',rules.stage_iv,'12'],[grace,previous,'10'],[grace,rules[grace],'11']]) {
    const result = evaluate(id,{start:'2026-'+month+'-01',end:'2026-'+month+'-03'},rule);
    assert.equal(result.status,'unresolved',id);
    assert.match(result.reasons.join(' '),/last checked date|Newer files may exist/,id);
  }
  const october=evaluate(grace,{start:'2026-10-01',end:'2026-10-03'});
  assert.equal(october.status,'possible');
  assert.deepEqual(october.monthlySolutions,[{month:'2026-10',timestamp:'2026-10-16',samplingStart:null,samplingEnd:null}]);
  assert.match(october.reasons.join(' '),/no sampling bounds/);
  assert.equal(evaluate('esa_cci_sm_combined_v09_2',{start:'2025-01-01',end:'2025-01-02'}).status,'excluded');
  assert.equal(evaluate('isd_global_hourly',{start:'2025-08-25',end:'2025-08-26'}).status,'excluded');
});
test('partial nominal overlap is disclosed and never promises the full window', () => {
  const result=evaluate('era5_t2m',{start:'1930-01-01',end:'1950-12-31'});
  assert.equal(result.status,'possible');
  assert.equal(result.temporal,'Dates partly fit');
  assert.match(result.reasons.join(' '),/Other requested dates are outside/);
});
test('precise MODIS start dates exclude earlier months', () => {
  assert.equal(evaluate('mcd64a1',{start:'2000-01-01',end:'2000-02-01'}).status,'excluded');
  assert.equal(evaluate('mcd64a1',{start:'1999-01-01',end:'1999-12-31'}).status,'excluded');
});
test('acquisition and approximate orbit metadata do not promise valid pixels', () => {
  assert.equal(evaluate('swot_raster_d',{start:'2024-01-01',end:'2024-01-02'}).status,'unresolved');
  const polar=evaluate('swot_riversp_d',{lat:89,start:'2024-01-01',end:'2024-01-02'});
  assert.equal(polar.status,'excluded');
  assert.equal(polar.spatialRelation,'outside');
  assert.match(polar.reasons.join(' '),/prior river database/);
});
test('NH IMS rejects southern latitudes and records grid-specific start limitations', () => {
  assert.equal(evaluate('ims_snow_ice',{lat:-0.0001}).status,'excluded');
  assert.equal(evaluate('ims_snow_ice',{lat:0}).status,'possible');
  assert.equal(evaluate('ims_snow_ice',{lat:0}).label,'Dates and area fit');
  assert.equal(evaluate('ims_snow_ice',{start:'1997-02-04',end:'1997-02-04'}).status,'excluded');
  assert.match(evaluate('ims_snow_ice').reasons.join(' '),/finer grids start later/);
});
test('antimeridian envelopes and equivalent meridian endpoints behave consistently', () => {
  const rule=structuredClone(rules.era5_t2m);
  rule.domain={kind:'envelope',bounds:[170,-20,-170,20],hard_bounds:true};
  for (const lon of [170,179.9,180,-180,-179.9,-170]) assert.equal(evaluate('era5_t2m',{lat:0,lon},rule).status,'possible',String(lon));
  for (const lon of [0,169.9,-169.9]) assert.equal(evaluate('era5_t2m',{lat:0,lon},rule).status,'excluded',String(lon));
  rule.domain.bounds=[-180,-20,-170,20];
  assert.equal(evaluate('era5_t2m',{lat:0,lon:180},rule).status,'possible');
});
test('separate encoded time windows do not fill temporal gaps', () => {
  const rule=structuredClone(rules.era5_t2m);
  rule.time.intervals=[{start:'2000-01-01',end:'2000-12-31'},{start:'2010-01-01',end:'2010-12-31'}];
  assert.equal(evaluate('era5_t2m',{start:'2005-01-01',end:'2005-12-31'},rule).status,'excluded');
  assert.equal(evaluate('era5_t2m',{start:'2000-01-01',end:'2010-12-31'},rule).temporal,'Dates partly fit');
});
test('the first reason explains exclusions or uncertainty before background context', () => {
  assert.match(evaluate('gfd_modis_v1').reasons[0], /selected dates do not overlap/);
  assert.equal(evaluate('chirps_v3_daily_sat',{start:'1999-01-01',end:'1999-01-03'}).status,'possible');
  assert.match(evaluate('gpm_imerg_final_v07b',{start:'1990-01-01',end:'2026-10-03'}).reasons[0], /Documented date overlap: 1998-01-01 to 2025-09-30/);
  assert.match(evaluate('chirps_v3_daily_sat',{lat:80,start:'1999-01-01',end:'1999-01-03'}).reasons[0], /outside the documented/);
});
test('rule evaluation is deterministic, does not mutate inputs, and always returns traceable results', () => {
  const before=JSON.stringify(rules);
  for (const lat of [-90,-65,-50,0,38.9,60,90]) for (const lon of [-180,-77.04,0,179.99,180]) {
    for (const year of [1800,1900,1982,1999,2012,2020,2025]) {
      const results=screen.evaluateAll(catalog.products,rules,{lat,lon,start:`${year}-01-01`,end:`${year}-12-31`});
      assert.equal(results.length,catalog.products.length);
      for (const result of results) {
        assert.ok(['possible','excluded','unresolved','event','special'].includes(result.status));
        assert.ok(result.productId && result.label && result.spatial && result.temporal && result.reasons.length);
        assert.ok(!/confirmed|suitable|retrieved/i.test(result.label));
      }
    }
  }
  assert.equal(JSON.stringify(rules),before);
});
test('area screening accepts geometry without point coordinates and returns all52 relationships',()=>{
  const query={mode:'area',geometry:geometry.rectangle(-10,55,10,65),bufferKm:0,start:'2020-01-01',end:'2020-12-31'};
  assert.deepEqual(screen.validate(query),[]);
  const results=screen.evaluateAll(catalog.products,rules,query);assert.equal(results.length,catalog.products.length);
  assert.ok(results.every(result=>['within','partial','outside','unknown','near'].includes(result.spatialRelation)));
  const chirps=results.find(result=>result.productId==='chirps_v3_daily_rnl');
  assert.equal(chirps.status,'possible');assert.equal(chirps.spatialRelation,'partial');assert.match(chirps.reasons[0],/Only part/);
  assert.equal(results.find(result=>result.productId==='chirps_v2_daily').status,'excluded');
  assert.equal(results.find(result=>result.productId==='ghcn_daily').spatialRelation,'within');
});
test('area buffer cannot change catalog-domain eligibility or erase a partial overlap',()=>{
  const query={mode:'area',geometry:geometry.rectangle(0,61,10,65),bufferKm:1000,start:'2020-01-01',end:'2020-12-31'};
  const result=screen.evaluate(products.chirps_v3_daily_rnl,rules.chirps_v3_daily_rnl,query);
  assert.equal(result.status,'excluded');assert.equal(result.spatialRelation,'outside');
  assert.match(result.reasons.join(' '),/project is outside/);
});
test('area temporal conflict and scenario distinctions remain intact',()=>{
  const query={mode:'area',geometry:geometry.rectangle(-10,0,10,10),bufferKm:0,start:'1999-01-01',end:'1999-12-31'};
  assert.equal(screen.evaluate(products.chirps_v3_daily_sat,rules.chirps_v3_daily_sat,query).status,'possible');
  assert.equal(screen.evaluate(products.fathom_gfm3,rules.fathom_gfm3,query).status,'special');
  assert.equal(screen.evaluateAll(catalog.products,rules,{...query,geometry:{type:'Polygon',coordinates:[]}}).every(r=>r.status==='unresolved'),true);
});

test('retained grid horizons warn about access and never become hard dataset endpoints',()=>{
  const index=read('grid-access-index.json');
  for(const id of ['chirps_v2_daily','chirps_v3_daily_rnl','chirps_v3_daily_sat','gpcc_monthly_v2025']){
    const snapshot=screen.deriveIndexSnapshot(index,id);
    const earlier=structuredClone(rules[id]);
    earlier.time.known_through=id.startsWith('chirps_')?'2026-10-31':'2026-08-31';
    earlier.time.index_snapshot={...snapshot,checked_on:'2026-11-14',last_file_end:earlier.time.known_through};
    const old=screen.evaluate(products[id],earlier,{...base,start:'2026-11-01',end:'2026-11-13'},'2026-11-14');
    assert.equal(old.status,'unresolved',id);assert.equal(old.label,'Check recent files',id);
    const dated=evaluate(id,{start:snapshot.last_file_end,end:snapshot.last_file_end});
    assert.equal(dated.status,'possible',id);
    const r=screen.evaluate(products[id],rules[id],{...base,start:'2026-12-01',end:'2026-12-13'},'2026-12-26');
    assert.equal(r.status,'unresolved',id);assert.equal(r.label,'Check recent files',id);
    assert.match(r.reasons[0],/Files were listed/);assert.ok(r.reasons[0].includes(snapshot.last_file_end));assert.ok(r.reasons[0].includes(snapshot.checked_on));assert.match(r.reasons[0],/Newer files may exist/);
    assert.ok(snapshot.source_urls.every(url=>url.startsWith('https://')));
  }
  assert.equal(evaluate('esa_cci_sm_combined_v09_2',{start:'2025-01-01',end:'2025-01-02'}).status,'excluded');
});

test('build-derived rules and direct Node source rules produce identical snapshot screening',()=>{
  const code="import json,build; original=build.load('screening.json'); before=json.dumps(original,sort_keys=True); derived=build.derive_screening_index_metadata(original,build.load('grid-access-index.json')); assert before==json.dumps(original,sort_keys=True); assert all(build.rule_is_valid(v) for v in derived['rules'].values()); print(json.dumps({k:v for k,v in derived['rules'].items() if v['time'].get('index_reference')}))";
  const result=cp.spawnSync('python',['-B','-X','utf8','-c',code],{cwd:path.join(__dirname,'..'),encoding:'utf8'});assert.equal(result.status,0,result.stderr);const derived=JSON.parse(result.stdout),index=read('grid-access-index.json');
  for(const[id,rule]of Object.entries(derived)){
    assert.deepEqual(rule.time.index_snapshot,screen.deriveIndexSnapshot(index,id));
    for(const period of [{start:'1999-01-01',end:'1999-12-31'},{start:'2020-01-01',end:'2020-12-31'},{start:'2026-11-01',end:'2026-11-13'}]){
      assert.deepEqual(screen.evaluate(products[id],rule,{...base,...period},'2026-11-14'),screen.evaluate(products[id],rules[id],{...base,...period},'2026-11-14'));
    }
  }
  const updated=structuredClone(derived.chirps_v2_daily);updated.time.known_through='2026-11-30';updated.time.index_snapshot.last_file_end='2026-11-30';
  assert.equal(screen.evaluate(products.chirps_v2_daily,updated,{...base,start:'2026-11-01',end:'2026-11-13'},'2026-11-14').status,'possible');
});

test('unavailable or malformed file-index evidence fails conservatively in browser and builder',()=>{
  const context={SiteGeometry:geometry,URL,Date};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/screening.js'),'utf8'),context);
  const r=context.SiteScreening.evaluate(products.chirps_v2_daily,rules.chirps_v2_daily,base,'2026-11-14');assert.equal(r.label,'Check land mask');assert.match(r.reasons.join(' '),/unavailable or invalid/);
  const index=read('grid-access-index.json');for(const patch of [{files:[]},{listingChecks:[]},{listingChecks:[null]},{listingChecks:[{metadataCheckedAt:123,url:'https://example.org'}]}]){
    const bad=structuredClone(index);Object.assign(bad.products.chirps_v2_daily,patch);assert.equal(screen.deriveIndexSnapshot(bad,'chirps_v2_daily'),null);
  }
  for(const patch of [{publication_policy:null},{publication_policy:{kind:'invented',checked_on:'2026-11-14',source_urls:['https://example.org']}},{access_route_end:'2016-02-30'},{known_through:''},{index_reference:'unreviewed'}]){
    const bad=structuredClone(rules.era5_t2m);Object.assign(bad.time,patch);assert.match(evaluate('era5_t2m',{},bad).reasons[0],/missing or invalid/);
  }
  const wrong=structuredClone(rules.chirps_v2_daily);wrong.time.index_reference='gpcc_monthly_v2025';assert.match(evaluate('chirps_v2_daily',{},wrong).reasons[0],/missing or invalid/);
  const code="import build; s=build.load('screening.json'); i=build.load('grid-access-index.json'); i['products']['chirps_v2_daily']['listingChecks']=[]\ntry: build.derive_screening_index_metadata(s,i)\nexcept ValueError: print('rejected')\nelse: raise AssertionError('invalid index accepted')";
  const result=cp.spawnSync('python',['-B','-X','utf8','-c',code],{cwd:path.join(__dirname,'..'),encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/rejected/);
});

test('GFED4 pinned ORNL route ends 2016 without excluding documented later producer extensions',()=>{
  assert.equal(evaluate('gfed4_1s_legacy',{start:'2014-01-01',end:'2014-12-31'}).status,'possible');
  const r=evaluate('gfed4_1s_legacy',{start:'2020-01-01',end:'2020-12-31'});assert.equal(r.status,'unresolved');assert.equal(r.label,'Check recent files');assert.match(r.reasons[0],/2016-12-31/);assert.match(r.reasons[0],/2025/);assert.match(r.reasons[0],/active-fire/);assert.match(r.reasons[0],/not excluded/);assert.equal(rules.gfed4_1s_legacy.time.intervals[0].end,null);
});

test('CHIRPS sat earlier files and current readme settle the older documentation conflict',()=>{
  for(const period of [{start:'1999-01-01',end:'1999-12-31'},{start:'2000-06-01',end:'2000-06-30'}]) assert.equal(evaluate('chirps_v3_daily_sat',period).status,'possible');
  assert.equal(evaluate('chirps_v3_daily_sat',{start:'1997-01-01',end:'1997-12-31'}).status,'excluded');
  assert.equal(rules.chirps_v3_daily_sat.time.uncertain_windows.length,0);
});

test('ERA5 publication delay and provisional status use reproducible UTC dates without exclusion',()=>{
  for(const id of ['era5_t2m','era5_t2m_interval_extrema','era5_wind10','era5_gust10']){
    for(const day of ['2026-11-09','2026-11-13']){const r=screen.evaluate(products[id],rules[id],{...base,start:day,end:day},'2026-11-14');assert.equal(r.status,'unresolved');assert.equal(r.label,'Check recent files');assert.match(r.reasons[0],/about five days/);}
    const recent=screen.evaluate(products[id],rules[id],{...base,start:'2026-10-01',end:'2026-10-02'},'2026-11-14');assert.equal(recent.label,'Check recent files');assert.match(recent.reasons[0],/ERA5T can be preliminary/);
    const old=screen.evaluate(products[id],rules[id],{...base,start:'2026-06-01',end:'2026-06-02'},'2026-11-14');assert.equal(old.status,'possible');
  }
});

test('MERRA-2 monthly release guidance handles month/year transitions and remains soft',()=>{
  const id='merra2_wind10';
  const noListing={...rules[id],time:{...rules[id].time,known_through:null}};
  for(const[today,start,end,expected]of[['2026-11-14','2026-10-01','2026-10-31','unresolved'],['2026-11-22','2026-10-01','2026-10-31','possible'],['2026-11-22','2026-11-01','2026-11-02','unresolved'],['2026-01-15','2025-12-01','2025-12-31','unresolved'],['2024-03-14','2024-02-01','2024-02-29','unresolved']]){
    const r=screen.evaluate(products[id],noListing,{...base,start,end},today);assert.equal(r.status,expected,today);if(expected==='unresolved'){assert.equal(r.label,'Check recent files');assert.match(r.reasons[0],/three weeks after month end/);}
  }
  const actual=screen.evaluate(products[id],withHorizon(id,'2026-10-01'),{...base,start:'2026-10-10',end:'2026-10-15'},'2026-11-24');
  assert.equal(actual.confirmedThrough,'2026-10-01');assert.equal(actual.label,'Check recent files');
});

test('MCD64A1 uses its monthly publication guidance when there is no verified file endpoint',()=>{
  const id='mcd64a1';
  const noListing={...rules[id],time:{...rules[id].time,known_through:null}};
  for(const [today,start,end] of [['2026-11-14','2026-11-11','2026-11-13'],['2026-11-14','2026-10-20','2026-11-02'],['2026-01-01','2026-01-01','2026-01-01'],['2024-02-29','2024-02-01','2024-02-29']]){
    const r=screen.evaluate(products[id],noListing,{...base,start,end},today);
    assert.equal(r.status,'unresolved');assert.equal(r.label,start<=r.confirmedThrough?'Latest dates unchecked':'Check recent files');assert.ok(r.confirmedThrough<end);assert.match(r.reasons.join(' '),/current monthly burned-area product/);
  }
  for(const [today,start,end]of [['2026-11-14','2026-09-01','2026-09-30'],['2026-01-01','2025-12-01','2025-12-31'],['2024-03-01','2024-02-01','2024-02-29']]){
    const r=screen.evaluate(products[id],noListing,{...base,start,end},today);
    assert.equal(r.status,'possible');assert.match(r.reasons.join(' '),/data presence has not been checked/);
  }
  assert.equal(screen.evaluate(products[id],rules[id],{...base,start:'1999-01-01',end:'1999-01-02'},'2026-11-14').status,'excluded');
  const later=screen.evaluate(products[id],withHorizon(id,'2026-09-30'),{...base,start:'2026-10-01',end:'2026-10-31'},'2026-11-14');
  assert.equal(later.status,'unresolved');assert.equal(later.label,'Check recent files');assert.equal(later.temporal,'Recent dates need checking');
  assert.match(later.reasons.join(' '),/last checked date/);
  assert.equal(rules[id].time.intervals[0].end,null);
});

test('a verified burned-area endpoint produces one current-file warning and matches the date bar',()=>{
  const id='mcd64a1',run=(start,end)=>screen.evaluate(products[id],withHorizon(id,'2026-09-30'),{...base,start,end},'2026-11-30');
  for(const [start,end,warning,kinds] of [
    ['2026-10-15','2026-11-15',/^All 32 requested days are after the checked date 2026-09-30/,['unchecked']],
    ['2026-10-01','2026-10-01',/^The requested day is after the checked date 2026-09-30/,['unchecked']],
    ['2026-09-30','2026-10-01',/The last requested day needs checking\./,['documented','unchecked']],
    ['2026-09-29','2026-10-02',/The last 2 requested days need checking\./,['documented','unchecked']]
  ]){
    const r=run(start,end),warnings=r.reasons.filter(reason=>/current-file check|requested days? need/.test(reason));
    assert.equal(r.confirmedThrough,'2026-09-30');assert.equal(warnings.length,1);assert.match(warnings[0],warning);
    assert.doesNotMatch(r.reasons.join(' '),/publication-policy estimate/);
    assert.deepEqual(r.temporalSegments.map(s=>s.kind),kinds);
  }
  const checked=run('2026-09-30','2026-09-30');assert.equal(checked.status,'possible');assert.equal(checked.temporalSegments[0].kind,'documented');
});

test('partial nominal area/time support receives a distinct label without changing the status enum',()=>{
  const time=evaluate('era5_t2m',{start:'1930-01-01',end:'1950-12-31'});assert.equal(time.status,'possible');assert.equal(time.label,'Part of dates fit');
  const area=screen.evaluate(products.chirps_v3_daily_rnl,rules.chirps_v3_daily_rnl,{mode:'area',geometry:geometry.rectangle(-10,55,10,65),bufferKm:0,start:'2020-01-01',end:'2020-12-31'});assert.equal(area.status,'possible');assert.equal(area.label,'Part of area fits');
});
test('partial UTC boundary dates keep their actual NLDAS and TRMM interval qualifications',()=>{
  for(const [id,day,pattern,interior] of [
    ['nldas2_hourly_forcing_precip','1979-01-01',/13:00 UTC.*12 of the 24 hourly Rainf/,'1979-01-02'],
    ['trmm_3b42_v7','1997-12-31',/22:30 UTC.*last 90 minutes/,'1998-01-01'],
    ['trmm_3b42_v7','2019-12-31',/22:30 UTC.*final 90 minutes/,'2019-12-30']
  ]){
    const boundary=evaluate(id,{start:day,end:day});
    assert.notEqual(boundary.status,'excluded');
    assert.match(boundary.temporalQualifications.join(' '),pattern);
    assert.deepEqual(evaluate(id,{start:interior,end:interior}).temporalQualifications,[]);
  }
});
