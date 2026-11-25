/* Historical summaries deliberately stay separate from live availability and input-only links. */
(function(root){
  'use strict';
  const schema='climate-inventory-kept-result/1';
  const kinds=['Catalog screening','Station directory','Station observations','Station observation check','Provider check unresolved','Saved observation example','Provider file listing','Prepared request','Listed file','Prepared file link'];
  const digest=/^[0-9a-f]{64}$/;
  function sourceUrl(value){
    try{
      const u=new URL(value);
      if(u.protocol!=='https:'||u.username||u.password||[...u.searchParams.keys()].some(key=>/token|signature|credential|password|api[_-]?key|^sig$|^x-amz-/i.test(key)))return '';
      return u.href;
    }catch(_){return '';}
  }
  function facts(entries){return entries.filter(([,value])=>value!==undefined&&value!==null&&value!=='').map(([key,value])=>[key,String(value)]);}
  function observation(sample,series,id){
    const prov=sample.provenance||{},w=sample.window||{},station=sample.station;
    const entries=[['Station',station.name],['Station ID',station.id],['Station location',[station.lat,station.lon].filter(Number.isFinite).join(', ')],
      ['Retrieved period',[w.startTime||w.start,w.endTime||w.end].filter(Boolean).join(' to ')],['Time convention',prov.timeConvention],
      ['Retrieved at',sample.requests?.at(-1)?.retrievedAt||prov.retrievedAt],['Datum',prov.datumCode||prov.datum],
      ['Sampling product',w.product],['Raw response SHA-256',prov.rawSha256],['Extract SHA-256',prov.extractSha256]];
    if(!series)return facts([...entries,['Observation series','No series returned']]);
    const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
    const m=chart.model(series,w,id),flags=new Map();
    for(const row of m.rows)for(const [key,value] of Object.entries(row.flags||{})){
      if(['attributes','sigma','observationTime'].includes(key)||value===null||value==='')continue;
      const label=key+'='+String(value);flags.set(label,(flags.get(label)||0)+1);
    }
    return facts([...entries,['Variable / statistic',series.label],['Series ID',series.key],['Units',series.unit],
      ['Sampling interval',m.cadence?m.cadence/60000+' min':'Irregular or unknown'],['Returned rows',m.rows.length],['Numeric values',m.numeric.length],
      ['Expected slots',m.expected??'Unknown'],['Quantified values',m.quantifiedCount],['Missing slots',m.missing?.length??'Unknown'],
      ['QC flags',m.failedCount],['Trace',m.traceCount],['Presumed zero',m.presumedZeroCount],['H-flagged zero with unknown amount',m.ambiguousRainCount],
      ['Multi-day reports',m.multiDay.length],['Highest quantified value',m.peak?.value],['Peak observation time',m.peak?.time],
      ['Peak flags',m.peak?.flags?JSON.stringify(m.peak.flags):null],[m.lowerBound?'Lower-bound subtotal':m.complete?'Reported total':'Reported subtotal',m.sum],
      ['Provider flag counts',[...flags].map(([label,count])=>label+' ('+count+')').join(', ')]]);
  }
  function footprint(q,hash){
    if(q.mode==='point')return {mode:'point',lat:q.lat,lon:q.lon,radiusKm:q.radiusKm,start:q.start,end:q.end};
    if(!digest.test(hash))throw Error('A verified boundary fingerprint is required. Open this build locally or through HTTPS and retry.');
    const basin=root.SiteGlobalBasins?.verifiedReference(q.geometry);
    return {mode:'area',areaName:q.areaName||'Project area',boundaryId:String(q.areaSource?.id||''),geometrySha256:hash,bufferKm:q.bufferKm||0,start:q.start,end:q.end,...(basin?{basin}:{})};
  }
  function scopeLabel(s){
    return (s.mode==='point'?s.lat+', '+s.lon+' · '+s.radiusKm+' km station radius':s.areaName+(s.boundaryId?' · '+s.boundaryId:'')+' · '+s.bufferKm+' km station buffer · SHA-256 '+s.geometrySha256)+' · '+s.start+' to '+s.end;
  }
  function validate(value,products){
    const text=v=>typeof v==='string'&&v.length<=32768;
    const invalid=()=>{throw Error('This project contains an invalid kept result or footprint.');};
    const v=value,s=v?.scope;
    if(v?.schema!==schema||!products.includes(v.productId)||!kinds.includes(v.kind)||![v.productName,v.edition,v.build,v.note].every(text)||
      !Number.isFinite(Date.parse(v.keptAt))||!s||!Array.isArray(v.facts)||!v.facts.every(f=>Array.isArray(f)&&f.length===2&&f.every(text))||
      !Array.isArray(v.sources)||!v.sources.every(url=>typeof url==='string'&&url===sourceUrl(url)&&!!url))invalid();
    if(![s.start,s.end].every(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d)||s.start>s.end)invalid();
    let scope;
    if(s.mode==='point'&&Number.isFinite(s.lat)&&Math.abs(s.lat)<=90&&Number.isFinite(s.lon)&&Math.abs(s.lon)<=180&&Number.isFinite(s.radiusKm)&&s.radiusKm>=0)scope=footprint(s);
    else if(s.mode==='area'&&text(s.areaName)&&text(s.boundaryId)&&digest.test(s.geometrySha256)&&Number.isFinite(s.bufferKm)&&s.bufferKm>=0)scope={mode:'area',start:s.start,end:s.end,areaName:s.areaName,boundaryId:s.boundaryId,geometrySha256:s.geometrySha256,bufferKm:s.bufferKm};
    else invalid();
    if(s.basin){
      const b=s.basin;
      if(s.mode!=='area'||b.id!==s.boundaryId||b.sha256!==s.geometrySha256||!['mrb','l5','l6'].includes(b.layer)||![b.edition,b.revision].every(text))invalid();
      scope.basin={layer:b.layer,id:b.id,revision:b.revision,edition:b.edition,sha256:b.sha256};
    }
    return {schema,productId:v.productId,productName:v.productName,edition:v.edition,build:v.build,keptAt:v.keptAt,kind:v.kind,scope,facts:v.facts.map(f=>[...f]),sources:[...v.sources],note:v.note};
  }
  function sharedInputs(items){
    const ids=new Set(items.map(r=>r.productId));
    if(ids.size<2)return [];
    const notes=[];
    if(ids.has('chirps_v3_daily_rnl')&&ids.has('chirps_v3_daily_sat'))notes.push('CHIRPS v3 Final SAT and RNL share the five-day rainfall total. SAT uses IMERG Late V07 and RNL uses ERA5 to distribute that total across days. Agreement on the five-day total is expected.');
    if(ids.size>2||!notes.length)notes.push('Other pairwise input relationships in this selection have not been established here. Review the shared-input note for each product.');
    return notes;
  }
  async function open(value,query,products){
    if(value.keptResults===undefined)return {};
    if(!Array.isArray(value.keptResults))throw Error('Invalid list of kept results.');
    const keptResults=value.keptResults.map(v=>validate(v,products)),keptFootprints={};
    const hashes=new Set(keptResults.filter(r=>r.scope.mode==='area').map(r=>r.scope.geometrySha256));
    const areas=root.SiteAreas||(typeof require==='function'&&require('./areas.js'));
    const current=hashes.size&&query.mode==='area'?await areas.sha256(JSON.stringify(query.geometry)):null;
    for(const hash of hashes){
      if(hash===current){keptFootprints[hash]=query.geometry;continue;}
      const raw=value.keptFootprints?.[hash];
      if(!raw||await areas.sha256(JSON.stringify(raw))!==hash)throw Error('A kept result’s boundary is missing or does not match its SHA-256.');
      const ref=keptResults.find(r=>r.scope.geometrySha256===hash&&r.scope.basin)?.scope.basin;
      if(ref&&root.SiteGlobalBasins?.reference({...ref,geometrySha256:hash})){
        try{const bundled=await root.SiteGlobalBasins.load(ref.layer,ref.id);
          if(bundled.source.geometrySha256===hash){keptFootprints[hash]=bundled.geometry;continue;}
        }catch(_){ /* The original embedded geometry can still be validated offline. */ }
      }
      keptFootprints[hash]=root.SiteGeometry.normalize(raw);
    }
    return {keptResults,keptFootprints};
  }
  const api={schema,facts,observation,footprint,scopeLabel,sourceUrl,validate,sharedInputs,open};
  root.SiteKeptResults=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
