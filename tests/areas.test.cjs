const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const areas = require('../src/areas.js');
const geography = require('../data/geography.json');
const opts = {data:geography};
const polygon = {type:'Polygon',coordinates:[[[-77,38],[-76,38],[-76,39],[-77,39],[-77,38]]]};
const payload = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const censusItem = {id:'24031',name:'Montgomery County, Maryland',kind:'county',layer:82};

test('country lookup uses sourced names/ISO; no network request until selection',async () => {
  const result = await areas.search({kind:'country',text:'IRN'}, {...opts,fetchImpl:() => assert.fail('unexpected network')});
  assert.equal(result.items.length,1); assert.equal(result.items[0].iso3,'IRN');
  assert.equal(result.items[0].kind,'country');
});
test('Census search uses fixed vintage and state, escapes apostrophe without SQL wildcard expansion',async () => {
  const result = await areas.search({kind:'county',text:"O'Brien",state:'MD'},{...opts,fetchImpl:async target => {
    const u = new URL(target); assert.match(u.pathname,/tigerWMS_ACS2026\/MapServer\/82\/query/);
    assert.equal(u.searchParams.get('where'),"UPPER(NAME) LIKE '%O''BRIEN%' AND STATE='24'");
    return payload({features:[{attributes:{GEOID:'24031',NAME:'Montgomery County',STATE:'24'}}]});
  }});
  assert.equal(result.items[0].name,'Montgomery County, Maryland');
  assert.equal(result.items[0].source.vintage,'2026-01-01');
  assert.ok(result.requests[0].rawSha256);
});
test('invalid names and states fail before network',async () => {
  for(const input of [{kind:'county',text:'%all'}, {kind:'county',text:'a'}, {kind:'county',text:'Rockville',state:'not-a-state'}])
    await assert.rejects(areas.search(input,{...opts,fetchImpl:() => assert.fail('network')}));
});
test('truncated name results and partial place-layer failure are explicit',async () => {
  const result = await areas.search({kind:'place',text:'Rockville'},{...opts,fetchImpl:async target => {
    if(target.includes('/30/')) throw new Error('offline');
    return payload({features:[{attributes:{GEOID:'2467675',NAME:'Rockville city',STATE:'24'}}],exceededTransferLimit:true});
  }});
  assert.equal(result.items.length,1); assert.equal(result.complete,false);
  assert.match(result.notes.join(' '),/incomplete/); assert.match(result.notes.join(' '),/Refine/);
});
test('loaded boundary retains full geometry, fixed vintage, exact response hash and query',async () => {
  const body = {type:'FeatureCollection',features:[{type:'Feature',properties:{GEOID:'24031'},geometry:polygon}]};
  const result = await areas.load(censusItem,{...opts,fetchImpl:async target => {
    const u = new URL(target); assert.equal(u.searchParams.get('outSR'),'4326');
    assert.equal(u.searchParams.get('maxAllowableOffset'),null);
    return payload(body);
  }});
  assert.deepEqual(result.geometry,polygon); assert.equal(result.source.vintage,'2026-01-01');
  assert.equal(result.source.rawSha256,crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex'));
  assert.equal(result.source.geometrySha256,crypto.createHash('sha256').update(JSON.stringify(polygon)).digest('hex'));
});
test('place search distinguishes two failed layers, one complete empty layer, and two complete empty layers',async()=>{
  const input={kind:'place',text:'Portland',state:'ME'};
  await assert.rejects(areas.search(input,{...opts,fetchImpl:async()=>payload({},503)}),/Both place layers failed/);
  const partial=await areas.search(input,{...opts,fetchImpl:async url=>url.includes('/28/')?payload({},503):payload({features:[]})});
  assert.equal(partial.items.length,0);assert.equal(partial.complete,false);assert.equal(partial.requests.length,1);
  assert.match(partial.notes.join(' '),/incorporated-place.*incomplete/);
  const empty=await areas.search(input,{...opts,fetchImpl:async()=>payload({features:[]})});
  assert.equal(empty.complete,true);assert.equal(empty.requests.length,2);
});

test('a rejected Census polygon exposes the exact source geometry for inspection',async()=>{
  const ring=[[0,0],[2,0],[2,2],[1,2],[1,3],[1,2],[0,2],[0,0]];
  const data={type:'FeatureCollection',features:[{type:'Feature',properties:{GEOID:censusItem.id},geometry:{type:'Polygon',coordinates:[ring]}}]};
  await assert.rejects(areas.load(censusItem,{...opts,fetchImpl:async()=>payload(data)}),error=>{
    assert.match(error.message,/repeats a vertex/);
    assert.equal(new URL(error.sourceGeometryUrl).searchParams.get('where'),"GEOID='"+censusItem.id+"'");
    return true;
  });
});
test('wrong or partial Census geometry cannot become a project boundary',async () => {
  for (const body of [{type:'FeatureCollection',features:[]}, {type:'FeatureCollection',exceededTransferLimit:true,features:[{geometry:polygon}]}, {type:'FeatureCollection',features:[{properties:{GEOID:'other'},geometry:polygon}]}])
    await assert.rejects(areas.load(censusItem,{...opts,fetchImpl:async () => payload(body)}));
});
test('boundary requests reject partial HTTP payloads even if one valid feature is present',async()=>{
  const huc={kind:'huc12',id:'020700100103'};
  const body={type:'FeatureCollection',features:[{type:'Feature',geometry:polygon,
    properties:{GEOID:censusItem.id,huc12:huc.id,name:'Test unit',states:'MD'}}]};
  for(const options of [{status:206},{status:200,headers:{'content-range':'bytes 0-99/1000'}}]){
    const fetchImpl=async()=>new Response(JSON.stringify(body),options);
    for(const item of [censusItem,huc])await assert.rejects(areas.load(item,{fetchImpl}),/partial|206/i);
    await assert.rejects(areas.search({kind:'county',text:'Montgomery'},{fetchImpl}),/partial|206/i);
  }
});
test('ArcGIS nested transfer limits qualify search pages and block partial polygons',async()=>{
  const huc={kind:'huc12',id:'020700100103'};
  const attributes={GEOID:censusItem.id,NAME:'Montgomery County',STATE:'24',huc12:huc.id,name:'Test unit',states:'MD'};
  const fetchImpl=async()=>payload({type:'FeatureCollection',properties:{exceededTransferLimit:true},
    features:[{type:'Feature',geometry:polygon,properties:attributes,attributes}]});
  for(const item of [censusItem,huc]){
    const result=await areas.search({kind:item.kind,text:'Test'},{...opts,fetchImpl});
    assert.equal(result.items.length,1);
    assert.equal(result.complete,false);
    await assert.rejects(areas.load(item,{fetchImpl}),/partial|incomplete/i);
  }
});
test('a boundary receipt hashes the original UTF-8 bytes and malformed text is rejected',async()=>{
  const text=JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',geometry:polygon,
    properties:{GEOID:censusItem.id,NAME:'Málaga'}}]});
  const raw=Buffer.from('\uFEFF'+text);
  const result=await areas.load(censusItem,{fetchImpl:async()=>new Response(raw)});
  assert.equal(result.source.rawSha256,crypto.createHash('sha256').update(raw).digest('hex'));
  const bad=Buffer.from(text);
  bad[bad.indexOf('á')]=255;
  await assert.rejects(areas.load(censusItem,{fetchImpl:async()=>new Response(bad)}),/invalid JSON|UTF-8/i);
});
test('a late response after cancellation cannot verify a boundary',async()=>{
  const controller=new AbortController();
  await assert.rejects(areas.load(censusItem,{signal:controller.signal,fetchImpl:async()=>{
    controller.abort();
    return payload({type:'FeatureCollection',features:[{type:'Feature',geometry:polygon,properties:{GEOID:censusItem.id}}]});
  }}),{name:'AbortError'});
});
test('regional WBD crossings require a valid full response, even with a second repeated vertex',async()=>{
  const item={kind:'huc2',id:'02'};
  const crossing=[[0,0],[2,2],[0,2],[2,0],[0,0]];
  const withSpur=[[0,0],[2,2],[0,2],[1,2],[0,2],[2,0],[0,0]];
  const body=ring=>({type:'FeatureCollection',features:[{type:'Feature',properties:{huc2:'02',name:'Regional fixture',states:null},
    geometry:{type:'Polygon',coordinates:[ring]}}]});
  for(const ring of [crossing,withSpur]){
    const screening=body(ring),calls=[];
    const result=await areas.load(item,{fetchImpl:async url=>{
      const general=new URL(url).searchParams.has('maxAllowableOffset');
      calls.push(general);
      return payload(general?screening:body(polygon.coordinates[0]));
    }});
    assert.deepEqual(calls,[true,false]);
    assert.deepEqual(result.geometry,polygon);
    assert.equal(result.source.generalized,false);
    assert.equal(result.source.touchingRingsDissolved,undefined);
    assert.equal(result.source.screeningRequest.rawSha256,crypto.createHash('sha256').update(JSON.stringify(screening)).digest('hex'));
    await assert.rejects(areas.load(item,{fetchImpl:async()=>payload(screening)}),/cross|repeats a vertex/);
  }
});
test('a feature-level NAD83 declaration cannot relabel its undeclared WGS84 siblings',()=>{
  const crs={type:'name',properties:{name:'EPSG:4269'}};
  const geo=require('../src/geometry.js');
  const one={type:'Feature',properties:{},geometry:geo.rectangle(-77.2,39,-77.1,39.1)};
  const two={type:'Feature',properties:{},geometry:geo.rectangle(-77,39,-76.9,39.1)};
  const group=features=>({type:'FeatureCollection',features});
  for(const features of [[{...one,crs},two],[two,{...one,geometry:{...one.geometry,crs}}]]){
    assert.throws(()=>areas.uploadedShape(group(features)),/mixed coordinate/);
  }
  assert.equal(areas.uploadedShape({...group([one,two]),crs}).operation,'EPSG:1188');
  assert.equal(areas.uploadedShape(group([{...one,crs},{...two,crs}])).operation,'EPSG:1188');
  assert.equal(areas.uploadedShape(group([one,two])).operation,undefined);
});
test('bundled countries preserve source coordinates and need no download',async()=>{
  const reference=require('../data/country-boundaries.json');
  for(const feature of reference.features){
    const before=JSON.stringify(feature.geometry);
    const result=await areas.load({id:feature.properties.id,kind:'country'}, {fetchImpl:()=>assert.fail('unexpected network')});
    assert.deepEqual(result.geometry,feature.geometry,feature.properties.id);
    assert.equal(JSON.stringify(feature.geometry),before);
    assert.equal(result.source.generalized,true);
    assert.equal(result.source.geometrySha256,crypto.createHash('sha256').update(before).digest('hex'));
  }
  assert.equal(reference.features.length,242);
});
test('unknown country IDs and cancelled loads fail without network',async()=>{
  const options={fetchImpl:()=>assert.fail('unexpected network')};
  await assert.rejects(areas.load({id:'unknown',kind:'country'},options),/missing/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(areas.load({id:'IRN',kind:'country'},{...options,signal:controller.signal}),{name:'AbortError'});
});
test('cancellation and provider errors are not empty successful area searches',async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(areas.search({kind:'county',text:'Montgomery'},{...opts,signal:controller.signal,fetchImpl:async (_target,{signal}) => { signal.throwIfAborted(); }}), {name:'AbortError'});
  await assert.rejects(areas.search({kind:'state',text:'Maryland'},{...opts,fetchImpl:async () => payload({error:{message:'service error'}})}), /service error/);
});
