const test=require('node:test'),assert=require('node:assert/strict');
const stac=require('../src/stac-access.js');
const profile={productId:'cems_gfm',assetKeys:['ensemble_flood_extent','exclusion_mask']};
const query={mode:'point',lat:39,lon:-77,radiusKm:100,start:'2024-01-01',end:'2024-01-02'};
const item=id=>({collection:'GFM',id,properties:{datetime:'2024-01-01T01:00:00Z'},bbox:[-78,38,-76,40],assets:{ensemble_flood_extent:{href:'https://data.eodc.eu/'+id+'.tif',roles:['data']},exclusion_mask:{href:'https://data.eodc.eu/'+id+'-mask.tif',roles:['data']},thumbnail:{href:'https://data.eodc.eu/thumbnail.png',roles:['thumbnail']}}});
const body=(ids,total=ids.length,next=null)=>({type:'FeatureCollection',numberMatched:total,features:ids.map(item),links:next?[{rel:'next',href:'https://stac.eodc.eu/api/v1/collections/GFM/items?token='+next}]:[]});
const response=value=>({ok:true,status:200,text:async()=>JSON.stringify(value)});
test('STAC file search excludes station radius and emits only requested data layers',async()=>{
 let url;const r=await stac.discover(profile,query,{fetchImpl:async u=>{url=u;return response(body(['one']));}});
 assert.equal(r.complete,true);assert.equal(r.files.length,2);assert.equal(new URL(url).searchParams.get('bbox'),'-77,39,-77,39');assert.equal(r.files[0].assetKey,'ensemble_flood_extent');
});
test('STAC pages must match the requested UTC dates and geographic envelope before any of their scenes are accepted',async()=>{
 const good=item('good'),wrong=item('wrong');
 good.properties.datetime='2024-01-03T00:59:59.999999+01:00';
 good.bbox=[-78,38,-15,-76,40,800];
 const read=features=>stac.discover(profile,query,{fetchImpl:async()=>response({...body([],features.length),features})});
 const accepted=await read([good]);
 assert.equal(accepted.complete,true);
 assert.equal(accepted.scenes[0].acquiredAt,'2024-01-02T23:59:59.999999Z');
 assert.match(new URL(accepted.requests[0].url).searchParams.get('datetime'),/23:59:59\.999999Z$/);
 for(const outside of ['2024-01-02T20:00:00-04:00','2024-01-01T00:30:00+01:00']){
  wrong.properties.datetime=outside;
  const result=await read([good,wrong]);
  assert.match(result.error.message,/outside the requested UTC dates/);
  assert.equal(result.complete,false);assert.ok(result.cursor);assert.deepEqual(result.scenes,[]);assert.deepEqual(result.files,[]);
 }
 wrong.properties.datetime=good.properties.datetime;
 for(const bbox of [undefined,[5,48,9,52],[179,38,-179,40],[-77,60,-77,20],[-78,38,200,-76,40,100]]){
  wrong.bbox=bbox;
  const result=await read([good,wrong]);
  assert.match(result.error.message,/bounding box/);
  assert.equal(result.complete,false);assert.ok(result.cursor);assert.deepEqual(result.scenes,[]);assert.deepEqual(result.files,[]);
 }
});
test('STAC continuation traverses pages without an overall cap',async()=>{
 const first=await stac.discover(profile,query,{fetchImpl:async()=>response(body(['one'],2,'next-one'))});assert.equal(first.complete,false);
 const last=await stac.discover(profile,query,{cursor:first.cursor,fetchImpl:async()=>response(body(['two'],2))});assert.equal(last.complete,true);assert.equal(last.files[0].itemId,'two');
});
test('STAC repeated items, changed counts, malicious assets and bad continuation stay incomplete',async()=>{
 const first=await stac.discover(profile,query,{fetchImpl:async()=>response(body(['one'],2,'next-one'))});
 for(const value of [body(['one'],2),body(['two'],3),{...body(['two'],2),links:[{rel:'next',href:'https://evil.example/items?token=x'}]}]){
  const r=await stac.discover(profile,query,{cursor:first.cursor,fetchImpl:async()=>response(value)});assert.ok(r.error);assert.equal(r.complete,false);assert.equal(r.files.length,0);}
 const bad=body(['a']);bad.features[0].assets.ensemble_flood_extent.href='http://127.0.0.1/private';
 const r=await stac.discover(profile,query,{fetchImpl:async()=>response(bad)});assert.ok(r.error);assert.equal(r.files.length,0);
});
test('STAC continuation is bound to the full project query',async()=>{
 const r=await stac.discover(profile,query,{fetchImpl:async()=>response(body(['one'],2,'next-one'))});
 await assert.rejects(stac.discover(profile,{...query,lon:-76},{cursor:r.cursor,fetchImpl:async()=>response(body(['two'],2))}),/continuation/);
});
test('Empty completed STAC metadata search differs from HTTP failure',async()=>{
 const empty=await stac.discover(profile,query,{fetchImpl:async()=>response(body([]))});assert.equal(empty.complete,true);
 const failed=await stac.discover(profile,query,{fetchImpl:async()=>({ok:false,status:503})});assert.equal(failed.complete,false);assert.ok(failed.error);
});
test('GFM rejects incomplete HTTP responses and inconsistent continuations before publishing scenes',async()=>{
 const fetchImpl=async()=>response(body(['one'],3,'token1'));
 const first=await stac.discover(profile,query,{fetchImpl});
 for(const change of [{seenIds:['one','one']},{token:'different'},{expected:1},{seenTokens:[]},{priorScopeIds:['unrelated']}]){
  await assert.rejects(stac.discover(profile,query,{cursor:{...first.cursor,...change},fetchImpl:()=>assert.fail('unexpected fetch')}),/continuation/);
 }
 for(const assetKeys of [[],['exclusion_mask','exclusion_mask']]){
  await assert.rejects(stac.discover({...profile,assetKeys},query,{fetchImpl}),/profile/);
 }
 const partial=await stac.discover(profile,query,{fetchImpl:async()=>({...response(body([])),status:206})});
 assert.match(partial.error.message,/206/);assert.equal(partial.complete,false);
 const ambiguous=await stac.discover(profile,query,{fetchImpl:async()=>response(body(['one'],3,'first&token=second'))});
 assert(ambiguous.error);assert.deepEqual(ambiguous.scenes,[]);
});
test('short terminal page recovers missing acquisitions only after all IDs reconcile',async()=>{
 const first=await stac.discover(profile,query,{fetchImpl:async()=>response(body(['one'],3,'next'))});
 const urls=[];const result=await stac.discover(profile,query,{cursor:first.cursor,fetchImpl:async url=>{
   urls.push(url);return response(body(urls.length===1?['three']:['one','two','three'],3));
 }});
 assert.equal(result.complete,true);assert.equal(new URL(urls[1]).searchParams.get('limit'),'1000');
 assert.deepEqual([...new Set(result.files.map(f=>f.itemId))],['two','three']);
 const stale=await stac.discover(profile,query,{cursor:first.cursor,fetchImpl:async url=>response(body(new URL(url).searchParams.get('token')?['three']:['other','two','three'],3))});
 assert.equal(stale.complete,false);assert.ok(stale.error);
});
test('STAC cancellation preserves a retryable cursor',async()=>{
 const c=new AbortController();c.abort();const r=await stac.discover(profile,query,{signal:c.signal});assert.equal(r.cancelled,true);assert.equal(r.complete,false);assert.ok(r.cursor);
});
test('Provider timeout is retryable but is not described as user cancellation',async()=>{
 const r=await stac.discover(profile,query,{timeoutMs:5,fetchImpl:async(u,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{const e=new Error('aborted');e.name='AbortError';reject(e);}))});
 assert.equal(r.cancelled,false);assert.equal(r.complete,false);assert.ok(r.cursor);assert.match(r.error.message,/timed out/);
});
test('A missing requested quality layer stays explicit after metadata pagination ends',async()=>{
 const value=body(['one']);delete value.features[0].assets.exclusion_mask;
 const r=await stac.discover(profile,query,{fetchImpl:async()=>response(value)});
 assert.equal(r.paginationComplete,true);assert.equal(r.complete,false);assert.equal(r.missingAssets,1);assert.equal(r.cursor,null);assert.equal(r.files.length,1);assert.ok(r.notes.some(n=>n.includes('layer set is incomplete')));
});

const gfm=require('../data/access.json').profiles.cems_gfm;
const ahrQuery={mode:'point',lat:50.544,lon:7.112,radiusKm:0,start:'2021-07-14',end:'2021-07-20'};
const tile='EU020M_E045N018T3';
const referenceUrl='https://data.eodc.eu/collections/GFM_REFWATER/V04/EQUI7_EU020M/E045N018T3/REFERENCE_WATER_OUT_S1-_IW_GRDH_1S-V_20170701T054101_20210731T171619_MONTH-_E045N018T3_EU020M_V04.tif';
function ahrItem(time) {
 const stamp=time.replace(/[-:]/g,'').replace(/Z$/,''),id='ENSEMBLE_FLOOD_'+stamp+'_VV_'+tile;
 const assets=Object.fromEntries(gfm.assetKeys.map(key=>[key,{
   href:key==='reference_water_mask'?referenceUrl:'https://data.eodc.eu/'+key+'/'+id+'.tif',roles:['data']
 }]));
 return {collection:'GFM',id,properties:{datetime:time,Equi7Tile:tile,'processing:version':'GFM v3.1.0'},bbox:[4.64,48.59,9.69,51.83],assets};
}
test('Ahr scenes keep their companion links, original file objects and a separately dated shared reference',async()=>{
 const first=ahrItem('2021-07-20T17:08:52Z'),second=ahrItem('2021-07-20T17:08:27Z');
 const page1={...body([],2,'next-ahr'),features:[first]},page2={...body([],2),features:[second]};
 const r1=await stac.discover(gfm,ahrQuery,{fetchImpl:async()=>response(page1)});
 const r2=await stac.discover(gfm,ahrQuery,{cursor:r1.cursor,fetchImpl:async()=>response(page2)});
 assert.equal(r1.paginationComplete,false);assert.equal(r2.complete,true);
 const scenes=[...r1.scenes,...r2.scenes],files=[...r1.files,...r2.files];
 const groups=stac.groupScenes(scenes,files);
 assert.deepEqual(groups.map(g=>g.itemId),[second.id,first.id]);
 assert.equal(files.length,12);assert.equal(new Set(files.map(f=>f.url)).size,11);
 assert.deepEqual(groups.map(g=>g.sharedReferenceCount),[2,2]);
 for(const group of groups){
  assert.equal(group.tile,tile);assert.match(group.processingNote,/60-pixel/);
  assert.equal(group.itemUrl,'https://stac.eodc.eu/api/v1/collections/GFM/items/'+group.itemId);
  assert.deepEqual(group.files.map(f=>f.assetKey),gfm.assetKeys);
  const ref=group.files.find(f=>f.assetKey==='reference_water_mask');
  assert.equal(ref,files.find(f=>f.id===ref.id));
  assert.equal(ref.assetVersion,'V04');assert.equal(ref.parentProcessingVersion,'GFM v3.1.0');
  assert.deepEqual(ref.assetReferencePeriod,{start:'2017-07-01',end:'2021-07-31'});
  const facts=Object.fromEntries(stac.sceneFacts(group));
  assert.equal(facts['Scene acquisition (UTC)'],group.acquiredAt);
  assert.equal(facts['Parent processing version'],'GFM v3.1.0');
  assert.equal(facts['Reference-water asset version'],'V04');assert.equal(facts['Reference water file'],ref.name);
  assert.equal(facts['Reference-water reuse'],'Same file linked from 2 loaded scenes');
  assert.ok(facts['Exclusion mask file']);assert.equal(facts['Companion links'],'All requested layers listed');
 }
 const selected=stac.groupScenes(scenes,files,'17:08:27');
 assert.deepEqual(selected.map(g=>g.itemId),[second.id]);assert.equal(selected[0].files.length,6);
 assert.equal(selected[0].sharedReferenceCount,2);
 assert.equal(stac.groupScenes(scenes,files,'Exclusion mask')[0].files.length,6);
 assert.equal(stac.groupScenes(scenes,files,'unlisted-tile').length,0);
});
test('missing companions, including a scene without links, survive paging and a failed retry',async()=>{
 const first=ahrItem('2021-07-20T17:08:52Z'),second=ahrItem('2021-07-20T17:08:27Z');
 delete first.assets.exclusion_mask;second.assets={};
 const r1=await stac.discover(gfm,ahrQuery,{fetchImpl:async()=>response({...body([],2,'more'),features:[first]})});
 const failed=await stac.discover(gfm,ahrQuery,{cursor:r1.cursor,fetchImpl:async()=>({ok:false,status:503})});
 assert.deepEqual(failed.scenes,[]);assert.equal(failed.missingAssets,1);assert.equal(failed.paginationComplete,false);
 const r2=await stac.discover(gfm,ahrQuery,{cursor:failed.cursor,fetchImpl:async()=>response({...body([],2),features:[second]})});
 assert.equal(r2.paginationComplete,true);assert.equal(r2.complete,false);assert.equal(r2.missingAssets,7);
 const groups=stac.groupScenes([...r1.scenes,...r2.scenes],[...r1.files,...r2.files]);
 assert.deepEqual(groups[0].missingAssetKeys,gfm.assetKeys);assert.equal(groups[0].files.length,0);
 assert.equal(Object.fromEntries(stac.sceneFacts(groups[1]))['Missing companion layers'],'Exclusion mask');
 assert.equal(stac.groupScenes(r2.scenes,r2.files,'exclusion').length,1);
});
test('asset-level metadata are independent from the scene, with explicit unknowns for unfamiliar filenames',async()=>{
 const scene=ahrItem('2021-07-20T17:08:52Z');
 scene.properties.datetime='2021-07-20T19:08:52.123456+02:00';
 delete scene.properties.Equi7Tile;
 scene.properties['processing:version']='GFM v5.0.0';
 const entered=scene.assets.ensemble_flood_extent;
 Object.assign(entered,{version:'native-r2',datetime:'2021-07-03T12:00:00+02:00',start_datetime:'2021-07-01T00:00:00Z',end_datetime:'2021-07-05T00:00:00Z'});
 Object.assign(scene.assets.exclusion_mask,{version:'mask-v2',start_datetime:'2021-06-15T00:00:00Z'});
 scene.assets.advisory_flags.end_datetime='2019-12-31T23:59:59Z';
 Object.assign(scene.assets.ensemble_water_extent,{version:'water-v4',datetime:'2021-07-11T06:05:04Z'});
 scene.assets.ensemble_likelihood.datetime='2021-06-31T01:00:00Z';
 scene.assets.reference_water_mask.href='https://data.eodc.eu/undocumented/20210720T035300_V03.tif';
 const one=await stac.discover(gfm,ahrQuery,{fetchImpl:async()=>response({...body([],1),features:[scene]})});
 const [group]=stac.groupScenes(one.scenes,one.files),ref=group.files.find(f=>f.assetKey==='reference_water_mask');
 assert.equal(group.acquiredAt,'2021-07-20T17:08:52.123456Z');assert.equal(group.tile,null);assert.equal(group.processingNote,null);
 assert.deepEqual(group.files[0].assetReferencePeriod,{start:'2021-07-01T00:00:00Z',end:'2021-07-05T00:00:00Z'});
 assert.equal(group.files[0].version,'native-r2');assert.equal(ref.assetVersion,null);assert.equal(ref.start,null);assert.equal(ref.end,null);
 const facts=Object.fromEntries(stac.sceneFacts(group));
 assert.equal(group.files[0].assetDatetime,'2021-07-03T10:00:00Z');
 assert.equal(facts['Observed flood extent nominal timestamp (UTC)'],'2021-07-03T10:00:00Z');
 assert.equal(facts['Observed water extent nominal timestamp (UTC)'],'2021-07-11T06:05:04Z');
 assert.equal(stac.groupScenes(one.scenes,one.files,'2021-07-11T06:05:04Z').length,1);
 assert.match(group.files.find(f=>f.assetKey==='ensemble_water_extent').temporalSupportNote,/Nominal asset timestamp.*2021-07-11T06:05:04Z/);
 assert.equal(facts['Observed flood extent period'],'2021-07-01T00:00:00Z to 2021-07-05T00:00:00Z');
 assert.equal(facts['Observed flood extent asset version'],'native-r2');
 assert.equal(facts['Exclusion mask period'],'2021-06-15T00:00:00Z to Unknown end');
 assert.equal(facts['Exclusion mask asset version'],'mask-v2');
 assert.equal(facts['Advisory flags period'],'Unknown start to 2019-12-31T23:59:59Z');
 assert.equal(facts['Observed water extent asset version'],'water-v4');
 for(const label of ['Observed water extent period','Ensemble likelihood nominal timestamp (UTC)','Advisory flags asset version','Reference-water period','Reference-water nominal timestamp (UTC)','Reference-water asset version'])assert(!Object.hasOwn(facts,label),label);
 const [legacy]=stac.groupScenes([],one.files);assert.equal(Object.fromEntries(stac.sceneFacts(legacy))['Companion links'],'Requested layer set not recorded');
});
test('a dated reference-water filename completes a partial period only when its dates agree with the supplied bound',async()=>{
 const first=ahrItem('2021-07-20T17:08:27Z'),second=ahrItem('2021-07-20T17:08:52Z');
 first.assets.reference_water_mask.start_datetime='2017-07-01T05:41:01Z';
 second.assets.reference_water_mask.end_datetime='2021-07-12T12:00:00Z';
 second.assets.exclusion_mask.start_datetime='2021-08-01T00:00:00Z';
 second.assets.exclusion_mask.end_datetime='2021-07-01T00:00:00Z';
 const result=await stac.discover(gfm,ahrQuery,{fetchImpl:async()=>response({...body([],2),features:[first,second]})});
 const [a,b]=stac.groupScenes(result.scenes,result.files).map(g=>Object.fromEntries(stac.sceneFacts(g)));
 assert.equal(a['Reference-water period'],'2017-07-01T05:41:01Z to 2021-07-31');
 assert.equal(b['Reference-water period'],'Unknown start to 2021-07-12T12:00:00Z');assert.match(b['Reference-water metadata'],/disagrees/);
 assert(!Object.hasOwn(b,'Exclusion mask period'));
});
test('overlapping dateline envelopes count each item and its absent links once',async()=>{
 const geometry=require('../src/geometry.js').rectangle(179,-1,-179,1);
 const area={mode:'area',geometry,bufferKm:0,start:query.start,end:query.end};
 assert.equal(stac.requestURLs(area).length,2);
 const listing=body(['edge']);listing.features[0].bbox=[179.5,-1,-179.5,1];delete listing.features[0].assets.exclusion_mask;
 const a=await stac.discover(profile,area,{fetchImpl:async()=>response(listing)});
 const b=await stac.discover(profile,area,{cursor:a.cursor,fetchImpl:async()=>response(listing)});
 assert.equal(a.scenes.length,1);assert.equal(b.scenes.length,0);assert.equal(b.files.length,0);
 assert.equal(b.missingAssets,1);assert.equal(b.paginationComplete,true);assert.equal(b.complete,false);
});
test('GFM scenes touching the dateline may state its longitude with either sign',async()=>{
 for(const lon of [-180,180]){
  const listing=body(['edge']);
  listing.features[0].bbox=lon<0?[178,-1,180,1]:[-180,-1,-178,1];
  const result=await stac.discover(profile,{...query,lon,lat:0},{fetchImpl:async()=>response(listing)});
  assert.equal(result.complete,true);
 }
});
test('a wide, unsplit Pacific tile is withheld without losing local scenes or page counts',async()=>{
 const shortlist=require('../src/shortlist.js');
 const q={...query,lat:-15.4,lon:28.3,start:'2020-12-18',end:'2020-12-18'};
 const alone=body(['ENSEMBLE_FLOOD_20201218T173217_VV_OC020M_E120N072T3']);
 const pacific=alone.features[0];
 pacific.bbox=[-178.792295895284,-17.18561992171236,179.196996128529,-14.144500352674598];
 pacific.properties.datetime='2020-12-18T17:32:17Z';
 const wrong=await stac.discover(profile,q,{fetchImpl:async()=>response(alone)});
 assert.equal(wrong.paginationComplete,true);assert.equal(wrong.complete,false);
 assert.deepEqual(wrong.files,[]);assert.deepEqual(wrong.scenes,[]);
 assert.equal(wrong.unresolvedScenes[0].itemId,pacific.id);
 assert.equal(shortlist.fileEvidence(profile,wrong,q).level,0);
 const first=body([],2,'next');first.features.push(pacific);
 const local=body(['local'],2);
 local.features[0].bbox=[27,-16,30,-14];local.features[0].properties.datetime=pacific.properties.datetime;
 const one=await stac.discover(profile,q,{fetchImpl:async()=>response(first)});
 const two=await stac.discover(profile,q,{fetchImpl:async()=>response(local),cursor:one.cursor});
 assert.equal(two.paginationComplete,true);assert.equal(two.complete,false);assert.equal(two.cursor,null);
 assert.match(two.footprintWarning,/1 scene.*180°/);
 assert.deepEqual(two.scenes.map(s=>s.itemId),['local']);
 assert.equal(two.files.length,2);assert.equal(shortlist.fileEvidence(profile,two,q).level,2);
});
test('an empty GFM query near the date line stays unresolved and never expands the requested footprint',async()=>{
 const {fileEvidence}=require('../src/shortlist.js'),geometry=require('../src/geometry.js');
 for(const lon of [-179.9,-180,180,179.9,28.3]){
   const q={...query,lon,lat:-16.68,radiusKm:1000};
   const res=await stac.discover(profile,q,{fetchImpl:async url=>{
     assert.equal(new URL(url).searchParams.get('bbox'),[lon,q.lat,lon,q.lat].join(','));
     return response(body([]));
   }});
   assert.equal(res.paginationComplete,true);assert.equal(res.complete,lon===28.3);
   assert.equal(fileEvidence(profile,res,q).level,lon===28.3?-1:0);
 }
 const q={mode:'area',geometry:geometry.rectangle(179,-17,-179,-16),bufferKm:0,start:query.start,end:query.end};
 const a=await stac.discover(profile,q,{fetchImpl:async()=>response(body([]))});
 const b=await stac.discover(profile,q,{cursor:a.cursor,fetchImpl:async()=>response(body([]))});
 assert.equal(b.complete,false);assert.equal(b.paginationComplete,true);
 assert.match(b.footprintWarning,/date line/);
});
test('a provider return count that contradicts the page keeps scenes and files unconfirmed',async()=>{
 const result=await stac.discover(profile,query,{fetchImpl:async()=>response({...body(['one']),numberReturned:2})});
 assert.ok(result.error);assert.equal(result.paginationComplete,false);assert.deepEqual(result.scenes,[]);assert.deepEqual(result.files,[]);
});
test('malformed asset metadata do not establish missing or usable companions',async()=>{
 const badContainer=body(['one']),badRole=body(['two']);
 badContainer.features[0].assets=[];
 badRole.features[0].assets.exclusion_mask.roles='metadata';
 for(const page of [badContainer,badRole]){
  const result=await stac.discover(profile,query,{fetchImpl:async()=>response(page)});
  assert.ok(result.error);assert.ok(result.cursor);assert.equal(result.paginationComplete,false);
  assert.deepEqual(result.scenes,[]);assert.deepEqual(result.files,[]);
 }
});
test('a stable item link encodes the provider ID even when a scene has no layer links',async()=>{
 const page=body(['one']),id='tile/part#2?edition';
 Object.assign(page.features[0],{id,assets:{},links:[{rel:'self',href:'https://example.org/unrelated'}]});
 const r=await stac.discover(profile,query,{fetchImpl:async()=>response(page)});
 const [scene]=stac.groupScenes(r.scenes,r.files);
 assert.equal(scene.itemUrl,'https://stac.eodc.eu/api/v1/collections/GFM/items/tile%2Fpart%232%3Fedition');
 assert.equal(scene.itemUrl,r.scenes[0].itemUrl);assert.equal(scene.files.length,0);
});
test('separate items at one UTC overpass retain their tiles and edition-specific interpretation',async()=>{
 const first=ahrItem('2021-07-20T17:08:52Z'),neighbour=ahrItem('2021-07-20T17:08:52Z');
 neighbour.id='adjacent-tile-item';
 neighbour.properties.Equi7Tile='EU020M_E048N018T3';
 neighbour.properties['processing:version']='GFM v4.0.0';
 neighbour.assets.reference_water_mask.href=referenceUrl.replace(/V04\.tif$/,'V03.tif');
 const result=await stac.discover(gfm,ahrQuery,{fetchImpl:async()=>response({...body([],2),features:[neighbour,first]})});
 const [oldScene,newScene]=stac.groupScenes(result.scenes,result.files);
 assert.equal(oldScene.itemId,first.id);assert.equal(newScene.itemId,neighbour.id);
 assert.equal(oldScene.acquiredAt,newScene.acquiredAt);assert.match(oldScene.processingNote,/60-pixel/);
 assert.match(newScene.processingNote,/removed the v3.1 ensemble-stage size filter/);
 assert.equal(newScene.files.find(f=>f.assetKey==='reference_water_mask').assetVersion,null);
 assert.equal(newScene.sharedReferenceCount,1);
});
