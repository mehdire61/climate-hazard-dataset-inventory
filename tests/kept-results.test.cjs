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

test('Rhine handoff distinguishes daily allocation, common forcing and sensor inputs',()=>{
  const products=['chirps_v3_daily_sat','chirps_v3_daily_rnl','era5_single_level_water_balance','era5_land_water_balance','smap_l3_enhanced_surface_moisture','smap_l4_surface_rootzone_moisture'];
  const forIds=ids=>kept.sharedInputs(ids.map(productId=>({productId})));
  const notes=forIds(products);
  for(const phrase of ['five-day rainfall total','daily partitioning','gap filling','atmospheric forcing','radiometer','not been established'])
    assert.ok(notes.some(note=>note.includes(phrase)),phrase);
  assert.deepEqual(forIds(products.toReversed()),notes);
  assert.ok(!forIds(products.slice(0,4)).join(' ').includes('not been established'));
  assert.equal(forIds(['openet_ensemble_monthly_v2','prism_conus_daily_ppt']).length,1);
  assert.match(forIds(['openet_ensemble_monthly_v2','prism_conus_daily_ppt'])[0],/not been established/);
});

test('documented product pairs resolve to their own input note',()=>{
  const catalog=new Set(require('../data/catalog.json').products.map(p=>p.product_id));
  const pairs=[
    ['spei_gd_v1','era5_land_water_balance'],['nrcs_snotel_daily_swe','nohrsc_snodas_daily_swe'],
    ['prism_conus_daily_ppt','gridmet_daily_precipitation'],['gridmet_daily_precipitation','nldas2_hourly_forcing_precip'],
    ['gridmet_daily_precipitation','openet_ensemble_monthly_v2'],['noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot'],
    ['gesla3','gesla41'],['psmsl_rlr','noaa_coops_water_level'],['swot_raster_d','swot_riversp_d'],
    ['dfo_event_archive','gfd_modis_v1'],['ibtracs_v04r01','hurdat2'],['mrms_radaronly_qpe','mrms_multisensor_qpe'],
    ['isd_global_hourly','ghcn_daily'],['ghcnh_hourly','isd_global_hourly'],['grdc_discharge','gsim_indices'],
    ['modis_active_fire_standard','mcd64a1'],['gfed_5_1','gfed4_1s_legacy'],['ncei_storm_events_hail','ncei_storm_events_tornado']
  ];
  for(const pair of pairs){
    assert.ok(pair.every(id=>catalog.has(id)),pair.join(', '));
    const notes=kept.sharedInputs(pair.map(productId=>({productId})));
    assert.equal(notes.length,1);assert.doesNotMatch(notes[0],/not been established/);
  }
});

test('PRISM radar comparisons distinguish the Stage IV blend from the MRMS weighting input',()=>{
  const prism='prism_conus_daily_ppt', stage='stage_iv', radar='mrms_radaronly_qpe';
  const pairs=(...ids)=>kept.sharedInputs(ids.map(productId=>({productId})));
  const stageNotes=pairs(prism,stage), radarNotes=pairs(prism,radar);
  assert.equal(stageNotes.length,1);
  assert.match(stageNotes[0],/January 2002.*central and eastern U\.S\..*Stage IV.*station interpolation.*0 to 1/);
  assert.equal(radarNotes.length,1);
  assert.match(radarNotes[0],/July 2020.*central and eastern U\.S\..*24-hour radar-only MRMS.*12 UTC to 12 UTC.*Stage II Unbiased.*weight assigned to Stage IV/);
  const combined=pairs(radar,stage,prism,'unmapped-product');
  for(const note of [...stageNotes,...radarNotes])assert.ok(combined.includes(note));
  assert.ok(combined.some(note=>/not been established/.test(note)));
  assert.ok(!pairs(prism,'mrms_multisensor_qpe').includes(radarNotes[0]));
});

test('the PRISM catalog record links its regional radar lineage to the provider method',()=>{
  const prism=require('../data/catalog.json').products.find(p=>p.product_id==='prism_conus_daily_ppt');
  const origins=require('../data/discovery.json').records[prism.product_id].origin;
  const sources=require('../data/sources.json').filter(s=>prism.evidence_ids.includes(s.evidence_id));
  assert.deepEqual(new Set(origins),new Set(['ground','radar','model']));
  assert.match(prism.dependence_notes,/January 2002.*central and eastern U\.S\..*Stage IV/);
  assert.match(prism.dependence_notes,/July 2020.*radar-only MRMS.*Stage II Unbiased.*weight/);
  assert.ok(sources.some(s=>s.url==='https://prism.oregonstate.edu/documents/PRISM_datasets.pdf#page=12'));
});

test('repeat observations identify station and datums without matching a directory or another gauge',()=>{
  const record=(id,datum,kind='Station observations')=>({...item,kind,facts:[['Station ID',id],['Station','The Battery'],['Datum',datum]]});
  const msl=record('8518750','MSL','Saved observation example'),mllw=record('8518750','MLLW');
  assert.match(kept.sharedInputs([msl,mllw])[0],/same station and product.*8518750.*MSL and MLLW/);
  assert.deepEqual(kept.sharedInputs([msl,record('other','MSL'),record('8518750','MSL','Station directory')]),[]);
  assert.deepEqual(kept.sharedInputs([item,item]),[]);
});

test('legacy observation cards explain the actual provider fields and preserve the stored facts',()=>{
  const rows=[['QC flags','0'],['Trace','0'],['Presumed zero','0'],['Multi-day reports','1'],['H-flagged zero with unknown amount','0'],['Time convention','GMT / UTC']];
  assert.deepEqual(kept.observationFacts(product,rows),[['Time convention','UTC']]);
  assert.equal(rows.at(-1)[1],'GMT / UTC');
  const snow=Object.fromEntries(kept.observationFacts('ghcn_daily',[...rows,['Series ID','SNOW']]));
  assert.equal(snow['Multi-day reports'],'1');assert.equal(snow['Rows with a GHCN quality flag'],'0');assert.equal(snow['H-flagged zero with unknown amount'],undefined);
  const guide=(productId,fields)=>kept.flagGuide({productId,facts:Object.entries(fields)}).text;
  const flags={'Sampling product':'water_level','Provider flag counts':'quality=v (480), dataFlags=1,0,0,0 (6)'};
  assert.match(guide(product,flags),/verified six-minute.*inferred/);
  assert.match(guide(product,{...flags,'Provider flag counts':'quality=p (1), dataFlags=2,0,0,0 (1)'}),/one-second samples/);
  assert.doesNotMatch(guide(product,{...flags,'Sampling product':'hourly_height'}),/six-minute|flat/);
  assert.match(guide('ghcn_daily',{'Provider flag counts':'sourceFlag=X (2)','Peak flags':'{"observationTime":"2400"}'}),/DSI-3210.*reporting day/);
});
