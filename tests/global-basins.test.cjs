const test=require('node:test');
const assert=require('node:assert/strict');
const basin=require('../src/global-basins.js');
const geometry=require('../src/geometry.js');
require('../src/screening.js');
const project=require('../src/project-state.js');
const products=['ghcn_daily'], hazards=['flood'];
test('the boundary notice preserves distinct credits for the original layers and prepared Inventory data',()=>{
  const credits=require('../data/global-basin-credits.json');
  const notice=require('node:fs').readFileSync(require('node:path').join(__dirname,'../basins/v1/NOTICE.txt'),'utf8');
  assert.match(notice,/^Climate-Hazard Dataset Inventory v0\.4/);
  assert.ok(notice.includes(credits.mrb)&&notice.includes(credits.atlas));
  assert.match(credits.mrb,/Major River Basins of the World/);
  assert.match(credits.atlas,/Climate-Hazard Dataset Inventory.*BasinATLAS/);
  assert.match(credits.atlas,/HYBAS_ID, NEXT_DOWN, MAIN_BAS, SUB_AREA, UP_AREA, PFAF_ID, ENDO and COAST/);
  assert.match(credits.atlas,/Bernhard Lehner, Simon Linke and Michele Thieme \(2019\). HydroATLAS version 1\.0\. Figshare\./);
  for(const disclosure of ['10.6084/m9.figshare.9890531','10.1038/s41597-019-0300-6','10.1002/hyp.9740',
    'https://creativecommons.org/licenses/by/4.0/','Each component retains its own license','without warranty',
    'columns are omitted','repairs to linework and antimeridian crossings','not endorsed'])assert.ok(credits.atlas.includes(disclosure),disclosure);
  assert.doesNotMatch(credits.atlas,/Major River Basins of the World/);
});
const state=area=>({schema:'climate-inventory-project/1',selectedId:products[0],hazard:'flood',query:{
  mode:'area',start:'2020-07-01',end:'2020-07-31',bufferKm:0,areaName:area.name,areaSource:area.source,geometry:area.geometry}});

test('named discovery preserves the full cross-border Mekong footprint',async()=>{
  const records=await basin.search({layer:'mrb',country:'LAO',text:'Mekong'});
  assert.equal(records.total,1);assert.equal(records.items[0].id,'2421');
  const a=await basin.load('mrb','2421');assert(a.source.countries.includes('VNM') && a.source.countries.includes('CHN'));
  assert.equal(geometry.domainRelation({mode:'area',geometry:a.geometry,bufferKm:0},[90,0,110,40]),'within');
  assert.equal((await basin.search({layer:'mrb',country:'ISL',text:'Mekong'})).total,0);
  assert((await basin.load('mrb','4123')).source.note.includes('60°N'));
});
test('search results cannot rewrite the verified country index or basin reference',async()=>{
  const query={layer:'mrb',text:'Amazon',country:'BOL'};
  const first=await basin.search(query),row=first.items.find(item=>item.id==='3203');
  const expected=row.countries.slice(),count=first.countryCounts.BOL;
  row.countries.length=0;
  first.countryCounts.BOL=0;
  const area=await basin.load('mrb','3203'),second=await basin.search(query);
  assert.deepEqual(area.source.countries,expected);
  assert.deepEqual(basin.countriesFor(area.geometry),expected);
  assert.deepEqual(second.items.find(item=>item.id==='3203').countries,expected);
  assert.equal(second.countryCounts.BOL,count);
  const ref=basin.verifiedReference(area.geometry);
  assert.equal(Reflect.set(ref,'id','2421'),false);
  assert.deepEqual(basin.verifiedReference(area.geometry),basin.reference(area.source));
});
test('location and Pfafstetter lookup agree with the independent BasinATLAS units',async()=>{
  for(const [lon,lat,id] of [[102.6331,17.9757,'4061075640'],[7.5886,47.5596,'2060441280']]){
    const result=await basin.search({layer:'l6',point:{lon,lat}});
    assert.deepEqual(result.items.map(i=>i.id),[id]);
  }
  const area=await basin.load('l6','4061075640');
  assert.deepEqual([area.source.fields.SUB_AREA,area.source.fields.UP_AREA],[16107.5,307488.1]);
  assert((await basin.search({layer:'l6',text:'442793'})).items.some(i=>i.id==='4061075640'));
  await assert.rejects(()=>basin.search({layer:'l6',point:{lon:181,lat:0}}));
});
test('compact basin links pin the edition and bytes, and saved files preserve verifiable polygons',async()=>{
  const original=state(await basin.load('mrb','2421')), fragment=await project.shareFragment(original);
  const ref=JSON.parse(decodeURIComponent(fragment.split('project=')[1]));
  assert.equal(ref.schema,'climate-inventory-basin-link/1');assert(fragment.length<700);
  const restored=await project.openLink(JSON.stringify(ref),products,hazards);
  assert.deepEqual(restored.query.geometry,original.query.geometry);assert.equal(restored.query.areaSource.verified,true);
  const file=JSON.parse(project.serialize(original));file.query.areaSource.providerAreaKm2=42;
  const reopened=await project.openFile(JSON.stringify(file),products,hazards);
  assert.equal(reopened.query.areaSource.providerAreaKm2,original.query.areaSource.providerAreaKm2);
  file.query.areaSource.geometrySha256='0'.repeat(64);
  const embedded=await project.openFile(JSON.stringify(file),products,hazards);
  assert.equal(embedded.query.areaSource.verified,false);assert.deepEqual(embedded.query.geometry,original.query.geometry);
  await assert.rejects(()=>project.openLink(JSON.stringify({...ref,basin:{...ref.basin,sha256:'0'.repeat(64)}}),products,hazards),/checksum/);
  await assert.rejects(()=>project.openLink(JSON.stringify({...ref,basin:{...ref.basin,edition:'future'}}),products,hazards),/edition/);
  file.query.areaSource.edition='future';
  const unknown=await project.openFile(JSON.stringify(file),products,hazards);
  assert.equal(unknown.query.areaSource.verified,false);
  assert.equal(unknown.query.areaSource.edition,'future');
  assert.match(unknown.query.areaSource.note,/edition is unavailable/);
});

test('both levels match source witnesses, including dividers, coastal groups, sinks and Fiji',async()=>{
  for(const [layer,laos,swiss,fiji] of [['l5','4051073830','2050441280','5050081550'],['l6','4061075640','2060441280','5060081550']]){
    for(const [lon,lat,id] of [[102.6331,17.9757,laos],[7.5886,47.5596,swiss],
      [-179.99983927403824,-16.493626829967013,fiji],[179.98744256162314,-16.508558232978856,fiji]]){
      const found=await basin.search({layer,point:{lon,lat}});
      assert(found.items.some(item=>item.id===id),layer+'/'+id);
    }
    for(const lon of [-180,180]){
      const atMeridian=await basin.search({layer,point:{lon,lat:-16.493626829967013}});
      assert(atMeridian.items.some(item=>item.id===fiji));
    }
    assert.equal((await basin.search({layer,point:{lon:0,lat:-89}})).total,0);
  }
  const boundary=await basin.search({layer:'l6',point:{lon:103.00221048972236,lat:18.054733954808228}});
  assert(boundary.items.some(x=>x.id==='4061073830')&&boundary.items.some(x=>x.id==='4061075640'));
  assert.match((await basin.load('l6','1060000010')).source.note,/separate outlets/);
  assert.match((await basin.load('l6','1060040190')).source.note,/Internal drainage sink/);
});

test('whole Rhine and Mackenzie distinguish CHIRPS latitude envelopes and IMERG high-latitude support',async()=>{
  const science=require('../src/screening.js'),{rules}=require('../data/screening.json'),catalog=require('../data/catalog.json').products;
  for(const [id,v2,v3] of [['6242','partial','within'],['4123','outside','partial']]){
    const area=await basin.load('mrb',id),query=state(area).query;
    assert.equal(geometry.domainRelation(query,rules.chirps_v2_daily.domain.bounds),v2);
    assert.equal(geometry.domainRelation(query,rules.chirps_v3_daily_rnl.domain.bounds),v3);
    const imerg=science.evaluate(catalog.find(p=>p.product_id==='gpm_imerg_final_v07b'),rules.gpm_imerg_final_v07b,query,'2026-11-24');
    assert.notEqual(imerg.status,'excluded');
    assert.match(rules.gpm_imerg_final_v07b.domain.note,/high latitudes/);
  }
});

test('mapped lakes preserve latitude, cross-border and date qualifications on real basins',async()=>{
  const science=require('../src/screening.js'),{rules}=require('../data/screening.json'),{products}=require('../data/catalog.json');
  const evaluate=async(id)=>{
    const query=state(await basin.load('mrb',id)).query;
    query.start='2022-08-10';query.end='2022-08-20';
    return Object.fromEntries(science.evaluateAll(products,rules,query,'2026-11-24').map(r=>[r.productId,r]));
  };
  const rhine=await evaluate('6242'),mississippi=await evaluate('4219'),mackenzie=await evaluate('4123');
  const v2=rhine.chirps_v2_daily,v3=rhine.chirps_v3_daily_rnl;
  assert.equal(v2.partial,true);assert.match(v2.spatial,/outside.*50°S–50°N/);
  assert.equal(v3.partial,false);assert.match(v3.spatial,/Inside.*60°S–60°N/);
  for(const r of [v2,v3])assert.match(r.maskQualification,/^Mapped inland water covers 0.35%.*Bodensee/i);
  assert.match(rhine.smap_l4_surface_rootzone_moisture.temporalQualifications.join(' '),/without contemporaneous SMAP brightness-temperature observations/);
  for(const id of ['prism_conus_daily_ppt','usdm_weekly_drought']){
    assert.equal(mississippi[id].spatialRelation,'near');assert.match(mississippi[id].spatial,/extent.*CAN/);
    assert.match(mississippi[id].maskQualification,/0.26%/);
  }
  assert.match(mackenzie.chirps_v3_daily_rnl.spatial,/outside.*60°S–60°N/);
  assert.match(mackenzie.chirps_v3_daily_rnl.maskQualification,/4.5%/);
  assert(!mackenzie.chirps_v3_daily_rnl.partialFromLimitedLakes);
  assert(!mackenzie.smap_l4_surface_rootzone_moisture.partialFromLimitedLakes,'2022 observation outage');
  assert.equal(mackenzie.era5_land_water_balance.partial,true);
});

test('U.S. coastal basins respect CONUS, Alaska, border and Chesapeake Bay limits',async()=>{
  const science=require('../src/screening.js'),{rules}=require('../data/screening.json');
  const ids=['usdm_weekly_drought','prism_conus_daily_ppt','nohrsc_snodas_daily_swe','gridmet_daily_precipitation','openet_ensemble_monthly_v2'];
  const records=require('../data/catalog.json').products.filter(p=>ids.includes(p.product_id));
  const maryland=require('../data/geography.json').examples.find(e=>e.id==='maryland');
  for(const [id,expected] of [['4230','within'],['4421','within'],['4110','alaska'],['4121','alaska'],['4219','near'],['4406','near'],['4238','near'],['maryland','near']]){
    const query=state(id==='maryland'?maryland:await basin.load('mrb',id)).query;
    for(const r of science.evaluateAll(records,rules,query,'2026-11-24')){
      const relation=expected==='alaska'?(r.productId===ids[0]?'within':'outside'):expected;
      assert.equal(r.spatialRelation,relation,id+' '+r.productId);
      if(id==='4230')assert.match(r.maskQualification,/^Area outside.*<0.01%/);
      if(id==='4421')assert.match(r.maskQualification,/^Mapped inland water and area outside.*0.84%/);
      if(id==='maryland')assert.match(r.maskQualification,/21.08%/);
    }
  }
});

test('alias searches return the published whole basin and same-country names retain distinct areas',async()=>{
  for(const [term,id,note] of [['Euphrates','2320',true],['Tigris','2320',true],['Murray–Darling','5309',true],['Darling','5309',true],['St. Lawrence','4238',false]]){
    const hits=await basin.search({layer:'mrb',text:term});
    assert.equal(hits.total,1,term);assert.equal(hits.items[0].id,id);assert.equal(!!hits.items[0].matchNote,note);
  }
  for(const [name,country,ids] of [['Churchill','CAN',['4109','4207']],['Hayes','CAN',['4117','4118']],['Fitzroy','AUS',['5305','5411']]]){
    const {items}=await basin.search({layer:'mrb',country,text:name});
    assert.deepEqual(items.map(row=>row.id).sort(),ids);assert.equal(new Set(items.map(row=>row.areaKm2)).size,2);
  }
  for(const [text,id] of [['tig','2320'],['eup','2320'],['dar','5309'],['baa','5309'],['Baaka','5309'],['murray d','5309'],['st.','4238']]){
    assert((await basin.search({layer:'mrb',text})).items.some(row=>row.id===id),text);
  }
  for(const text of ['river','gr','igr','ver']){
    let seen=0,total;
    for(let page=0;page===0||seen<total;page++){
      const result=await basin.search({layer:'mrb',text,page});total=result.total;seen+=result.items.length;
      assert(result.items.every(row=>!row.matchNote),text);
    }
    if(text==='river'||text==='gr')assert(total>0,'published names remain searchable');
  }
});

test('country coverage follows each index and point lookup searches untagged and cross-border units',async()=>{
  const countries=require('../data/country-boundaries.json').features.map(f=>f.properties.id);
  for(const [layer,empty] of [['mrb',86],['l5',21],['l6',21]]){
    const {countryCounts,total}=await basin.search({layer,country:'MDV'});
    assert.equal(total,0);assert.equal(countries.filter(iso=>!countryCounts[iso]).length,empty);
    assert.equal((await basin.search({layer,point:{lat:20.8,lon:-156.3}})).total,0);
  }
  const {items}=await basin.search({layer:'l6',point:{lat:17.9757,lon:102.6331},country:'CHE',text:'wrong'});
  assert.deepEqual(items.map(item=>item.id),['4061075640']);
  for(const [layer,id] of [['l5','1050040030'],['l6','1060040030']]){
    const island=await basin.search({layer,country:'CHE',point:{lat:-22.366387261263043,lon:40.35113056235974}});
    assert.deepEqual(island.items.map(item=>item.id),[id]);assert.deepEqual(island.items[0].countries,[]);
  }
});

test('visible area qualifications use local provider area and preserve source precision in project files',async()=>{
  const science=require('../src/screening.js'),idGrace='grace_jpl_mascon_cri_rl063_v04';
  const grace=require('../data/catalog.json').products.find(p=>p.product_id===idGrace);
  for(const [layer,id] of [['l5','5050081550'],['l6','5060081550']]){
    const area=await basin.load(layer,id),{source}=area,facts=Object.fromEntries(basin.facts(source));
    assert.equal(source.providerAreaKm2,175335.2);assert.match(basin.areaDifference(source),/19,007.7 km²/);
    assert.match(facts['Boundary qualifications'],/more than 10%/);
    const result=science.evaluate(grace,require('../data/screening.json').rules[idGrace],state(area).query,'2026-11-24');
    const scale=result.resolutionChecks.find(check=>check.dimension==='space');
    assert.equal(scale.label,'Area smaller than one mascon');assert.equal(scale.projectAreaKm2,source.screeningAreaKm2);
  }
  for(const id of ['1060040190','4061075640'])assert.equal(basin.areaDifference((await basin.load('l6',id)).source),'');
  assert.match(basin.areaDifference((await basin.load('l6','8060155550')).source),/0.087 km².*agrees.*0.1 km²/);
  const {source}=await basin.load('mrb','6242');
  assert.equal(Object.fromEntries(basin.facts(source))['Provider basin area (km²)'],163122.3);
  assert.equal(source.providerAreaKm2,163122.30000000002);
  assert.equal(basin.areaDifference({providerAreaKm2:100,screeningAreaKm2:90}),'');
  assert.equal(basin.areaDifference({providerAreaKm2:null,screeningAreaKm2:300}),'');
});
