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
  function observationFacts(id,entries){
    const f=Object.fromEntries(entries),daily=id==='ghcn_daily',key=f['Series ID'];
    return entries.filter(([label])=>{
      if(label==='QC flags')return daily;
      if(label==='Trace')return daily&&['PRCP','SNOW','SNWD'].includes(key);
      if(['Presumed zero','Multi-day reports'].includes(label))return daily&&['PRCP','SNOW'].includes(key);
      if(label==='H-flagged zero with unknown amount')return daily&&key==='PRCP';
      return true;
    }).map(([label,value])=>{
      if(label==='QC flags')return ['Rows with a GHCN quality flag',value];
      if(label==='Time convention'&&id==='noaa_coops_water_level'&&value==='GMT / UTC')return [label,'UTC'];
      return [label,value];
    });
  }
  function flagGuide(item){
    const f=Object.fromEntries(item.facts),counts=f['Provider flag counts']||'';
    if(item.productId==='noaa_coops_water_level'&&counts){
      const notes=[];
      if(counts.includes('quality=v'))notes.push('quality=v means verified.');
      if(counts.includes('quality=p'))notes.push('quality=p means preliminary.');
      if(counts.includes('dataFlags=')&&f['Sampling product']==='water_level'){
        if(counts.includes('quality=v'))notes.push('For verified six-minute values, a 1 in the first position marks an inferred value.');
        if(counts.includes('quality=p'))notes.push('For preliminary six-minute values, the first data flag counts one-second samples outside three standard deviations.');
        notes.push('In the next three positions, a 1 marks an exceeded flat, rate-of-change or expected water-level limit, in that order.');
      }
      if(counts.includes('dataFlags=')&&f['Sampling product']==='hourly_height')notes.push('The two hourly flags indicate an inferred value and an exceeded expected water-level limit, respectively.');
      return {text:notes.join(' '),url:'https://api.tidesandcurrents.noaa.gov/api/prod/responseHelp.html'};
    }
    if(item.productId==='ghcn_daily'&&(counts||f['Peak flags'])){
      const notes=[];
      if(counts.includes('sourceFlag=X'))notes.push('Source flag X identifies the U.S. First-Order Summary of the Day (DSI-3210).');
      if(/"observationTime"\s*:\s*"2400"/.test(f['Peak flags']))notes.push('Observation time 2400 means midnight at the end of the provider’s reporting day.');
      return {text:notes.join(' '),url:'https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt'};
    }
    return null;
  }
  function observation(sample,series,id){
    const prov=sample.provenance||{},w=sample.window||{},station=sample.station;
    const entries=[['Station',station.name],['Station ID',station.id],['Station location',[station.lat,station.lon].filter(Number.isFinite).join(', ')],
      ['Retrieved period',[w.startTime||w.start,w.endTime||w.end].filter(Boolean).join(' to ')],['Time convention',prov.timeConvention],
      ['Retrieved at',sample.requests?.at(-1)?.retrievedAt||prov.retrievedAt],['Datum',prov.datumCode||prov.datum],
      ['Sampling product',w.product],['Raw response SHA-256',prov.rawSha256],['Extract SHA-256',prov.extractSha256]];
    if(!series)return observationFacts(id,facts([...entries,['Observation series','No series returned']]));
    const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
    const m=chart.model(series,w,id),flags=new Map();
    for(const row of m.rows)for(const [key,value] of Object.entries(row.flags||{})){
      if(['attributes','sigma','observationTime'].includes(key)||value===null||value==='')continue;
      const label=key+'='+String(value);flags.set(label,(flags.get(label)||0)+1);
    }
    return observationFacts(id,facts([...entries,['Variable / statistic',series.label],['Series ID',series.key],['Units',series.unit],
      ['Sampling interval',m.cadence?m.cadence/60000+' min':'Irregular or unknown'],['Returned rows',m.rows.length],['Numeric values',m.numeric.length],
      ['Expected slots',m.expected??'Unknown'],['Quantified values',m.quantifiedCount],['Missing slots',m.missing?.length??'Unknown'],
      ['QC flags',m.failedCount],['Trace',m.traceCount],['Presumed zero',m.presumedZeroCount],['H-flagged zero with unknown amount',m.ambiguousRainCount],
      ['Multi-day reports',m.multiDay.length],['Highest quantified value',m.peak?.value],['Peak observation time',m.peak?.time],
      ['Peak flags',m.peak?.flags?JSON.stringify(m.peak.flags):null],[m.lowerBound?'Lower-bound subtotal':m.complete?'Reported total':'Reported subtotal',m.sum],
      ['Provider flag counts',[...flags].map(([label,count])=>label+' ('+count+')').join(', ')]]));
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
  const era5Water=['era5_single_level_water_balance','era5_land_water_balance'];
  // A single group covers pairs within it. Two groups cover only pairs across them.
  const inputRelationships=[
    [['chirps_v3_daily_sat','chirps_v3_daily_rnl'],'CHIRPS v3 Final SAT and RNL share the five-day rainfall total. SAT uses IMERG Late V07 and RNL uses ERA5 to distribute that total across days.'],
    [['chirps_v3_daily_rnl'],'CHIRPS v3 RNL uses ERA5 precipitation for daily partitioning. ERA5 also supplies atmospheric forcing to ERA5-Land.',era5Water],
    [['chirps_v3_daily_sat'],'CHIRPS v3 SAT uses historical ERA5 gap filling where satellite inputs were missing. Its daily partitioning uses IMERG Late V07. ERA5-Land also draws on ERA5 forcing.',era5Water],
    [era5Water,'ERA5-Land uses ERA5 atmospheric forcing. Agreement between their water-balance fields can reflect this common input.'],
    [['spei_gd_v1'],'SPEI-GD uses ERA5 precipitation and potential evapotranspiration calculated from ERA5-Land meteorology.',era5Water],
    [['smap_l3_enhanced_surface_moisture','smap_l4_surface_rootzone_moisture'],'SMAP L3 and L4 share SMAP radiometer information when observations are available. L4 also uses a land model and meteorological forcing.'],
    [['nrcs_snotel_daily_swe','nohrsc_snodas_daily_swe'],'SNODAS can incorporate SNOTEL snow observations. Check whether the selected station and date contributed to the analysis.'],
    [['prism_conus_daily_ppt','gridmet_daily_precipitation','nldas2_hourly_forcing_precip'],'gridMET uses PRISM spatial information and NLDAS-2 inputs. NLDAS-2 CONUS precipitation uses CPC gauge analyses adjusted with PRISM climatology. Gauge and spatial signals can overlap.'],
    [['prism_conus_daily_ppt','stage_iv'],'From January 2002 in the central and eastern U.S., PRISM daily precipitation can include Stage IV blended with climatologically aided station interpolation. The Stage IV weight varies by grid cell from 0 to 1.'],
    [['prism_conus_daily_ppt','mrms_radaronly_qpe'],'From July 2020 in the central and eastern U.S., PRISM uses 24-hour radar-only MRMS precipitation (12 UTC to 12 UTC) in place of Stage II Unbiased to estimate the weight assigned to Stage IV. Check the MRMS accumulation and dates for your comparison.'],
    [['openet_ensemble_monthly_v2','gridmet_daily_precipitation'],'OpenET ensemble members use shared meteorological inputs including gridMET. Check which forcing the selected member used.'],
    [['noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot'],'NOAA Atlas 14 and the Atlas 15 Montana pilot can share historical precipitation gauges within their overlapping coverage.'],
    [['gesla3','gesla41','noaa_coops_water_level','psmsl_rlr'],'Sea-level archives can contain observations from the same original tide gauge. Match station, period, datum and aggregation before treating records as independent.'],
    [['swot_raster_d','swot_riversp_d'],'SWOT Raster and RiverSP share SWOT pixel-cloud retrievals. River reaches and raster cells represent different spatial supports.'],
    [['dfo_event_archive','gfd_modis_v1'],'The Global Flood Database used Dartmouth Flood Observatory events to select floods for MODIS mapping. Their event coverage is linked.'],
    [['ibtracs_v04r01','hurdat2'],'IBTrACS incorporates NHC best tracks also reported in HURDAT2. Check the storm, basin and source agency.'],
    [['mrms_radaronly_qpe','mrms_multisensor_qpe'],'MRMS RadarOnly and MultiSensor share radar inputs. MultiSensor can also use gauges and other adjustments.'],
    [['ghcnh_hourly','isd_global_hourly','ghcn_daily'],'GHCNh incorporates ISD holdings. These NOAA hourly and daily archives can share stations and source reports. Match the observation and its reporting period.'],
    [['grdc_discharge','gsim_indices'],'GSIM indices can derive from discharge records held by GRDC. Match the original gauge and record period.'],
    [['modis_active_fire_standard','mcd64a1','gfed_5_1','gfed4_1s_legacy'],'MODIS active-fire and burned-area observations contribute to this product family. GFED versions also model fuel consumption and emissions. Input overlap depends on edition and period.'],
    [['ncei_storm_events_hail','ncei_storm_events_tornado','ncei_storm_events_thunderstorm_wind'],'The selected NOAA Storm Events views draw from one NWS Storm Data reporting collection.']
  ];
  function sharedInputs(items){
    const notes=[],stations=new Map();
    for(const item of items){
      if(!['Station observations','Saved observation example'].includes(item.kind))continue;
      const f=Object.fromEntries(item.facts),id=f['Station ID'];
      if(!id)continue;
      const key=JSON.stringify([item.productId,id]);
      if(!stations.has(key))stations.set(key,{id,name:f.Station,datums:new Set(),count:0});
      const station=stations.get(key);station.count++;if(f.Datum)station.datums.add(f.Datum);
    }
    for(const {id,name,datums,count} of stations.values())if(count>1)
      notes.push(count+' kept observations use the same station and product at '+[name,id].filter(Boolean).join(' · ')+'. '+(datums.size>1?'The recorded vertical datums are '+[...datums].join(' and ')+'. ':'')+'Check the dates, variable and reference before counting independent observations.');
    const ids=[...new Set(items.map(r=>r.productId))],covered=new Set();
    for(const [left,note,right=left] of inputRelationships){
      let matched=false;
      for(const a of left)for(const b of right)if(a!==b&&ids.includes(a)&&ids.includes(b)){
        covered.add([a,b].sort().join('|'));matched=true;
      }
      if(matched)notes.push(note);
    }
    if(covered.size<ids.length*(ids.length-1)/2)notes.push('Other pairwise input relationships in this selection have not been established here. Review the shared-input note for each product.');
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
  const api={schema,facts,observation,observationFacts,flagGuide,footprint,scopeLabel,sourceUrl,validate,sharedInputs,open};
  root.SiteKeptResults=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
