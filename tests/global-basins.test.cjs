const test=require('node:test');
const assert=require('node:assert/strict');
const basin=require('../src/global-basins.js');
const geometry=require('../src/geometry.js');
require('../src/screening.js');
const project=require('../src/project-state.js');
const products=['ghcn_daily'], hazards=['flood'];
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
