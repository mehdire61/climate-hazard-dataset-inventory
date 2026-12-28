/* Share links carry inputs. Project files can also carry explicitly kept historical summaries. */
(function(root){
  'use strict';
  const MAX_BYTES=8*1024*1024,MAX_LINK=12000;
  const MAX_FORMATTED_BYTES=2*MAX_BYTES;
  const fileSizeError='Project files are limited to 8 MiB of JSON content. Older formatted area projects can use up to 16 MiB on disk.';
  const byteLength=text=>new TextEncoder().encode(text).length;
  function boundary(query){
    const data=root.InventoryApp?.data||(typeof require==='function'?{geography:require('../data/geography.json'),countryBoundaries:require('../data/country-boundaries.json')}:{});
    const shape=JSON.stringify(query.geometry),same=g=>JSON.stringify(root.SiteGeometry.normalize(g))===shape;
    const saved=(data.geography?.examples||[]).find(a=>a.geometry&&a.source?.id===query.areaSource?.id&&same(a.geometry));
    if(saved)return {areaName:saved.name,areaSource:JSON.parse(JSON.stringify(saved.source))};
    const countries=data.countryBoundaries,areas=root.SiteAreas||(typeof require==='function'&&require('./areas.js'));
    const known=(countries && (areas?.countryFeatures(countries)||countries.features)||[]).find(f=>f.properties.id===query.areaSource?.id&&same(f.geometry));
    if(known)return {areaName:known.properties.name+' (generalized country boundary)',areaSource:{...countries.source,id:known.properties.id,kind:'country',generalized:true,processing:'Geometry matches this build’s bundled country boundary; source attribution restored from the bundle.'}};
    const source = query.areaSource || {};
    const census=source.censusKind||source.kind;
    if(typeof source.id==='string'&&(census==='county'&&/^\d{5}$/.test(source.id)||census==='place'&&/^\d{7}$/.test(source.id))){
      const hash=source.geometrySha256||source.reportedGeometrySha256;
      return {areaName:query.areaName,areaSource:{kind:'project-link',censusKind:census,id:source.id,layer:source.layer,
        reportedGeometrySha256:/^[a-f0-9]{64}$/.test(hash)?hash:null,
        note:'The saved project reports a Census boundary. Source attribution requires independent verification.'}};
    }
    if((source.kind==='user-upload'||source.kind==='project-link') && source.operation==='EPSG:1188'){
      const hash=source.geometrySha256||source.reportedGeometrySha256;
      return {areaName:query.areaName,areaSource:{kind:'project-link',operation:'EPSG:1188',
        reportedGeometrySha256:/^[a-f0-9]{64}$/.test(hash)?hash:null,
        processing:'Saved project reports NAD83 to WGS84 using EPSG:1188 (4 m accuracy). The supplied WGS84 polygon is used as stored; original upload attribution is unverified.'}};
    }
    const global=root.SiteGlobalBasins?.reported(source,query.geometry);
    if(global)return {areaName:query.areaName,areaSource:global};
    const hucKind = source.kind === 'project-link' ? source.hucKind : source.kind;
    if (['huc12','huc10','huc8','huc6','huc4','huc2'].includes(hucKind) && typeof source.id === 'string' &&
        /^\d+$/.test(source.id) && source.id.length === Number(hucKind.slice(3))) {
      const hash = source.reportedGeometrySha256 || source.geometrySha256;
      const responseHash = source.reportedResponseSha256 || source.request?.rawSha256;
      const retrieved = source.reportedRetrievedAt || source.retrievedAt;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(source.featureLoadDate) ? source.featureLoadDate : null;
      const offset = [0,0.00001,0.001,0.003,0.01].includes(source.maxAllowableOffsetDegrees) ? source.maxAllowableOffsetDegrees : null;
      const ringsDissolved = Number(hucKind.slice(3))<=6 && offset>0 && source.touchingRingsDissolved===true;
      const split=source.providerRingsSplit===true;
      return {areaName:query.areaName, areaSource:{kind:'project-link', ...(ringsDissolved ? {touchingRingsDissolved:true} : {}),...(split?{providerRingsSplit:true}:{}), hucKind, id:source.id, level:Number(hucKind.slice(3)),
        featureLoadDate:date, maxAllowableOffsetDegrees:offset, reportedGeometrySha256:/^[a-f0-9]{64}$/.test(hash) ? hash : null,
        reportedDataset:'USGS Watershed Boundary Dataset (WBD)', reportedResponseSha256:/^[a-f0-9]{64}$/.test(responseHash) ? responseHash : null,
        reportedRetrievedAt:typeof retrieved === 'string' && retrieved.length <= 32 && Number.isFinite(Date.parse(retrieved)) ? retrieved : null,
        note:'Saved project reports '+hucKind.toUpperCase()+' '+source.id+(offset > 0 ? ' at '+offset+'° screening tolerance' : '')+(ringsDissolved ? ' with touching rings dissolved' : split?' with provider rings split at repeated source vertices':'')+'. The saved polygon is used exactly as supplied. Re-select the unit from USGS to verify its attribution.'}};
    }
    return {areaName:query.areaName,areaSource:{kind:'project-link',note:'Boundary attribution supplied by a shared project; not verified by this build. The area name is user supplied. Re-select a named boundary to obtain source attribution.'}};
  }
  function speiInput(value,measurement){
    const directRecord=!value.measurement&&(value.hazard==='drought'||value.hazard==='');
    return (directRecord||value.hazard==='drought'&&measurement==='spei')&&value.selectedId==='spei_gd_v2'&&['5','30','90','180','360'].includes(value.speiWindow)
      ?{speiWindow:value.speiWindow}:{};
  }
  function validate(value,products,hazards=[]){
    if(!value||value.schema!=='climate-inventory-project/1'||!value.query)throw Error('This is not a supported inventory project file.');
    const raw=value.query,q={mode:raw.mode,start:raw.start,end:raw.end};
    if(raw.mode==='point')Object.assign(q,{lat:raw.lat,lon:raw.lon,radiusKm:raw.radiusKm??100});
    else if(raw.mode==='area')Object.assign(q,{geometry:raw.geometry,areaName:String(raw.areaName||'Project area').slice(0,200),areaSource:raw.areaSource||null,bufferKm:raw.bufferKm??0});
    else throw Error('Project location type must be point or area.');
    const errors=root.SiteScreening.validate(q);if(errors.length)throw Error(errors.join(' '));
    if(q.mode==='area'){q.geometry=root.SiteGeometry.normalize(q.geometry);Object.assign(q,boundary(q));}
    if(!products.includes(value.selectedId))throw Error('The selected dataset is not in this catalog.');
    const hazard=value.hazard===null?null:hazards.includes(value.hazard)?value.hazard:'';
    const shortlist=root.SiteShortlist||(typeof require==='function'&&require('./shortlist.js'));
    const selected=shortlist?.measurement(hazard,value.measurement);
    return {schema:'climate-inventory-project/1',query:q,selectedId:value.selectedId,hazard,...(selected?{measurement:selected[0]}:{}),...speiInput(value,selected?.[0]),...(value.selectionMode==='automatic'?{selectionMode:'automatic'}:{})};
  }
  function serialize(value){
    // openFile returns the recorded selection history for display and editing.
    if(value?.keptLineage){
      const {keptLineage,sharedInputs,sharedInputEvidence,...project}=value;
      const kept=root.SiteKeptResults||(typeof require==='function'&&require('./kept-results.js'));
      value={...project,...kept.lineageExport(project.keptResults||[],keptLineage)};
    }
    const formatted=JSON.stringify(value,null,2);
    if(byteLength(formatted)<=MAX_BYTES)return formatted;
    const compact=JSON.stringify(value);
    if(byteLength(compact)>MAX_BYTES){
      if(value?.keptResults?.length>1)throw Error('This project exceeds the 8 MiB save limit. All results remain open. Keep the original file. '+
        'In Kept results, use Remove only for items already saved in a project file. Choose Save reopenable project and give the smaller file a new name. '+
        'Reopen the original for each remaining group.');
      throw Error(fileSizeError);
    }
    return compact;
  }
  function readFileValue(text){
    if(typeof text!=='string'||text.length>MAX_FORMATTED_BYTES)throw Error(fileSizeError);
    const bytes=byteLength(text);
    if(bytes<=MAX_BYTES)return JSON.parse(text);
    // Earlier exports indented every coordinate in an otherwise valid area project.
    if(bytes>MAX_FORMATTED_BYTES||!text.trimStart().startsWith('{'))throw Error(fileSizeError);
    const value=JSON.parse(text);
    if(value?.schema!=='climate-inventory-project/1'||value.query?.mode!=='area'||byteLength(JSON.stringify(value))>MAX_BYTES)throw Error(fileSizeError);
    return value;
  }
  function parse(text,products,hazards){return validate(readFileValue(text),products,hazards);}
  function key(value){
    const q=value.query;
    const query=q.mode==='area'?{mode:'area',start:q.start,end:q.end,bufferKm:q.bufferKm??0,geometry:{type:q.geometry.type,coordinates:q.geometry.coordinates}}:{mode:'point',start:q.start,end:q.end,lat:q.lat,lon:q.lon,radiusKm:q.radiusKm??100};
    return JSON.stringify({query,selectedId:value.selectedId,hazard:value.hazard===null?null:value.hazard||'',...(value.measurement?{measurement:value.measurement}:{}),...speiInput(value,value.measurement),...(value.selectionMode==='automatic'?{selectionMode:'automatic'}:{})});
  }
  const verifiedShapes=new WeakMap();
  const linkPrefix='#site-check?project=';
  function hucReference(query) {
    const source=query.areaSource||{}, kind=source.hucKind||source.kind, hash=source.geometrySha256||source.reportedGeometrySha256;
    const areas=root.SiteAreas||(typeof require==='function' && require('./areas.js'));
    if (!/^huc(2|4|6|8|10|12)$/.test(kind)||typeof source.id!=='string'||!/^\d+$/.test(source.id)||source.id.length!==Number(kind.slice(3))||!/^[a-f0-9]{64}$/.test(hash)) return null;
    const offset=source.maxAllowableOffsetDegrees;
    if (offset!==0 && offset!==areas.screeningOffset(kind)) return null;
    return {kind,id:source.id,detail:offset===0?'full':'screening',sha256:hash};
  }
  function fragment(project) {
    const {schema,query,selectedId,hazard,selectionMode,measurement}=project;
    const value={schema,query,selectedId,hazard,...(selectionMode?{selectionMode}:{}),...(measurement?{measurement}:{}),...speiInput(project,measurement)};
    const q=value.query, ref=q.mode==='area' && hucReference(q);
    const basin=q.mode==='area' && q.areaSource?.kind==='global-basin' && root.SiteGlobalBasins?.verifiedReference(q.geometry);
    if(basin && basin.id===q.areaSource.id && basin.layer===q.areaSource.layer){
      const {start,end,bufferKm}=q;
      return linkPrefix+encodeURIComponent(JSON.stringify({...value,schema:'climate-inventory-basin-link/1',query:{mode:'area',start,end,bufferKm},basin}));
    }
    const json=JSON.stringify(value);
    if(json.length+linkPrefix.length<=MAX_LINK) {
      const inline=linkPrefix+encodeURIComponent(json);
      if(inline.length<=MAX_LINK) return inline;
    }
    if(ref && (q.areaSource.kind===ref.kind || verifiedShapes.get(q.geometry)===ref.sha256)) {
      const {start,end,bufferKm}=q;
      return linkPrefix+encodeURIComponent(JSON.stringify({...value,schema:'climate-inventory-huc-link/1',query:{mode:'area',start,end,bufferKm},huc:ref}));
    }
    throw Error('This boundary is too detailed for a reliable link. Download the project file to share its full geometry.');
  }
  async function shareFragment(value) {
    const q=value.query,ref=q.mode==='area' && q.areaSource?.kind==='project-link' && hucReference(q);
    if(ref && !verifiedShapes.has(q.geometry)) {
      const areas=root.SiteAreas||(typeof require==='function' && require('./areas.js'));
      if(await areas.sha256(JSON.stringify(q.geometry))===ref.sha256) verifiedShapes.set(q.geometry,ref.sha256);
    }
    return fragment(value);
  }
  async function openLink(text,products,hazards,options={}) {
    const value=JSON.parse(text);
    if(value?.schema==='climate-inventory-basin-link/1'){
      const ref=value.basin,q=value.query,basins=root.SiteGlobalBasins;
      if(!basins||!basins.reference({...ref,geometrySha256:ref?.sha256})||q?.mode!=='area'||!products.includes(value.selectedId))
        throw Error('Invalid global basin reference or unavailable edition.');
      const area=await basins.load(ref.layer,ref.id,options);
      if(area.source.geometrySha256!==ref.sha256)throw Error('Global basin checksum mismatch. Use the saved project for the original polygon.');
      const result=validate({...value,schema:'climate-inventory-project/1',query:{...q,geometry:area.geometry,areaName:area.name,areaSource:area.source}},products,hazards);
      result.query.areaSource=area.source;return result;
    }
    if(value?.schema!=='climate-inventory-huc-link/1') return openFile(text,products,hazards,false,options);
    const ref=value.huc, q=value.query;
    if(!ref || !/^huc(2|4|6|8|10|12)$/.test(ref.kind) || typeof ref.id!=='string' || !/^\d+$/.test(ref.id) ||
        ref.id.length!==Number(ref.kind.slice(3)) || !['full','screening'].includes(ref.detail) ||
        !/^[a-f0-9]{64}$/.test(ref.sha256) || q?.mode!=='area' || !products.includes(value.selectedId))
      throw Error('Invalid shared HUC reference.');
    const areas=root.SiteAreas||(typeof require==='function' && require('./areas.js'));
    const area=await areas.load({kind:ref.kind,id:ref.id},{...options,wbdDetail:ref.detail});
    if(area.source.geometrySha256!==ref.sha256) throw Error('The USGS boundary has changed or its geometry could not be verified. Open the sender’s project file to use the original boundary.');
    const project=validate({...value,schema:'climate-inventory-project/1',query:{...q,geometry:area.geometry,areaName:area.name,areaSource:area.source}},products,hazards);
    project.query.areaSource=area.source;
    return project;
  }
  async function openFile(text,products,hazards,includeEvidence=true,options={}){
    const value=readFileValue(text),s=value?.query?.areaSource;
    if(options?.fromFilePicker&&value?.schema!=='climate-inventory-project/1'){
      throw Error('Choose the saved project file, usually inventory-project.json, to reopen the site and kept results. Read screening evidence, observations, provenance and provider requests separately in a text editor.');
    }
    const app=root.InventoryApp;
    if(s?.id && app?.loadReference && app.data.geography.examples.some(a=>!a.geometry&&a.source?.id===s.id)){
      try{app.data.geography.examples=await app.loadReference('saved-areas');}
      catch{/* The embedded polygon still goes through the normal source checks. */}
    }
    const withEvidence=async result=>{
      if(result.query.mode==='area' && s?.kind==='state'){
        const areas=root.SiteAreas||(typeof require==='function'&&require('./areas.js'));
        await areas.restoreState(result.query,s.id);
      }else if(result.query.mode==='area' && (result.query.areaSource?.censusKind||result.query.areaSource?.hucKind)){
        const areas=root.SiteAreas||(typeof require==='function'&&require('./areas.js'));
        await areas.restoreNamed(result.query,result.query.areaSource,options);
      }
      if(includeEvidence&&value.keptResults!==undefined){
        const kept=root.SiteKeptResults||(typeof require==='function'&&require('./kept-results.js'));
        Object.assign(result,await kept.open(value,result.query,products));
      }
      return result;
    };
    if(value?.query?.mode!=='area'||s?.kind!=='global-basin')return withEvidence(validate(value,products,hazards));
    let area,warning;
    try{
      if(!root.SiteGlobalBasins.reference(s))throw Error('This source edition is unavailable in this release.');
      const packaged=await root.SiteGlobalBasins.load(s.layer,s.id);
      const areas=root.SiteAreas||(typeof require==='function'&&require('./areas.js'));
      if(s.geometrySha256!==packaged.source.geometrySha256||await areas.sha256(JSON.stringify(value.query.geometry))!==s.geometrySha256)
        throw Error('The embedded polygon or its claimed checksum differs from the packaged edition.');
      area=packaged;value.query.geometry=packaged.geometry;
    }catch(error){warning=error.message;}
    const result=validate(value,products,hazards);
    if(area)Object.assign(result.query,{areaName:area.name,areaSource:area.source});
    else if(result.query.areaSource)result.query.areaSource.note=(result.query.areaSource.note||'')+' '+warning;
    return withEvidence(result);
  }
  const api={validate,parse,openFile,serialize,fragment,shareFragment,openLink,key,MAX_BYTES,MAX_FORMATTED_BYTES,fileSizeError};root.SiteProjectState=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
