const test=require('node:test'),assert=require('node:assert/strict');
global.SiteGeometry=require('../src/geometry.js');
global.SiteScreening=require('../src/screening.js');
const kept=require('../src/kept-results.js'),state=require('../src/project-state.js'),areas=require('../src/areas.js');
const query={mode:'point',lat:40.7,lon:-74,radiusKm:25,start:'2012-10-29',end:'2012-10-30'};
const product='noaa_coops_water_level',base={schema:'climate-inventory-project/1',query,selectedId:product,hazard:'flood'};
const item={schema:kept.schema,productId:product,productName:'NOAA water levels',edition:'CO-OPS',build:'v0.3',keptAt:'2026-11-25T10:00:00Z',kind:'Station observations',note:'The Battery',scope:kept.footprint(query),facts:[['Datum','MSL']],sources:['https://api.tidesandcurrents.noaa.gov/']};
test('two historical datums survive a project file and cannot enter the input-only link',async()=>{
  const text=state.serialize({...base,keptResults:[item,{...item,facts:[['Datum','MLLW']]}]});
  assert.deepEqual((await state.openFile(text,[product],['flood'])).keptResults.map(x=>x.facts[0][1]),['MSL','MLLW']);
  assert.equal((await state.openLink(text,[product],['flood'])).keptResults,undefined);
  assert(!decodeURIComponent(state.fragment(JSON.parse(text))).includes('keptResults'));
  assert.equal((await state.openFile(state.serialize(base),[product],['flood'])).keptResults,undefined);
  for(const url of ['http://example.org/','https://example.org/?token=private','https://user:pw@example.org/'])assert.equal(kept.sourceUrl(url),'');
});
test('a former Rhine footprint is hash checked even when reopened on a U.S. point',async()=>{
  const geometry=SiteGeometry.rectangle(7,47,9,49),hash=await areas.sha256(JSON.stringify(geometry));
  const scope=kept.footprint({...query,mode:'area',geometry,areaName:'Upper Rhine box',bufferKm:0},hash);
  const project={...base,keptFootprints:{[hash]:geometry},keptResults:[{...item,scope}]};
  const opened=await state.openFile(state.serialize(project),[product],['flood']);
  assert.deepEqual(opened.keptFootprints[hash],geometry);
  await assert.rejects(state.openFile(state.serialize({...project,keptFootprints:{}}),[product],['flood']),/boundary/);
});
test('Paris indeterminate rain survives an evidence summary, shared-input dependence stays explicit',()=>{
  const day='2026-07-01',series={label:'Daily precipitation',unit:'mm',key:'PRCP',cadenceMs:86400000,points:[{time:day,value:0,flags:{measurementFlag:'H'}}]};
  const f=Object.fromEntries(kept.observation({station:{id:'FRM00007156'},window:{start:day,end:day}},series,'ghcn_daily'));
  assert.equal(f['H-flagged zero with unknown amount'],'1');assert.equal(f['Highest quantified value'],undefined);assert.equal(f['Reported total'],undefined);
  assert.match(kept.sharedInputs(['chirps_v3_daily_sat','chirps_v3_daily_rnl'].map(productId=>({productId})))[0],/five-day rainfall total/);
  assert.match(kept.sharedInputs([{productId:'a'},{productId:'b'}])[0],/not been established/);
});
