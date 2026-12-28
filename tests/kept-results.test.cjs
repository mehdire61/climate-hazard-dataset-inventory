const test=require('node:test'),assert=require('node:assert/strict');
global.SiteGeometry=require('../src/geometry.js');
global.SiteScreening=require('../src/screening.js');
const kept=require('../src/kept-results.js'),state=require('../src/project-state.js'),areas=require('../src/areas.js');
const query={mode:'point',lat:40.7,lon:-74,radiusKm:25,start:'2012-10-29',end:'2012-10-30'};
const product='noaa_coops_water_level',base={schema:'climate-inventory-project/1',query,selectedId:product,hazard:'flood'};
const item={schema:kept.schema,productId:product,productName:'NOAA water levels',edition:'CO-OPS',build:'v0.3',keptAt:'2026-11-25T10:00:00Z',kind:'Station observations',note:'The Battery',scope:kept.footprint(query),facts:[['Datum','MSL']],sources:['https://api.tidesandcurrents.noaa.gov/']};
test('saved USGS areas display native and metric units once and distinguish zero from missing',()=>{
  const key='Project polygon area (unbuffered)';
  assert.equal(kept.displayArea(key,'20.411 mi²'),'20.411 mi² (52.9 km²)');
  assert.equal(kept.displayArea('Gauge drainage area (USGS)','1,200.1 mi²'),'1,200.1 mi² (3,110 km²)');
  assert.equal(kept.displayArea('Contributing area (USGS)','0 mi²'),'0 mi² (0 km²)');
  assert.equal(kept.displayArea('Note','3 mi²'),'3 mi²');
  for(const v of ['Unavailable','Not loaded yet','1,2 mi²','5 mi² (13 km²)','-1 mi²',undefined])assert.equal(kept.displayArea(key,v),v);
});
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

test('a verified historical boundary keeps its hashed representation across repeated saves, including the original active area',async()=>{
  const shape=SiteGeometry.rectangle(7,47,9,49);
  const raw={coordinates:shape.coordinates,type:shape.type};
  const hash=await areas.sha256(JSON.stringify(raw));
  const q={mode:'area',areaName:'Upper Rhine box',geometry:raw,bufferKm:0,start:query.start,end:query.end};
  const scope=kept.footprint(q,hash),open=p=>state.openFile(state.serialize(p),[product],['flood']);
  for(const current of [true,false]){
    const project={...base,...(current?{query:q}:{keptFootprints:{[hash]:raw}}),keptResults:[{...item,scope}]};
    const reopened=await open(await open(project));
    assert.equal(JSON.stringify(reopened.keptFootprints[hash]),JSON.stringify(raw));
    if(current)assert.deepEqual(reopened.query.geometry,shape);
    assert.equal(reopened.keptResults[0].scope.geometrySha256,hash);
    const changed=structuredClone(project);
    (current?changed.query.geometry:changed.keptFootprints[hash]).coordinates[0][1][0]=8;
    await assert.rejects(open(changed),/boundary.*SHA-256/);
  }
});

test('historical scope and kept time reject impossible calendar dates, distances and scalar coercion',async()=>{
  const open=record=>state.openFile(state.serialize({...base,keptResults:[record]}),[product],['flood']);
  for(const keptAt of [123,0,'1','2024-02-30T00:00:00Z',['2024-02-29T12:00:00Z']]){
    await assert.rejects(open({...item,keptAt}),/invalid kept result/);
  }
  for(const change of [{start:'0000-01-01'},{start:'2012-02-30'},{radiusKm:SiteGeometry.limits.maxRadiusKm+1}]){
    await assert.rejects(open({...item,scope:{...item.scope,...change}}),/invalid kept result/);
  }
  const area={mode:'area',areaName:'Historical area',boundaryId:'',start:query.start,end:query.end,bufferKm:0,geometrySha256:'a'.repeat(64)};
  for(const change of [{geometrySha256:[area.geometrySha256]},{bufferKm:SiteGeometry.limits.maxRadiusKm+1}]){
    assert.throws(()=>kept.validate({...item,scope:{...area,...change}},[product]),/invalid kept result/);
  }
  for(const keptAt of ['2024-02-29T23:59:59.123Z','2024-02-29T23:59:59-05:00']){
    const restored=await open({...item,keptAt});
    assert.equal(restored.keptResults[0].keptAt,keptAt);
  }
});
test('unavailable SHA-256 stops verification with recovery instructions, distinct from a mismatched digest',async t=>{
  const battery=require('../data/cases/battery.json');
  const geometry=SiteGeometry.rectangle(7,47,9,49),hash=await areas.sha256(JSON.stringify(geometry));
  const scope=kept.footprint({...query,mode:'area',geometry,bufferKm:0},hash);
  const boundary={...base,keptFootprints:{[hash]:geometry},keptResults:[{...item,scope}]};
  const open=doc=>kept.open(doc,doc.query,[product]);
  const mock=t.mock.method(areas,'sha256',async()=>null);
  const unavailable=/SHA-256 verification is unavailable.*127\.0\.0\.1.*HTTPS/;
  await assert.rejects(open(battery),unavailable);
  await assert.rejects(open(boundary),unavailable);
  mock.mock.mockImplementation(async()=>{throw Error('digest unavailable');});
  await assert.rejects(open(battery),unavailable);
  mock.mock.mockImplementation(async()=>'0'.repeat(64));
  await assert.rejects(open(battery),/does not match its SHA-256/);
  assert.deepEqual((await open({...base,keptResults:[item]})).keptResults,[item]);
});
test('Paris indeterminate rain survives an evidence summary, shared-input dependence stays explicit',()=>{
  const day='2026-07-01',series={label:'Daily precipitation',unit:'mm',key:'PRCP',cadenceMs:86400000,points:[{time:day,value:0,flags:{measurementFlag:'H'}}]};
  const f=Object.fromEntries(kept.observation({station:{id:'FRM00007156'},window:{start:day,end:day}},series,'ghcn_daily'));
  assert.equal(f['H-flagged zero with unknown amount'],'1');assert.equal(f['Highest quantified value'],undefined);assert.equal(f['Reported total'],undefined);
  assert.match(kept.sharedInputs(['chirps_v3_daily_sat','chirps_v3_daily_rnl'].map(productId=>({productId})))[0],/five-day rainfall total/);
  assert.match(kept.sharedInputs([{productId:'a'},{productId:'b'}])[0],/not been established/);
});

test('hourly maxima retain the first timestamp and flags, disclosing ties only when present',()=>{
  const sample={station:{id:'8638610'},window:{start:'2018-09-13',end:'2018-09-14'}};
  const first={time:'2018-09-13T17:00:00Z',value:1.017,flags:{dataFlags:'0,0'}};
  const later={time:'2018-09-14T05:00:00Z',value:1.017,flags:{dataFlags:'1,0'}};
  const summary=points=>Object.fromEntries(kept.observation(sample,{key:'hourly_height',unit:'m',cadenceMs:3600000,points},product));
  const fields=summary([later,first]);
  assert.equal(fields['Highest quantified value'],'1.017');
  assert.equal(fields['Peak observation time'],first.time);
  assert.deepEqual(JSON.parse(fields['Peak flags']),first.flags);
  assert.match(fields['Tied maximum'],/2 tied observations.*first/);
  assert.equal(summary([first])['Tied maximum'],undefined);
});

test('legacy empty GHCN search is qualified on display without replacing the recorded evidence',()=>{
  const item={productId:'ghcn_daily',kind:'Station directory',facts:[
    ['Directory','Completed search'],['Stations listed','0'],['Directory screening','No listed stations to check for your dates.']]};
  const before=structuredClone(item),view=Object.fromEntries(kept.displayObservationFacts(item));
  assert.match(view.Directory,/Coverage unresolved/);
  assert.match(view['Directory screening'],/known station ID/);
  assert.deepEqual(item,before);
  for(const other of [{...item,productId:'usgs_streamflow'},{...item,facts:[...item.facts,['Provider metadata rows','5']]}]){
    assert.deepEqual(kept.displayObservationFacts(other),other.facts);
  }
});

test('Houston daily means display their statistic and qualifications without changing the saved evidence',()=>{
  const record=structuredClone(require('../data/cases/houston.json').keptResults[0]),before=structuredClone(record);
  const raw=Object.fromEntries(record.facts),shown=Object.fromEntries(kept.displayObservationFacts(record));
  assert.equal(shown['Highest reported daily mean'],'27600');
  assert.equal(shown['Date of highest reported daily mean'],'2017-08-28');
  assert.equal(shown['Flags on that daily mean'],'Approved · Estimated · Revised');
  assert.equal(shown['Raw flags on that daily mean'],raw['Peak flags']);
  assert.equal(shown['Time convention'],raw['Time convention']);
  assert.ok(!Object.keys(shown).some(k=>/^Peak |^Highest quantified value$/.test(k)));
  assert.deepEqual(record,before);
  assert.deepEqual(kept.validate(record,['usgs_streamflow']).facts,before.facts);
});

test('the first tied daily mean retains only its own date and flags in the display',()=>{
  const productId='usgs_streamflow',sample={station:{id:'USGS-08074000'},window:{start:'2017-08-28',end:'2017-08-29'}};
  const series={key:'example1|ft^3/s',unit:'ft^3/s',label:'Daily mean discharge · series example1',cadenceMs:86400000,points:[
    {time:'2017-08-29',value:0,flags:{approvalStatus:'Approved',qualifier:'REVISED'}},
    {time:'2017-08-28',value:0,flags:{approvalStatus:'Provisional',qualifier:['e']}}
  ]};
  const facts=kept.observation(sample,series,productId),shown=Object.fromEntries(kept.displayObservationFacts({productId,facts}));
  assert.equal(shown['Highest reported daily mean'],'0');
  assert.equal(shown['First date of highest reported daily mean'],'2017-08-28');
  assert.equal(shown['Flags on the first tied record'],'Provisional · Estimated');
  assert.equal(shown['Raw flags on the first tied record'],JSON.stringify(series.points[1].flags));
  assert.equal(shown['Tied highest daily mean'],'2 tied observations');
  assert.match(Object.fromEntries(facts)['Tied maximum'],/^2 tied observations/);
});

test('legacy summaries retain undecodable metadata and other observation types keep their own labels',()=>{
  const productId='usgs_streamflow',stat=['Variable / statistic','Daily mean discharge'];
  for(const raw of ['legacy text','null','{"approvalStatus":{},"qualifier":["UNKNOWN"]}']){
    const fields=Object.fromEntries(kept.displayObservationFacts({productId,facts:[stat,['Peak flags',raw]]}));
    assert.deepEqual(fields,{'Variable / statistic':stat[1],'Flags on that daily mean':raw});
  }
  const rows=[['Station ID','USGS-08074000']];
  assert.deepEqual(kept.displayObservationFacts({productId,facts:rows}),rows);
  const unknown=[['Variable / statistic','Stage'],['Highest quantified value','1.21']];
  assert.deepEqual(kept.displayObservationFacts({productId,facts:unknown}),unknown);
  for(const {productId,result} of require('../data/examples.json').examples){
    if(productId==='usgs_streamflow')continue;
    const facts=kept.observation(result,result.series[0],productId);
    assert.deepEqual(kept.displayObservationFacts({productId,facts}),kept.observationFacts(productId,facts));
  }
});

test('station summaries count provider flags and preserve the original peak metadata and observations',()=>{
  const examples=require('../data/examples.json').examples;
  for(const {productId,result} of examples){
    const original=JSON.stringify(result),series=result.series[0];
    const fields=Object.fromEntries(kept.observation(result,series,productId));
    const peak=series.points.find(p=>p.time===fields['Peak observation time']);
    assert.deepEqual(JSON.parse(fields['Peak flags']),peak.flags);
    if(productId==='usgs_streamflow'){
      assert.equal(fields['Sampling interval'],'1 day');
      assert.equal(fields['Provider flag counts'],'approvalStatus=Approved (3)');
      const qualified={...series,points:series.points.map((p,i)=>({...p,flags:{...p.flags,qualifier:i===0?['e','Revised','e']:[]}}))};
      const counts=Object.fromEntries(kept.observation(result,qualified,productId))['Provider flag counts'];
      assert.equal(counts,'approvalStatus=Approved (3), qualifier=e (1), qualifier=Revised (1)');
    }else if(productId==='noaa_coops_water_level'){
      assert.equal(fields['Sampling interval'],'6 min');
      assert.match(fields['Provider flag counts'],/quality=v \(480\).*dataFlags=1,0,0,0 \(6\)/);
    }else{
      assert.equal(fields['Sampling interval'],'1 day');
      assert.equal(fields['Provider flag counts'],'sourceFlag=W (3)');
    }
    assert.equal(JSON.stringify(result),original);
  }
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

test('LHASA distinguishes possible inventory reuse from common forcing families, with edition guards',()=>{
  const model={productId:'lhasa_model'};
  for(const [productId,pattern]of [['nasa_coolr',/Global Landslide Catalog.*event ID/],['gpm_imerg_final_v07b',/does not establish.*Final V07B/],['smap_l4_surface_rootzone_moisture',/Profile wetness differs from volumetric/]]){
    const pair=[model,{productId}];
    const notes=kept.sharedInputs(pair);
    assert.equal(notes.length,1);assert.match(notes[0],pattern);
    assert.deepEqual(kept.sharedInputs([...pair].reverse()),notes);
    assert.doesNotMatch(kept.sharedInputs([{...model,edition:'2.1.1'},{productId}]).join(' '),pattern);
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
  assert.match(kept.sharedInputs([mllw,record('8518750','NAVD'),msl,mllw])[0],/MSL, MLLW, and NAVD\./);
  assert.deepEqual(kept.sharedInputs([msl,record('other','MSL'),record('8518750','MSL','Station directory')]),[]);
  assert.deepEqual(kept.sharedInputs([item,item]),[]);
});

test('a kept tidal reading carries its own station metadata without inventing an epoch',()=>{
  const saved=require('../data/examples.json').examples.find(e=>e.id==='battery-sandy').result;
  const field=sample=>Object.fromEntries(kept.observation(sample,null,product))['NOAA datum-table epoch'];
  assert.equal(field(saved),'1983-2001');
  assert.equal(kept.displayEpoch(field(saved)),'1983–2001');
  assert.equal(kept.displayEpoch('1983 – 2001'),'1983–2001');
  assert.equal(kept.displayEpoch(undefined),undefined);
  for(const mutate of [
    p=>{p.datumCode='NAVD';}, p=>{p.coopsAvailability.datumMetadata.epoch='0000-0000';},
    p=>{p.coopsAvailability.metadataStatus='unresolved';}, p=>{p.coopsAvailability.stationId='another';},
    p=>{p.coopsAvailability.datumMetadata.sourceNames=['MLLW'];}, p=>{delete p.coopsAvailability;}
  ]){
    const sample=structuredClone(saved); mutate(sample.provenance); assert.equal(field(sample),undefined);
  }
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

const productsById=new Map(require('../data/catalog.json').products.map(p=>[p.product_id,p]));
const daymet='daymet_v4r1_daily_prcp',ghcn='ghcn_daily',other='stage_iv';
function catalogResult(productId){
  const p=productsById.get(productId);
  return {...item,productId,productName:p.product_name,edition:p.version,kind:'Catalog screening',facts:[['Status','Possible coverage']],sources:[kept.sourceUrl(p.documentation_url)]};
}
const pair=[catalogResult(daymet),catalogResult(ghcn)];
const handoff={...base,selectedId:daymet,keptResults:pair};
const reopen=doc=>state.openFile(typeof doc==='string'?doc:JSON.stringify(doc),[daymet,ghcn,other],['flood']);
const freshExport=()=>({...handoff,...kept.lineageExport(pair)});

test('the reviewed DFO release keeps its event-selection link to GFD while old handoffs keep their recorded note',async()=>{
  const dfo=catalogResult('dfo_event_archive'),gfd=catalogResult('gfd_modis_v1');
  const [row]=kept.lineageView([dfo,gfd]).current;
  assert.equal(row.basis,'Event-selection input');
  assert.ok(row.sources.includes('https://doi.org/10.5281/zenodo.19288171'));
  assert.ok(row.sources.includes(productsById.get(gfd.productId).documentation_url));
  const old={...dfo,edition:'v0.9.0, January 1985–December 2023, as listed on the current page'};
  const earlier={...base,selectedId:old.productId,keptResults:[old,gfd],sharedInputs:['Original event-selection note']};
  const saved=await state.openFile(state.serialize(earlier),[old.productId,gfd.productId],['flood']);
  assert.deepEqual(saved.sharedInputs,earlier.sharedInputs);assert.equal(saved.keptResults[0].edition,old.edition);
  assert.equal(kept.lineageView(saved.keptResults,saved.keptLineage).current[0].basis,'Relationship unverified');
});

test('same-station lineage distinguishes different elements and different periods',()=>{
  const observation=(key,period)=>({...catalogResult(ghcn),kind:'Station observations',
    facts:[['Station ID','USW00013743'],['Series ID',key],['Retrieved period',period]]});
  const rain=observation('PRCP','2020-07-01 to 2020-07-15');
  const temperature=observation('TMAX','2020-07-01 to 2020-07-15');
  const later=observation('PRCP','2021-07-01 to 2021-07-15');
  assert.match(kept.sharedInputs([rain,temperature])[0],/same station.*different variables/);
  assert.match(kept.sharedInputs([rain,later])[0],/same station.*periods differ/);
  assert.deepEqual(kept.sharedInputs([catalogResult(ghcn),catalogResult(ghcn)]),[]);
  const battery=require('../data/cases/battery.json');
  assert.deepEqual(kept.lineageView(battery.keptResults).current,battery.sharedInputEvidence.snapshots[0].records);
});

test('repeated nonstation results identify their edition and preserve earlier empty guidance',async()=>{
  const spei='spei_gd_v2',mrms='mrms_multisensor_qpe';
  const window=days=>({...catalogResult(spei),facts:[['SPEI accumulation window',days+'-day accumulation']]});
  const pass=n=>({...catalogResult(mrms),kind:'Prepared request',facts:[['Access options',JSON.stringify({mrmsField:'Pass'+n})]]});
  for(const [entries,pattern] of [
    [[window(30),window(180)],/same dataset and edition.*Overlapping SPEI windows.*same grid cell/],
    [[pass(1),pass(2)],/same dataset and edition.*Pass 1 and Pass 2.*radar.*overlap/]
  ]){
    const view=kept.lineageView(entries),[record]=view.current;
    assert.equal(view.current.length,1);
    assert.match(record.text,pattern);
    assert.equal(record.products.length,1);
    assert.deepEqual(record.sources,[entries[0].sources[0]]);
    assert.deepEqual(kept.lineageView(entries.toReversed()).current,view.current);
    const saved=await kept.open({keptResults:entries,sharedInputs:[]},query,[spei,mrms]);
    const exported=kept.lineageExport(saved.keptResults,saved.keptLineage);
    assert.deepEqual(exported.sharedInputs,[]);
    assert.deepEqual(exported.sharedInputEvidence.currentAtExport,view.current);
    const reopened=await kept.open({...exported,keptResults:entries},query,[spei,mrms]);
    assert.deepEqual(kept.lineageView(entries,reopened.keptLineage).recorded,[]);
  }
  const old={...window(30),edition:'Unreviewed version'};
  assert.equal(kept.lineageView([old,window(180)]).current[0].basis,'Relationship unverified');
  const generic=kept.sharedInputs([old,old])[0];
  assert.match(generic,/same dataset and edition/);
  assert.doesNotMatch(generic,/reuse precipitation/);
  const mixed=kept.lineageView([window(180),window(30),catalogResult('era5_land_water_balance')]).current;
  assert.equal(mixed.length,2);
  assert.ok(mixed.every(row=>row.basis!=='Relationship unverified'));
});

test('new forcing and ET comparisons remain edition-specific and distinguish indirect relationships',async()=>{
  for(const [a,b,pattern] of [
    ...['spei_gd_v1','spei_gd_v2'].flatMap(s=>['era5_t2m','era5_wind10'].map(e=>[s,e,/hPET.*ERA5-Land.*Direct use.*unverified/])),
    ['openet_ensemble_monthly_v2','modis_mod16a2gf_actual_et',/MODIS.*bits 0 and 3.*cannot prove/]
  ]){
    const entries=[a,b].map(catalogResult);
    const [record]=kept.lineageView(entries).current;
    assert.match(record.text,pattern);
    assert.ok(record.sources.length>=3);
    assert.deepEqual(kept.lineageView([...entries].reverse()).current,[record]);
    assert.equal(kept.lineageView([entries[0],{...entries[1],edition:'unreviewed'}]).current[0].basis,'Relationship unverified');
  }
  const saved=[catalogResult('spei_gd_v2'),catalogResult('era5_t2m')];
  const earlier=await kept.open({...base,keptResults:saved,sharedInputs:['Earlier guidance']},query,[...productsById.keys()]);
  const view=kept.lineageView(earlier.keptResults,earlier.keptLineage);
  assert.equal(view.recorded[0].text,'Earlier guidance');
  assert.match(view.current[0].text,/hPET/);
});

test('a new project records method, product editions and scope in an offline, repeatable handoff',async()=>{
  const view=kept.lineageView(pair),doc=freshExport(),opened=await reopen(doc);
  assert.deepEqual(view.recorded,view.current);
  assert.equal(view.changed,false);
  const [row]=view.current;
  assert.match(row.text,/Daymet V4 R1.*GHCN-Daily/);
  assert.deepEqual(new Map(row.products.map(p=>[p.productId,p.edition])),new Map(pair.map(p=>[p.productId,p.edition])));
  assert.match(row.variable,/precipitation/);assert.match(row.period,/production year/);assert.match(row.basis,/station inputs/);
  assert.ok(row.sources.includes('https://doi.org/10.3334/ORNLDAAC/2132'));
  assert.ok(row.sources.every(url=>url===kept.sourceUrl(url)));
  assert.equal(doc.sharedInputEvidence.schema,'climate-inventory-shared-inputs/1');
  assert.deepEqual(doc.sharedInputs,[row.text]);
  const [saved]=doc.sharedInputEvidence.snapshots;
  assert.deepEqual(saved.records,[row]);assert.equal(saved.selection.length,2);
  assert.ok(saved.selection.every(s=>s.start===query.start&&s.end===query.end&&s.footprint.includes('25 km radius')));
  assert.deepEqual(opened.sharedInputs,doc.sharedInputs);
  assert.equal(kept.lineageView(pair,opened.keptLineage).changed,false);
  assert.deepEqual(JSON.parse(state.serialize(opened)).sharedInputEvidence,doc.sharedInputEvidence);
  assert.equal(JSON.parse(state.serialize(opened)).keptLineage,undefined);
  const link=await state.openLink(JSON.stringify(doc),[daymet,ghcn],['flood']);
  assert.equal(link.sharedInputs,undefined);assert.equal(link.keptLineage,undefined);
  assert.doesNotMatch(decodeURIComponent(state.fragment(doc)),/sharedInput|keptLineage|keptResults/);
});

test('legacy lists retain their literal wording and distinguish an explicitly empty list from no record',async()=>{
  for(const original of [['Saved wording from the older build.'],[],undefined]){
    const doc={...handoff,...(original===undefined?{}:{sharedInputs:original})};
    const opened=await reopen(doc),view=kept.lineageView(opened.keptResults,opened.keptLineage);
    assert.deepEqual(view.recorded,original?.map(text=>({text}))??null);
    assert.deepEqual(opened.sharedInputs,original);
    assert.equal(view.selectionChanged,false);assert.equal(view.changed,true);assert.deepEqual(view.added,view.current);
    assert.deepEqual(view.removed,original?.map(text=>({text}))??[]);
    const exported=JSON.parse(state.serialize(opened)),again=await reopen(exported);
    assert.equal(Object.hasOwn(exported,'sharedInputs'),original!==undefined);
    assert.deepEqual(exported.sharedInputs,original);
    assert.deepEqual(exported.sharedInputEvidence.currentAtExport,view.current);
    assert.deepEqual(again.keptLineage,opened.keptLineage);
    assert.equal(JSON.stringify(doc).includes('sharedInputEvidence'),false);
  }
  const same=await reopen({...handoff,sharedInputs:kept.sharedInputs(pair)});
  const sameView=kept.lineageView(pair,same.keptLineage);
  assert.equal(sameView.changed,false);
  assert.equal(sameView.addedDetails,true);
  assert.equal(sameView.recorded[0].sources,undefined);
  assert.ok(sameView.current[0].sources.length);
  const evidence=JSON.parse(state.serialize(same)).sharedInputEvidence;
  assert.deepEqual(evidence.snapshots[0].records,sameView.recorded);
  assert.deepEqual(evidence.currentAtExport,sameView.current);
});

test('source and applicability changes are visible even when the saved text is unchanged',async()=>{
  for(const update of [{period:'Earlier documented archive period'},{sources:['https://example.org/older-method']}]){
    const doc=freshExport(),saved=doc.sharedInputEvidence.snapshots[0].records[0];
    Object.assign(saved,update);
    const opened=await reopen(doc),view=kept.lineageView(pair,opened.keptLineage);
    assert.equal(view.changed,true);assert.equal(view.selectionChanged,false);
    assert.deepEqual(view.removed,[saved]);assert.deepEqual(view.added,view.current);
    assert.equal(view.recorded[0].text,view.current[0].text);
    const exported=JSON.parse(state.serialize(opened)).sharedInputEvidence;
    assert.deepEqual(exported.snapshots,doc.sharedInputEvidence.snapshots);
    assert.deepEqual(exported.currentAtExport,view.current);
  }
});

test('edited handoffs associate old warnings with only their original kept selection',async()=>{
  const original=['Original station-input warning'],opened=await reopen({...handoff,sharedInputs:original});
  const before=JSON.stringify(opened.keptLineage);
  const notes=pair.map(p=>({...p,note:'A different user note'})).reverse();
  assert.equal(kept.lineageView(notes,opened.keptLineage).selectionChanged,false);
  const changed=[pair[0],catalogResult(other)];
  const view=kept.lineageView(changed,opened.keptLineage);
  assert.equal(view.selectionChanged,true);
  assert.deepEqual(view.recorded,[{text:original[0]}]);assert.match(view.current[0].text,/not been established/);
  assert.ok(view.recordedSelection.some(s=>s.productId===ghcn));
  assert.ok(!view.selection.some(s=>s.productId===ghcn));
  const exported=JSON.parse(state.serialize({...opened,keptResults:changed}));
  assert.deepEqual(exported.sharedInputs,view.current.map(r=>r.text));
  assert.deepEqual(exported.sharedInputEvidence.snapshots[1].records,view.recorded);
  assert.deepEqual(exported.sharedInputEvidence.snapshots[1].selection,view.recordedSelection);
  const next=await reopen(exported),again=kept.lineageView(changed,next.keptLineage);
  assert.equal(again.changed,false);assert.deepEqual(again.earlierSelections[0].records,view.recorded);
  assert.deepEqual(JSON.parse(state.serialize(next)).sharedInputEvidence,exported.sharedInputEvidence);
  assert.deepEqual(kept.lineageExport(pair,next.keptLineage).sharedInputs,original);
  assert.equal(kept.lineageExport(pair,next.keptLineage).sharedInputEvidence.snapshots.length,2);
  assert.equal(JSON.stringify(opened.keptLineage),before);
  for(const revised of [[pair[0]],[...pair,catalogResult(other)],[{...pair[0],scope:{...pair[0].scope,end:'2012-11-01'}},pair[1]]]){
    assert.equal(kept.lineageView(revised,opened.keptLineage).selectionChanged,true);
  }
  assert.deepEqual(kept.lineageExport([],opened.keptLineage),{});
});

test('new relationships distinguish sensor, run, edition and documented inputs',()=>{
  const cases=[
    ['chirps_v3_daily_sat','gpm_imerg_final_v07b',/Late V07.*Final V07B.*unverified/],
    ['chirps_v3_daily_rnl','era5_single_level_water_balance',/daily partitioning/],
    ['nldas2_hourly_forcing_precip','stage_iv',/Stage II radar.*Stage IV.*unverified/],
    ['gpm_imerg_final_v07b','gpcc_monthly_v2025',/V2022.*v2025.*unverified/],
    ['gleam_v4_2a_actual_evaporation','era5_wind10',/ERA5 wind/],
    ['gleam_v4_2a_actual_evaporation','esa_cci_sm_combined_v09_2',/exact relationship.*v09.2.*unresolved/],
    ['esa_cci_sm_combined_v09_2','smap_l3_enhanced_surface_moisture',/SMAP radiometer.*sensor bitmask.*L3 product is unverified/],
    ['spei_gd_v2','era5_land_water_balance',/ERA5 precipitation and Singer hPET derived from ERA5-Land/],
    ['spei_gd_v1','spei_gd_v2',/Both SPEI-GD editions use ERA5 precipitation/],
    ['chirps_v2_daily','chirps_v3_daily_rnl',/infrared satellite estimates and rain gauges/],
    ['chirps_v2_daily','chirps_v3_daily_sat',/Version 3 revises the satellite algorithm/],
    ['era5_t2m','era5_t2m_interval_extrema',/same ECMWF ERA5 reanalysis system/],
    ['era5_wind10','era5_gust10',/instantaneous, an interval extreme or an accumulation/],
    ['era5_t2m','era5_single_level_water_balance',/same ECMWF ERA5 reanalysis system/],
    ['esa_cci_sm_combined_v09_2','smap_l4_surface_rootzone_moisture',/sensor flags and L4 assimilation diagnostics/],
    ['mrms_mesh','mrms_radaronly_qpe',/overlapping weather-radar observations/],
    ['mrms_mesh','mrms_multisensor_qpe',/MultiSensor processing pass/],
    ['prism_conus_daily_ppt','ghcn_daily',/PRISM station file for the grid date/],
    ['trmm_3b42_v7','gpm_imerg_final_v07b',/passive-microwave sensors and GPCC/],
    ['usdm_weekly_drought','usgs_streamflow',/7-, 14- and 28-day percentiles/],
    ['usgs_streamflow','grdc_discharge',/national gauge identifier, dates and discharge statistic/],
    ['usgs_streamflow','gsim_indices',/GSIM compiled daily discharge from USGS/],
    ['gridmet_daily_precipitation','ghcn_daily',/PRISM can incorporate COOP gauges/],
    ['gpcc_monthly_v2025','ghcn_daily',/cannot establish which GHCN-Daily station contributed/],
  ];
  for(const [a,b,pattern] of cases){
    const rows=kept.lineageView([a,b].map(productId=>({productId}))).current;
    assert.equal(rows.length,1,a+' / '+b);assert.match(rows[0].text,pattern);
    assert.ok(rows[0].sources.length&&rows[0].period&&rows[0].variable&&rows[0].basis);
    assert.deepEqual(rows[0].products.map(p=>p.productId).sort(),[a,b].sort());
  }
  const unfamiliar=kept.lineageView([{...pair[0],edition:'Unreviewed edition'},pair[1]]).current;
  assert.equal(unfamiliar.length,1);assert.match(unfamiliar[0].text,/not been established/);
});

test('a catalog update under the same ID needs its own edition review',()=>{
  const l3='smap_l3_enhanced_surface_moisture',cci='esa_cci_sm_combined_v09_2';
  const original=global.InventoryApp;
  try{
    const updated=[productsById.get(cci),{...productsById.get(l3),version:'A future unreviewed edition'}];
    global.InventoryApp={data:{products:updated}};
    const [warning]=kept.lineageView([{productId:cci},{productId:l3}]).current;
    assert.equal(warning.basis,'Relationship unverified');
    assert.doesNotMatch(warning.text,/share SMAP radiometer/);
  }finally{if(original===undefined)delete global.InventoryApp;else global.InventoryApp=original;}
});

test('all ERA5 pairs disclose their common origin without equating model-level inputs with diagnostics',()=>{
  const land='era5_land_water_balance',balance='era5_single_level_water_balance';
  const ids=[land,balance,'era5_t2m','era5_t2m_interval_extrema','era5_wind10','era5_gust10'];
  for(const [i,a] of ids.entries())for(const b of ids.slice(i+1)){
    const keptPair=[a,b].map(catalogResult);
    const rows=kept.lineageView(keptPair).current;
    assert.equal(rows.length,1,a+' / '+b);
    const [row]=rows;
    assert.deepEqual(kept.lineageView(keptPair.toReversed()).current,rows);
    if(a===land){
      assert.equal(row.basis,'Shared atmospheric forcing');
      assert.ok(row.sources.includes('https://essd.copernicus.org/articles/13/4349/2021/'));
      assert.match(row.text,b===balance?/water-balance fields/:/lowest model level.*limits independence.*does not establish direct use/);
    }else assert.equal(row.basis,'Same ERA5 reanalysis system');
  }
  const current=kept.lineageView(ids.map(catalogResult)).current;
  assert.equal(current.length,3);
  assert.ok(current.every(row=>row.basis!=='Relationship unverified'));
  assert.equal(kept.lineageView([catalogResult(land),{...catalogResult('era5_gust10'),edition:'unknown'}]).current[0].basis,'Relationship unverified');
});

test('CHIRPS separates month-end timing, gap filling and shared climatology from direct use of current editions',()=>{
  const sat='chirps_v3_daily_sat',rnl='chirps_v3_daily_rnl',imerg='gpm_imerg_final_v07b',gpcc='gpcc_monthly_v2025';
  const compare=(...ids)=>kept.lineageView(ids.map(catalogResult)).current;
  assert.match(compare(sat,rnl)[0].text,/26th through month-end/);
  const [fill]=compare(sat,'era5_land_water_balance');
  assert.match(fill.text,/through 2022.*2023 onward remain missing/);
  assert.ok(fill.sources.includes('https://www.chc.ucsb.edu/data/chirps3/diagnostics'));
  for(const id of [sat,rnl]){
    assert.match(compare(id,gpcc)[0].text,/station normals.*v2025.*unverified/);
    assert.match(compare(id,imerg)[0].text,/Final v6.*V07B.*unverified/);
  }
  assert.equal(compare(rnl,imerg,gpcc).filter(row=>row.basis==='Relationship unverified').length,0);
});

test('import validates a structured warning before using its selection, sources or compatibility text',async()=>{
  const invalid=[
    doc=>{doc.sharedInputs={text:'A string field was expected'};},
    doc=>{doc.sharedInputs=['Contradicts the historical row'];},
    doc=>{doc.sharedInputEvidence.snapshots[0].records[0].sources=['javascript:void(0)'];},
    doc=>{doc.sharedInputEvidence.snapshots[0].records[0].sources=['https://example.org/?token=private'];},
    doc=>{doc.sharedInputEvidence.snapshots[0].records[0].products[0].productId=other;},
    doc=>{doc.sharedInputEvidence.currentAtExport=[{...doc.sharedInputEvidence.snapshots[0].records[0],sources:['https://example.org/?token=private']}];},
    doc=>{doc.sharedInputEvidence.snapshots[0].selection[0].start='2001-01-01';},
    doc=>{doc.sharedInputEvidence.snapshots.push(doc.sharedInputEvidence.snapshots[0]);},
  ];
  for(const mutate of invalid){
    const doc=structuredClone(freshExport());mutate(doc);
    await assert.rejects(reopen(doc),/invalid saved shared-input evidence/);
    assert.equal((await state.openLink(JSON.stringify(doc),[daymet,ghcn],['flood'])).keptLineage,undefined);
  }
});
