const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../src/access.js'),G=require('../src/access-guide.js'),profiles=require('../data/access.json').profiles;
const query={mode:'point',lat:38.9,lon:-77.04,radiusKm:100,start:'2020-07-01',end:'2020-07-01'};
const guide=(id,opts={},platform='windows')=>G.forPlan(A.describe(id),A.prepare(id,query,opts),platform);
test('Direct file access leads to browser downloads with Python explicitly optional',()=>{
 const g=guide('chirps_v2_daily');assert.ok(g.direct);assert.match(g.result,/No Python or JSON/);assert.match(G.text(g,'project'),/Optional Python route/);
});
test('portable direct-file steps retain selected provider URLs, periods, transfer sizes and qualifications',()=>{
  const id='spei_gd_v2', dates={...query,start:'2021-12-31',end:'2022-01-02'};
  const plan=A.prepare(id,dates,{window:'30'});
  const saved=G.text(G.forPlan(A.describe(id),plan),'Three-day project spanning archive blocks');
  assert.deepEqual(plan.files.map(f=>f.name),['SPEI_30Day_2012_2021.zip','SPEI_30Day_2022_2025.zip']);
  for(const file of plan.files){
    assert(saved.includes(file.url));assert(saved.includes(file.start+' to '+file.end+' · '+G.fileSize(file)));
  }
  assert.match(saved,/2\.5 GB/);assert.match(saved,/985\.8 MB/);
  assert.match(saved,/bounded ranges/);assert.match(saved,/--confirm-transfer/);
  assert.doesNotMatch(saved,/Choose a file below|Download the Python script below|SPEI_90Day/);
  const grid=G.text(guide('chirps_v2_daily'),'grid');
  assert.match(grid,/Approx\. /);assert.match(grid,/https:\/\/[^\s]+\.nc/);
  assert.match(G.text(guide('cems_gfm'),'scene'),/Find matching provider files.*Save all/s);
  assert.doesNotMatch(G.text(guide('cems_gfm'),'scene'),/Earthdata|Choose a file below/);
});
test('Saved CMR instructions lead to the file-link manifest or a fresh provider search',()=>{
 for(const id of ['smap_l3_enhanced_surface_moisture','gpm_imerg_final_v07b']){
  const plan=A.prepare(id,query),g=G.forPlan(A.describe(id),plan);
  const saved=G.text(g,'Project with a saved metadata search');
  assert.match(g.steps[0],/Choose a file below/);
  assert.doesNotMatch(saved,/Choose a file below|No Python or JSON request file is needed for these links/);
  assert.ok(saved.includes(plan.manifestName));
  assert.match(saved,/files\[\]\.url/);
  assert.match(saved,/Find matching provider files/);
  assert.match(saved,/Save all … file links \+ manifest/);
  assert.match(saved,/fileListingComplete/);
 }
 assert.doesNotMatch(G.text(guide('chirps_v2_daily'),'project'),/Find matching provider files/);
});
test('The saved ESA CCI guide identifies the direct GET URLs in its exported daily request JSON',()=>{
 const id='esa_cci_sm_combined_v09_2',dates={...query,end:'2020-07-03'};
 const plan=A.prepare(id,dates),g=G.forPlan(A.describe(id),plan);
 const details=plan.artifacts.find(a=>a.role==='request'&&a.name.endsWith('.json'));
 const saved=G.text(g,'Three-day project');
 const {requests}=JSON.parse(details.text);
 assert.deepEqual(requests.map(r=>r.date),['2020-07-01','2020-07-02','2020-07-03']);
 assert.ok(requests.every(r=>r.method==='GET'&&r.url.endsWith('.nc')));
 assert.ok(saved.includes(details.name));
 assert.match(saved,/Save request details \(JSON\)/);
 assert.match(saved,/requests\[\]\.url/);
 assert.match(saved,/whole daily NetCDF/);
 assert.ok(saved.includes(g.scriptName));
 assert.doesNotMatch(G.text(guide('gesla41'),'project'),/whole daily NetCDF/);
});
test('portable guides carry the interval convention, known daily gaps and partial station periods',()=>{
 for(const [id,start,end,extra,options,expected] of [
  ['nldas2_hourly_forcing_precip','1979-01-01','1979-01-02',{},{},/12 of the 24 hourly Rainf/],
  ['nohrsc_snodas_daily_swe','2005-07-30','2005-08-03',{},{},/2005-07-31 excluded/],
  ['nrcs_snotel_daily_swe','1985-09-30','1985-10-01',{lat:45.04315,lon:-116.13253},{stationTriplet:'370:ID:SNTL'},/outside this station’s listed operating dates/]]){
  const q={...query,...extra,start,end},plan=A.prepare(id,q,options);
  assert.deepEqual(plan.errors,[]);
  const text=G.text(G.forPlan(A.describe(id,q),plan),'Project');
  assert.match(text,expected);assert.ok(text.includes(profiles[id].temporalDelivery));
 }
});
test('CDS supplies prerequisites, exact self-contained script commands and expected output',()=>{
 const g=guide('era5_t2m'),requirements=g.requirements.join(' ');
 assert.match(requirements,/CDS account/);assert.match(requirements,/accept(?:ed|ance of the dataset) terms/);assert.match(requirements,/local CDS personal access token/);assert.match(g.scriptResult,/era5_t2m_data/);
 assert.deepEqual(g.commands.map(c=>c.text),['py -3 --version','py -3 -m pip install "cdsapi>=0.7.7"','py -3 era5_t2m_request.py']);
 assert.equal(g.requiresTransferChoice,true);assert.equal(g.confirmAllCommand.text,'py -3 era5_t2m_request.py --execute --confirm-transfer');assert.match(g.confirmationCommand.text,/--request 1 --confirm-transfer$/);
 assert.ok(g.links.some(l=>l.url.includes('how-to-api')));
 const land=guide('era5_land_water_balance');
 assert.match(land.requirements.join(' '),/accepted terms for ERA5-Land/);
 assert.ok(land.links.some(l=>l.url.endsWith('reanalysis-era5-land?tab=download')));
});
test('Public request commands match their executable flags, downloaded names and output folders',()=>{
 for(const id of ['gesla41','esa_cci_sm_combined_v09_2','ims_snow_ice','nasa_coolr']){
  const opts=id==='ims_snow_ice'?{grid:'4km',minorVersion:'1.3'}:{};
  const plan=A.prepare(id,query,opts),g=G.forPlan(A.describe(id),plan,'path');
  assert.deepEqual(plan.errors,[]);
  if(g.requiresTransferChoice){assert.equal(g.confirmAllCommand.text,'python '+g.scriptName+' --download --confirm-transfer');assert.equal(g.commands.at(-1).text,'python '+g.scriptName);}
  else assert.equal(g.commands.at(-1).text,'python '+g.scriptName+' --download');
  const script=plan.artifacts.find(a=>a.name===g.scriptName);assert.ok(script.text.includes('--download'));assert.ok(g.scriptResult.includes(id==='nasa_coolr'?'coolr_provider_features':id+'_provider_files'));
  assert.equal(g.remainingChoices.length,0);assert.ok(!plan.artifacts.find(a=>a.role==='instructions').text.includes('Still to select'));
 }
});
test('MRMS retains file discovery and offers a bounded payload download command',()=>{
 const id='mrms_mesh',dates={...query,start:'2020-10-14',end:'2020-10-14'},g=G.forPlan(A.describe(id),A.prepare(id,dates),'windows');assert.match(g.scriptResult,/mrms_mesh_file-links\.html/);assert.match(g.scriptResult,/--execute only lists files/);assert.ok(g.commands.some(c=>/--execute$/.test(c.text)));assert.match(g.commands.at(-1).text,/--download --file 1$/);
 assert.match(g.transferNote,/no large batch starts by default/);assert.match(g.confirmationCommand.text,/--file 1 --confirm-transfer$/);
});
test('Portal routes have provider actions, remaining selections and no fabricated execution command',()=>{
 for(const p of Object.values(profiles).filter(p=>p.kind==='external')){
  const g=G.forPlan(p,{artifacts:[],errors:[]});assert.ok(g.external);assert.ok(g.steps.length);assert.equal(g.commands.length,0);assert.ok(g.remainingChoices.length);assert.match(g.providerUrl,/^https:/);
 }
 const g=guide('fathom_gfm3');assert.match(g.steps.join(' '),/not a provider submission format/);
});
test('Invalid choices cannot receive executable instructions; OS variants use correct launchers',()=>{
 assert.equal(guide('ims_snow_ice'),null);assert.equal(guide('spei_gd_v1'),null);
 assert.equal(guide('era5_t2m',{},'unix').confirmAllCommand.text,'python3 era5_t2m_request.py --execute --confirm-transfer');
 assert.throws(()=>guide('era5_t2m',{},'arbitrary-shell'),/supported/);
});
