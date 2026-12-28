const test = require('node:test');
const assert = require('node:assert/strict');
const geometry = require('../src/geometry.js');
require('../src/screening.js');
const state = require('../src/project-state.js');
const {project,productIds} = require('./fixtures/inventory-v02.json');
const hazards = require('../data/hazard_groups.json').map(group=>group.id);
const parse = value=>state.parse(JSON.stringify(value),productIds,hazards);

test('omitted legacy station distances use the same defaults on links, project files and retained scopes',async()=>{
  const kept=require('../src/kept-results.js');
  const point={...project.query};delete point.radiusKm;
  const area={mode:'area',geometry:geometry.rectangle(-78,38,-77,39),start:point.start,end:point.end};
  for(const [query,key,expected] of [[point,'radiusKm',100],[{...point,radiusKm:0},'radiusKm',0],[area,'bufferKm',0]]){
    const p={...project,query},file=await state.openFile(state.serialize(p),productIds,hazards);
    const link=await state.openLink(decodeURIComponent(state.fragment(p).split('?project=')[1]),productIds,hazards);
    assert.equal(file.query[key],expected);assert.equal(link.query[key],expected);
    assert.equal(state.key(file),state.key(p));assert.equal(state.key(link),state.key(p));
    const scope=kept.footprint(query,'a'.repeat(64));
    assert.equal(scope[key],expected);assert.doesNotMatch(kept.scopeLabel(scope),/undefined|null/);
  }
});

test('a county or place reference with the other geography’s digit count cannot acquire a Census identity',async()=>{
  const q={mode:'area',geometry:geometry.rectangle(-78,38,-77,39),bufferKm:0,start:project.query.start,end:project.query.end};
  for(const [kind,id,layer] of [['county','1245025',82],['place','24031',28]]){
    const query={...q,areaSource:{kind,id,layer,geometrySha256:'a'.repeat(64)}};
    const restored=parse({...project,query}).query;
    assert.equal(restored.areaSource.kind,'project-link');
    assert.equal(restored.areaSource.censusKind,undefined);assert.equal(restored.areaSource.id,undefined);
    assert.deepEqual(restored.geometry,q.geometry);
  }
});

test('project size limits apply to UTF-8 content while allowing older area-file indentation',()=>{
  assert.equal(state.serialize(project),JSON.stringify(project,null,2));
  const query={mode:'area',bufferKm:0,areaName:'Test area',start:project.query.start,end:project.query.end,geometry:geometry.rectangle(-78,38,-77,39)};
  const legacy=JSON.stringify({...project,query},null,2).padEnd(state.MAX_BYTES+1);
  assert.deepEqual(state.parse(legacy,productIds,hazards).query.geometry,query.geometry);
  const excess={...project,query,unrelated:'é'.repeat(state.MAX_BYTES/2)};
  assert.throws(()=>state.serialize(excess),/8 MiB/);
  assert.throws(()=>state.parse(JSON.stringify(excess),productIds,hazards),/8 MiB/);
  assert.throws(()=>state.parse(legacy.padEnd(state.MAX_FORMATTED_BYTES+1),productIds,hazards),/16 MiB/);
});

test('a near-limit legacy project can be split without silently losing results or earlier warnings',async()=>{
  const kept=require('../src/kept-results.js');
  const keptResults=['usgs_streamflow','grdc_discharge'].map(productId=>({
    schema:kept.schema,productId,productName:productId,edition:'Test edition',build:'v0.3',kind:'Catalog screening',
    keptAt:'2026-11-29T12:00:00Z',scope:kept.footprint(project.query),note:'Keep '+productId,sources:[],
    facts:Array.from({length:128},()=>['Source note','x'.repeat(32700)])
  }));
  const original={...project,inventoryBuild:{version:'v0.3'},keptResults,sharedInputs:['Check for shared gauges.']};
  // Fill the compact legacy file to the byte cap with valid facts before v0.4 adds lineage.
  const padding=['Extra detail',''];
  keptResults[0].facts.push(padding);
  padding[1]='x'.repeat(state.MAX_BYTES-Buffer.byteLength(JSON.stringify(original)));
  const text=state.serialize(original);
  assert.equal(Buffer.byteLength(text),state.MAX_BYTES);
  const open=text=>state.openFile(text,productIds,hazards,true,{fromFilePicker:true});
  const opened=await open(text);
  assert.throws(()=>state.serialize(opened),/8 MiB.*Keep the original.*Kept results.*Remove.*Save reopenable project.*new name.*Reopen the original/);
  assert.deepEqual(opened.keptResults,keptResults);
  assert.deepEqual(opened.sharedInputs,original.sharedInputs);
  for(const [i,item] of keptResults.entries()){
    const subset=await open(text);
    subset.keptResults.splice(1-i,1);
    const recovered=await open(state.serialize(subset));
    assert.deepEqual(recovered.keptResults,[item]);
    assert.deepEqual(recovered.keptLineage.slice(1),opened.keptLineage);
  }
});

test('published point projects round-trip through links and preserve the selected record and hazard',()=>{
  const normalized = parse(project);
  const encoded = state.fragment(normalized).split('?project=')[1];
  assert.deepEqual(state.parse(decodeURIComponent(encoded),productIds,hazards),normalized);
  assert.deepEqual(normalized.query,project.query);
  assert.equal(normalized.selectedId,project.selectedId);
  assert.equal(normalized.hazard,project.hazard);
  assert.equal(parse({...project,hazard:undefined}).hazard,'');
  assert.notEqual(state.key(parse({...project,hazard:null})),state.key(parse({...project,hazard:''})));
});

test('the file picker explains companion exports while preserving link and project validation',async()=>{
  const options={fromFilePicker:true};
  const open=value=>state.openFile(JSON.stringify(value),productIds,hazards,true,options);
  const companions=[
    {selectedProductId:project.selectedId,query:project.query,records:[],keptResults:[]},
    {productId:project.selectedId,query:project.query,providerProvenance:{}},
    {productId:project.selectedId,query:project.query,requests:[]},
    {metadata:{id:'8518750'},data:[]}
  ];
  for(const companion of companions){
    await assert.rejects(open(companion),/inventory-project\.json.*screening evidence.*observations.*provenance.*provider requests.*text editor/i);
  }
  assert.deepEqual(await open(project),parse(project));
  const recent=JSON.stringify(companions[0]);
  await assert.rejects(state.openFile(recent,productIds,hazards),/This is not a supported inventory project file/);
  await assert.rejects(state.openLink(recent,productIds,hazards),/This is not a supported inventory project file/);
  await assert.rejects(open({...project,query:null}),/This is not a supported inventory project file/);
  await assert.rejects(open({...project,selectedId:'unknown-record'}),/selected dataset is not in this catalog/);
  await assert.rejects(state.openFile('{',productIds,hazards,true,options),SyntaxError);
});

test('custom date-line polygons reopen with their original footprint and qualified source attribution',()=>{
  const polygon=geometry.rectangle(170,-20,-170,-10);
  const query={mode:'area',areaName:'Fiji',geometry:polygon,bufferKm:0,start:project.query.start,end:project.query.end,
    areaSource:{url:'https://example.test/boundary'}};
  const saved=parse({...project,query});
  assert.deepEqual(saved.query.geometry,polygon);
  assert.equal(saved.query.areaSource.kind,'project-link');
  assert.match(saved.query.areaSource.note,/not verified/);
});

test('SPEI-GD v2 accumulation windows survive project files and input-only links',async()=>{
  const selectedId='spei_gd_v2',products=[...productIds,selectedId];
  const choice={...project,hazard:'drought',measurement:'spei',selectedId};
  for(const speiWindow of ['5','30','90','180','360']){
    const requested={...choice,speiWindow};
    const saved=await state.openFile(state.serialize(requested),products,hazards);
    assert.equal(saved.speiWindow,speiWindow);
    const linked=decodeURIComponent(state.fragment(requested).split('?project=')[1]);
    assert.equal((await state.openLink(linked,products,hazards)).speiWindow,speiWindow);
    assert.notEqual(state.key(saved),state.key(choice));
  }
  for(const hazard of ['drought','']){
    const direct={...project,hazard,selectedId,speiWindow:'90'};
    const saved=await state.openFile(state.serialize(direct),products,hazards);
    const linked=decodeURIComponent(state.fragment(direct).split('?project=')[1]);
    assert.equal(saved.speiWindow,'90');
    assert.equal((await state.openLink(linked,products,hazards)).speiWindow,'90');
    assert.notEqual(state.key(saved),state.key({...saved,speiWindow:'5'}));
  }
  for(const invalid of [{speiWindow:'31'},{speiWindow:30},{measurement:'classification',speiWindow:'30'},
    {selectedId:project.selectedId,speiWindow:'30'},{hazard:'snow',speiWindow:'30'},
    {hazard:'snow',measurement:'',speiWindow:'30'},{hazard:'',measurement:'classification',speiWindow:'30'}]){
    const value={...choice,...invalid};
    assert.equal(state.parse(state.serialize(value),products,hazards).speiWindow,undefined);
    assert.doesNotMatch(decodeURIComponent(state.fragment(value)),/speiWindow/);
  }
});

test('legacy project validation rejects invalid edits and preserves only supported shared inputs',()=>{
  assert.throws(()=>parse({...project,query:{...project.query,lat:91}}));
  assert.throws(()=>parse({...project,query:{...project.query,start:'2020-02-30'}}));
  assert.throws(()=>parse({...project,selectedId:'unknown-record'}));
  assert.throws(()=>state.fragment({...project,query:{...project.query,areaName:'x'.repeat(15000)}}),/project file/);
  assert.throws(()=>state.parse(' '.repeat(state.MAX_BYTES+1),productIds,hazards),/8 MiB/);
  assert.deepEqual(parse({...project,rawResponse:'example',query:{...project.query,unrelated:'example'}}),parse(project));
});
