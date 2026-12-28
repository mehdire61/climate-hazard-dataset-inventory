/* GFM metadata discovery only. Provider COGs retain full tile extent and quality layers. */
(function(root) {
  'use strict';
  const endpoint='https://stac.eodc.eu/api/v1/collections/GFM/items',pageSize=250;
  const processingSource='https://publications.jrc.ec.europa.eu/repository/bitstream/JRC142154/JRC142154_01.pdf#page=63';
  const layerNames={
    ensemble_flood_extent:'Observed flood extent',ensemble_water_extent:'Observed water extent',
    ensemble_likelihood:'Ensemble likelihood',reference_water_mask:'Reference water',
    exclusion_mask:'Exclusion mask',advisory_flags:'Advisory flags'
  };
  function layerLabel(key){return Object.hasOwn(layerNames,key)?layerNames[key]:key;}
  function sceneUrl(itemId){
    if(typeof itemId!=='string'||!itemId||itemId==='.'||itemId==='..')return null;
    return endpoint+'/'+encodeURIComponent(itemId);
  }
  function processingNote(version){
    if(/^GFM v3\.1(?:\.0)?$/i.test(version))return 'GFM v3.1 used a 60-pixel minimum mapping unit in ensemble post-processing. Check masks and acquisition time when assessing small flood patches.';
    if(/^GFM v4(?:\.0){0,2}$/i.test(version))return 'GFM v4.0 removed the v3.1 ensemble-stage size filter. The individual algorithms still apply their own processing.';
    return null;
  }
  function utcTime(value){
    if(typeof value!=='string')return null;
    const match=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d)$/.exec(value.toUpperCase());
    if(!match)return null;
    const wallClock=Date.parse(match[1]+'Z'),instant=Date.parse(match[1]+match[3]);
    if(!Number.isFinite(wallClock)||!Number.isFinite(instant)||new Date(wallClock).toISOString().slice(0,19)!==match[1])return null;
    return new Date(instant).toISOString().slice(0,19)+(match[2]||'')+'Z';
  }
  function assetSupport(asset,key,target){
    const assetDatetime=utcTime(asset.datetime);
    let start=utcTime(asset.start_datetime),end=utcTime(asset.end_datetime);
    let version=typeof asset.version==='string' && asset.version.trim() || null;
    const notes=[];
    if(assetDatetime)notes.push('Nominal asset timestamp (UTC) · '+assetDatetime+'.');
    if(start&&end&&Date.parse(start)>Date.parse(end)){
      start=end=null;
      notes.push('The asset metadata give a start later than the end. Those bounds could not be used.');
    }else if(start&&end)notes.push('The asset metadata supply its start and end dates.');
    else if(start||end)notes.push('The asset metadata supply only its '+(start?'start':'end')+' date.');
    if(version)notes.push('The version was supplied on the asset.');
    // JRC GFM quality assessment, Table 18: the monthly reference filename gives its own start/end dates.
    const reference=key==='reference_water_mask'&&/^\/collections\/GFM_REFWATER\/(V\d+)\/EQUI7_[^/]+\/[^/]+\/REFERENCE_WATER_OUT_[^/]+?_(\d{8}T\d{6})_(\d{8}T\d{6})_MONTH[^/]*_(V\d+)\.tif$/i.exec(target.pathname);
    if(reference){
      if(!start||!end){
        const dates=reference.slice(2,4).map(stamp=>utcTime(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/,'$1-$2-$3T$4:$5:$6Z'))?.slice(0,10));
        if(dates[0]&&dates[1]&&dates[0]<=dates[1]){
          if((!start||start.slice(0,10)===dates[0])&&(!end||end.slice(0,10)===dates[1])){
            start??=dates[0];end??=dates[1];
            notes.push('The provider filename gives the date range for this monthly reference-water composite.');
          }else notes.push('The provider filename disagrees with the supplied date. The other bound remains unknown.');
        }
      }
      if(!version&&reference[1]===reference[4]){
        version=reference[1];
        notes.push('The reference-water archive directory and filename both carry '+version+'.');
      }
    }
    return {start,end,version,assetDatetime,assetReferencePeriod:start||end?{start,end}:null,assetVersion:version,
      temporalSupportNote:notes.length?notes.join(' '):'The provider did not establish a separate asset period or version. The acquisition and processing version describe the parent scene.'};
  }
  function groupScenes(scenes,files,search=''){
    const groups=new Map(),references=new Map();
    for(const scene of scenes)groups.set(scene.itemId,{...scene,itemUrl:sceneUrl(scene.itemId),files:[],sharedReferenceCount:0});
    for(const file of files){
      if(!file.itemId)continue;
      if(!groups.has(file.itemId))groups.set(file.itemId,{itemId:file.itemId,itemUrl:sceneUrl(file.itemId),tile:file.tile||null,acquiredAt:utcTime(file.associatedAcquisitionTime),
        parentProcessingVersion:file.parentProcessingVersion||null,missingAssetKeys:[],companionsChecked:false,files:[],sharedReferenceCount:0});
      groups.get(file.itemId).files.push(file);
    }
    for(const group of groups.values()){
      group.processingNote=processingNote(group.parentProcessingVersion);
      const ref=group.files.find(f=>f.assetKey==='reference_water_mask');
      if(!ref)continue;
      if(!references.has(ref.url))references.set(ref.url,[]);
      references.get(ref.url).push(group);
    }
    for(const shared of references.values())for(const group of shared)group.sharedReferenceCount=shared.length;
    const term=search.trim().toLowerCase();
    const includes=value=>String(value??'').toLowerCase().includes(term);
    const matches=group=>[group.itemId,group.tile,group.acquiredAt,group.parentProcessingVersion,
      ...group.missingAssetKeys.flatMap(key=>[key,layerLabel(key)])].some(includes)||
      group.files.some(f=>[f.name,f.id,f.assetKey,layerLabel(f.assetKey),f.assetVersion,f.assetDatetime,f.start,f.end].some(includes));
    const ordered=[...groups.values()];
    // A UTC prefix sorts even sub-millisecond overpasses in acquisition order.
    return (term?ordered.filter(matches):ordered).sort((a,b)=>(a.acquiredAt||'').slice(0,-1).localeCompare((b.acquiredAt||'').slice(0,-1))||
      String(a.tile||'').localeCompare(String(b.tile||''))||a.itemId.localeCompare(b.itemId));
  }
  function sceneFacts(scene){
    const facts=[['Scene ID',scene.itemId],['EQUI7 tile',scene.tile||'Not supplied'],['Scene acquisition (UTC)',scene.acquiredAt],
      ['Parent processing version',scene.parentProcessingVersion||'Not supplied']];
    if(scene.processingNote)facts.push(['Scene processing guidance',scene.processingNote]);
    for(const file of scene.files){
      facts.push([layerLabel(file.assetKey)+' file',file.name]);
      const reference=file.assetKey==='reference_water_mask',label=reference?'Reference-water':layerLabel(file.assetKey);
      const period=file.assetReferencePeriod;
      if(file.assetDatetime)facts.push([label+' nominal timestamp (UTC)',file.assetDatetime]);
      if(period)facts.push([label+' period',(period.start||'Unknown start')+' to '+(period.end||'Unknown end')]);
      if(file.assetVersion)facts.push([label+' asset version',file.assetVersion]);
      if(reference&&scene.sharedReferenceCount>1)facts.push(['Reference-water reuse','Same file linked from '+scene.sharedReferenceCount+' loaded scenes']);
      if(file.temporalSupportNote&&(reference||period||file.assetVersion))facts.push([label+' metadata',file.temporalSupportNote]);
    }
    if(scene.missingAssetKeys.length)facts.push(['Missing companion layers',scene.missingAssetKeys.map(layerLabel).join(', ')]);
    else facts.push(['Companion links',scene.companionsChecked===false?'Requested layer set not recorded':'All requested layers listed']);
    return facts;
  }
  const geometry=()=>root.SiteGeometry||(typeof require==='function'?require('./geometry.js'):null);
  const screening=()=>root.SiteScreening||(typeof require==='function'?require('./screening.js'):null);
  const copy=value=>JSON.parse(JSON.stringify(value));
  function scopes(query) {return geometry().searchBoxes({...query,radiusKm:0,bufferKm:0});}
  function nearDateLine(query) {
    // GFM uses 300 km EQUI7 T3 tiles. One tile diagonal is a warning margin only.
    // A dateline-crossing scene can be indexed on the opposite side of the world.
    const margin=Math.hypot(300,300);
    return geometry().searchBoxes({...query,radiusKm:margin,bufferKm:margin}).some(b=>b[0]===-180||b[2]===180);
  }
  function overlapsSearchBox(bbox,box) {
    if(!Array.isArray(bbox)||![4,6].includes(bbox.length)||!bbox.every(Number.isFinite))return false;
    const half=bbox.length/2,west=bbox[0],south=bbox[1],east=bbox[half],north=bbox[half+1];
    if(Math.abs(west)>180||Math.abs(east)>180||south< -90||north>90||south>north||
      (half===3&&bbox[2]>bbox[5])||north<box[1]||south>box[3])return false;
    // Project envelopes are split at the dateline. A STAC bbox can cross it or touch it from the other side.
    if((east===180&&box[0]===-180)||(west===-180&&box[2]===180))return true;
    return west>east ? box[2]>=west||box[0]<=east : box[2]>=west&&box[0]<=east;
  }
  function urlFor(query,box,token=null,limit=pageSize) {
    const params=new URLSearchParams({bbox:box.join(','),datetime:query.start+'T00:00:00Z/'+query.end+'T23:59:59.999999Z',limit});
    if(token)params.set('token',token);return endpoint+'?'+params;
  }
  function fail(message) {throw new Error(message);}
  async function discover(profile,query,options={}) {
    const errors=screening().validate(query);if(errors.length)fail(errors.join(' '));
    if(profile?.productId!=='cems_gfm'||!Array.isArray(profile.assetKeys)||!profile.assetKeys.length||
      !profile.assetKeys.every(key=>Object.hasOwn(layerNames,key))||new Set(profile.assetKeys).size!==profile.assetKeys.length)fail('Unknown GFM access profile.');
    query=copy(query);
    const boxes=scopes(query),key=JSON.stringify({query,assetKeys:profile.assetKeys});
    let state=options.cursor?copy(options.cursor):{version:1,key,scopeIndex:0,token:null,seenTokens:[],seenIds:[],priorScopeIds:[],expected:null,missingAssets:0};
    state.priorScopeIds??=[];
    state.uncertainFootprints??=0;
    if(!Number.isSafeInteger(state.uncertainFootprints)||state.uncertainFootprints<0)fail('Invalid GFM footprint count. Start a new search.');
    if(state.version!==1||state.key!==key||!Number.isInteger(state.scopeIndex)||state.scopeIndex<0||state.scopeIndex>=boxes.length||
      !(state.token===null||typeof state.token==='string'&&state.token.length<8192&&!/[\u0000-\u001f]/.test(state.token))||
      ![state.seenTokens,state.seenIds,state.priorScopeIds].every(list=>Array.isArray(list)&&list.every(v=>typeof v==='string'&&v.length>0)&&new Set(list).size===list.length)||
      !(state.expected===null||Number.isSafeInteger(state.expected)&&state.expected>=0)||!Number.isSafeInteger(state.missingAssets)||state.missingAssets<0)fail('This continuation does not belong to the current GFM query. Start a new search.');
    if((state.scopeIndex===0&&state.priorScopeIds.length)||
      (state.token===null?state.expected!==null||state.seenTokens.length||state.seenIds.length:
        state.seenTokens.at(-1)!==state.token||state.seenTokens.length>state.seenIds.length||state.seenIds.length>=state.expected))
      fail('The GFM continuation counts or page state are inconsistent. Start a new search.');
    const files=[],scenes=[],requests=[],notes=['GFM uses project envelopes and acquisition dates. Files retain their full tile extent. Check the native masks and valid observations at the project location.'];
    const result={files,scenes,requests,notes,unresolvedScenes:[],complete:false,paginationComplete:false,missingAssets:state.missingAssets,cursor:state};
    const controller=new AbortController(),abort=()=>controller.abort();let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},options.timeoutMs||25000);
    options.signal?.addEventListener('abort',abort,{once:true});
    try {
      if(options.signal?.aborted){const e=new Error('File search cancelled.');e.name='AbortError';throw e;}
      async function readPage(url){
        const response=await(options.fetchImpl||root.fetch)(url,{signal:controller.signal,credentials:'omit',redirect:'error',headers:{Accept:'application/geo+json, application/json'}});
        if(!response.ok||response.status!==200)fail('GFM returned HTTP '+response.status+'. The search did not complete.');
        let body;try{body=JSON.parse(await response.text());}catch(_){fail('GFM returned a non-JSON response.');}
        if(body.type!=='FeatureCollection'||!Array.isArray(body.features)||!Array.isArray(body.links)||!Number.isSafeInteger(body.numberMatched)||body.numberMatched<0)fail('GFM metadata have an unexpected structure.');
        if(body.numberReturned!==undefined&&body.numberReturned!==body.features.length)fail('GFM returned-item counts disagree. Completeness is unverified.');
        requests.push({url,retrievedAt:new Date().toISOString(),httpStatus:response.status,numberMatched:body.numberMatched,returnedItems:body.features.length});
        return body;
      }
      let body=await readPage(urlFor(query,boxes[state.scopeIndex],state.token));
      if(state.expected!==null&&state.expected!==body.numberMatched)fail('GFM matching counts changed during pagination. Start a fresh search.');
      if(!body.links.some(l=>l.rel==='next')&&state.seenIds.length+body.features.length<body.numberMatched&&body.numberMatched<=1000){
        const retry=await readPage(urlFor(query,boxes[state.scopeIndex],null,1000));
        const all=new Set(retry.features.map(f=>f.id)), seen=new Set(state.seenIds);
        if(retry.numberMatched!==body.numberMatched||retry.links.some(l=>l.rel==='next')||all.size!==retry.numberMatched||
          all.size!==retry.features.length||![...seen,...body.features.map(f=>f.id)].every(id=>all.has(id)))fail('GFM holdings could not be reconciled. Completeness is unverified.');
        body={...retry,features:retry.features.filter(f=>!seen.has(f.id))};
        notes.push('Recovered a short final page by checking the complete set of item IDs against a larger provider response.');
      }
      const accepted=[],acceptedScenes=[],unresolved=[],ids=[],seen=new Set(state.seenIds),priorScopes=new Set(state.priorScopeIds);
      let missingAssets=state.missingAssets;
      for(const item of body.features) {
        const acquiredAt=utcTime(item.properties?.datetime);
        const itemUrl=sceneUrl(item.id);
        if(item.collection!=='GFM'||!itemUrl||!item.assets||typeof item.assets!=='object'||Array.isArray(item.assets)||!acquiredAt)fail('GFM returned an invalid item or another collection.');
        const date=acquiredAt.slice(0,10);
        if(date<query.start||date>query.end)fail('GFM returned an acquisition outside the requested UTC dates. No scenes from this page were accepted.');
        if(!overlapsSearchBox(item.bbox,boxes[state.scopeIndex]))fail('GFM did not supply a valid scene bounding box overlapping the requested envelope. No scenes from this page were accepted.');
        if(seen.has(item.id))fail('GFM repeated an item across pages. Completeness is unverified.');
        ids.push(item.id);seen.add(item.id);
        if(priorScopes.has(item.id))continue;
        // Some STAC tiles have a near-global unsplit bbox. It cannot confirm a
        // local match. Keep the provider record for review, without its files.
        if(item.bbox[item.bbox.length/2]-item.bbox[0]>180){
          unresolved.push({itemId:item.id,itemUrl,acquiredAt,bbox:item.bbox});
          continue;
        }
        const tile=typeof item.properties.Equi7Tile==='string' && item.properties.Equi7Tile.trim() || null;
        const parentProcessingVersion=typeof item.properties['processing:version']==='string' && item.properties['processing:version'].trim() || null;
        const missingAssetKeys=[];
        acceptedScenes.push({itemId:item.id,itemUrl,tile,acquiredAt,parentProcessingVersion,missingAssetKeys});
        for(const assetKey of profile.assetKeys) {
          const asset=item.assets[assetKey];if(!asset){missingAssets++;missingAssetKeys.push(assetKey);continue;}
          let target;try{target=new URL(asset.href);}catch(_){fail('GFM returned an invalid asset link.');}
          if(target.origin!=='https://data.eodc.eu'||target.username||target.password||!Array.isArray(asset.roles)||!asset.roles.includes('data'))fail('GFM returned an unexpected data asset.');
          accepted.push({id:item.id+'|'+assetKey,name:decodeURIComponent(target.pathname.split('/').pop()),url:target.href,...assetSupport(asset,assetKey,target),
            associatedAcquisitionTime:acquiredAt,parentProcessingVersion,tile,sizeBytes:null,
            checkedAt:new Date().toISOString(),authRequired:false,verificationLabel:'Live STAC metadata link; data pixels have not been inspected.',
            spatialDelivery:'Complete provider tile, not clipped to the project.',itemId:item.id,assetKey,assetDescription:asset.description||asset.title||assetKey,
            bbox:item.bbox,rasterBands:asset['raster:bands']||[],collection:'GFM'});
        }
      }
      const nextLinks=body.links.filter(l=>l.rel==='next');if(nextLinks.length>1)fail('GFM returned ambiguous pagination.');
      let nextToken=null;
      if(nextLinks.length) {
        const next=new URL(nextLinks[0].href);
        if(next.origin+next.pathname!==endpoint||next.username||next.password||next.searchParams.getAll('token').length!==1||(nextLinks[0].method&&nextLinks[0].method!=='GET'))fail('GFM returned an unsafe or unsupported continuation.');
        nextToken=next.searchParams.get('token');
        if(!nextToken||nextToken.length>=8192||/[\u0000-\u001f]/.test(nextToken)||state.seenTokens.includes(nextToken)||!ids.length)fail('GFM continuation did not progress.');
      }
      const total=state.seenIds.length+ids.length;
      if(total>body.numberMatched||(!nextToken&&total!==body.numberMatched)||(nextToken&&total>=body.numberMatched))fail('GFM page counts do not establish complete results.');
      files.push(...accepted);scenes.push(...acceptedScenes);
      result.unresolvedScenes=unresolved;
      state.uncertainFootprints+=unresolved.length;
      if(state.uncertainFootprints){
        result.footprintWarning=state.uncertainFootprints+(state.uncertainFootprints===1?' scene has':' scenes have')+' a bounding box wider than 180°. Check the native tile at the date line. These files are excluded from the download list.';
      }else if(!body.numberMatched&&!priorScopes.size&&state.scopeIndex===boxes.length-1&&nearDateLine(query)){
        result.footprintWarning='The GFM index can miss tiles crossing the date line. This empty search cannot rule out scenes here. Check the provider’s native tile index.';
      }
      if(result.footprintWarning)notes.push(result.footprintWarning);
      if(acceptedScenes.length&&!accepted.length)notes.push('Matching metadata had no supported final-layer files. This does not establish usable data.');
      result.missingAssets=missingAssets;
      if(missingAssets)notes.push(missingAssets+' requested final-layer asset link(s) were absent from matched STAC items. Listed files are retained; the requested layer set is incomplete even when all metadata pages have been read.');
      if(nextToken)state={...state,token:nextToken,seenTokens:[...state.seenTokens,nextToken],seenIds:[...state.seenIds,...ids],expected:body.numberMatched,missingAssets};
      else if(state.scopeIndex+1<boxes.length)state={...state,scopeIndex:state.scopeIndex+1,token:null,seenTokens:[],seenIds:[],priorScopeIds:[...new Set([...priorScopes,...seen])],expected:null,missingAssets};
      else {state=null;result.complete=missingAssets===0&&!result.footprintWarning;result.paginationComplete=true;}
      result.cursor=state;return result;
    } catch(error) {
      result.error={message:timedOut?'GFM file search timed out. Retry this page.':error.message};
      result.cancelled=options.signal?.aborted===true||(!timedOut&&error.name==='AbortError');return result;
    } finally {clearTimeout(timer);options.signal?.removeEventListener('abort',abort);}
  }
  const api={discover,groupScenes,sceneFacts,layerLabel,processingSource,requestURLs:query=>scopes(query).map(box=>urlFor(query,box))};
  root.SiteStacAccess=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
