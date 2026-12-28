/* Kept summaries and selected readings stay separate from live availability and input-only links. */
(function(root){
  'use strict';
  const schema='climate-inventory-kept-result/1';
  const kinds=['Catalog screening','Station directory','Station observations','Station observation check','Provider check unresolved','Saved observation example','Provider file listing','Prepared request','Listed file','Prepared file link'];
  const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
  function sourceUrl(value){
    try{
      const u=new URL(value);
      if(u.protocol!=='https:'||u.username||u.password||[...u.searchParams.keys()].some(key=>/token|signature|credential|password|api[_-]?key|^sig$|^x-amz-/i.test(key)))return '';
      return u.href;
    }catch(_){return '';}
  }
  function facts(entries){return entries.filter(([,value])=>value!==undefined&&value!==null&&value!=='').map(([key,value])=>[key,String(value)]);}
  // Normalize only the displayed epoch. Keep the provider's original value in project files.
  const displayEpoch=value=>value?.replace(/^(\d{4})\s*[-–]\s*(\d{4})$/,'$1–$2');
  const km2PerMi2=2.589988110336;
  const metricAreaFormat=new Intl.NumberFormat('en-US',{maximumSignificantDigits:3});
  const metricArea=mi2=>' ('+metricAreaFormat.format(mi2*km2PerMi2)+' km²)';
  // Keep native values in saved projects. Convert exact USGS area fields only when displayed.
  function displayArea(label,value){
    if(!['Gauge drainage area (USGS)','Contributing area (USGS)','Project polygon area (unbuffered)'].includes(label))return value;
    const match=/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?) mi²$/.exec(value);
    if(!match)return value;
    const mi2=Number(match[1].replaceAll(',',''));
    return Number.isFinite(mi2*km2PerMi2)?value+metricArea(mi2):value;
  }
  function observationFacts(id,entries){
    const f=Object.fromEntries(entries),daily=id==='ghcn_daily',key=f['Series ID'];
    return entries.filter(([label])=>{
      if(label==='QC flags')return daily;
      if(label==='Trace')return daily&&['PRCP','SNOW','SNWD'].includes(key);
      if(['Presumed zero','Multi-day reports'].includes(label))return daily&&['PRCP','SNOW'].includes(key);
      if(label==='H-flagged zero with unknown amount')return daily&&key==='PRCP';
      return true;
    }).map(([label,value])=>{
      if(id==='cems_gfm'&&label==='Files loaded')return ['File links listed',value];
      if(label==='QC flags')return ['Rows with a GHCN quality flag',value];
      if(label==='Sampling interval'&&value==='1440 min')return [label,'1 day'];
      if(label==='Time convention'&&id==='noaa_coops_water_level'&&value==='GMT / UTC')return [label,'UTC'];
      return [label,value];
    });
  }
  // Saved keys and tie text are checked against the original series when a project reopens.
  function displayObservationFacts(item){
    const rows=observationFacts(item.productId,item.facts);
    const fields=Object.fromEntries(rows);
    if(item.productId==='ghcn_daily'&&item.kind==='Station directory'&&fields.Directory==='Completed search'&&
        fields['Stations listed']==='0'&&!(Number(fields['Provider metadata rows'])>0)){
      // A legacy zero-candidate summary cannot establish what NOAA returned.
      return rows.map(([key,value])=>[key,key==='Directory'?'Saved empty search · Coverage unresolved':
        key==='Directory screening'?'No candidates were saved. Check the NOAA station file or a known station ID before excluding GHCN-Daily.':value]);
    }
    if(item.productId==='noaa_coops_water_level'&&item.observations){
      // Use each row's own status. Marginal flag counts cannot distinguish mixed preliminary and verified series.
      const codec=root.SiteKeptSeries||(typeof require==='function'&&require('./kept-series.js'));
      const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
      const {series,window}=codec.unpack(item.observations,item);
      const m=chart.model(series,window,item.productId);
      if(m.inferredCount)rows.push(['Inferred heights',String(m.inferredCount)]);
      const status=m.peak&&chart.waterStatus(series.key,m.peak.flags);
      if(status?.length)rows.push(['Status at displayed maximum',status.join(' · ')]);
    }
    if(item.productId!=='usgs_streamflow')return rows;
    if(!/^Daily mean discharge(?: · series .+)?$/.test(fields['Variable / statistic']))return rows;
    const tie=/^(\d+) tied observations\. Peak time and flags refer to the first\.$/.exec(fields['Tied maximum']);
    const shown=[];
    for(const [key,value] of rows){
      if(key==='Highest quantified value')shown.push(['Highest reported daily mean',value]);
      else if(key==='Peak observation time')shown.push([tie?'First date of highest reported daily mean':'Date of highest reported daily mean',value]);
      else if(key==='Tied maximum'&&tie)shown.push(['Tied highest daily mean',tie[1]+' tied observations']);
      else if(key==='Peak flags'){
        const label=tie?'Flags on the first tied record':'Flags on that daily mean';
        let flags;
        try{flags=JSON.parse(value);}catch(_){ /* Older summaries can contain plain text. */ }
        const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
        const status=chart.usgsStatus({approvalStatus:typeof flags?.approvalStatus==='string'?flags.approvalStatus:null,qualifier:flags?.qualifier});
        if(status.length)shown.push([label,status.join(' · ')]);
        shown.push([status.length?'Raw '+label.toLowerCase():label,value]);
      }else shown.push([key,value]);
    }
    if(item.observations&&Number(fields['Missing slots'])>0){
      const codec=root.SiteKeptSeries||(typeof require==='function'&&require('./kept-series.js'));
      const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
      const {series,window}=codec.unpack(item.observations,item);
      const dates=chart.missingDailyDates(chart.model(series,window,item.productId));
      if(dates)shown.push(['Missing daily means on',dates]);
    }
    return shown;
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
    const availability=prov.coopsAvailability,meta=availability?.datumMetadata;
    const epoch=String(meta?.epoch||'').trim();
    const tidalEpoch=id==='noaa_coops_water_level'&&availability?.metadataStatus==='ok'&&
      availability.stationId===station.id&&availability.datumTableStatus==='listed'&&
      ['MSL','MHHW','MHW','MTL','MLW','MLLW'].includes(prov.datumCode)&&meta?.sourceNames?.includes(prov.datumCode)&&
      /^[12]\d{3}\s*[-–]\s*[12]\d{3}$/.test(epoch);
    const entries=[['Station',station.name],['Station ID',station.id],['Station location',[station.lat,station.lon].filter(Number.isFinite).join(', ')],
      ['Retrieved period',[w.startTime||w.start,w.endTime||w.end].filter(Boolean).join(' to ')],['Time convention',prov.timeConvention],
      ['Retrieved at',sample.requests?.at(-1)?.retrievedAt||prov.retrievedAt],['Datum',prov.datumCode||prov.datum],
      ['NOAA datum-table epoch',tidalEpoch?epoch:null],['Sampling product',w.product],
      ['Raw response SHA-256',prov.rawSha256],['Extract SHA-256',prov.extractSha256]];
    if(!series)return observationFacts(id,facts([...entries,['Observation series','No series returned']]));
    const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
    const m=chart.model(series,w,id),flags=new Map();
    const flagFields={ghcn_daily:['measurementFlag','qualityFlag','sourceFlag'],usgs_streamflow:['approvalStatus','qualifier'],
      noaa_coops_water_level:['quality','dataFlags']}[id]||[];
    for(const row of m.rows)for(const key of flagFields){
      const raw=row.flags?.[key];
      for(const value of Array.isArray(raw)&&key==='qualifier'?new Set(raw):[raw]){
        if(value==null||String(value).trim()==='')continue;
        const label=key+'='+value;flags.set(label,(flags.get(label)||0)+1);
      }
    }
    return observationFacts(id,facts([...entries,['Variable / statistic',series.label],['Series ID',series.key],['Units',series.unit],
      ['Sampling interval',m.cadence?m.cadence/60000+' min':'Irregular or unknown'],['Returned rows',m.rows.length],['Numeric values',m.numeric.length],
      ['Expected slots',m.expected??'Unknown'],['Quantified values',m.quantifiedCount],['Missing slots',m.missing?.length??'Unknown'],
      ['QC flags',m.failedCount],['Trace',m.traceCount],['Presumed zero',m.presumedZeroCount],['H-flagged zero with unknown amount',m.ambiguousRainCount],
      ['Multi-day reports',m.multiDay.length],['Highest quantified value',m.peak?.value],['Peak observation time',m.peak?.time],
      ['Tied maximum',m.peakRows.length>1?m.peakRows.length+' tied observations. Peak time and flags refer to the first.':null],
      ['Peak flags',m.peak?.flags?JSON.stringify(m.peak.flags):null],[m.lowerBound?'Lower-bound subtotal':m.complete?'Reported total':'Reported subtotal',m.sum],
      ['Provider flag counts',[...flags].map(([label,count])=>label+' ('+count+')').join(', ')]]));
  }
  function footprint(q,hash){
    if(q.mode==='point')return {mode:'point',lat:q.lat,lon:q.lon,radiusKm:q.radiusKm??100,start:q.start,end:q.end};
    if(!digest(hash))throw Error('A verified boundary fingerprint is required. Open this build locally or through HTTPS and retry.');
    const basin=root.SiteGlobalBasins?.verifiedReference(q.geometry);
    return {mode:'area',areaName:q.areaName||'Project area',boundaryId:String(q.areaSource?.id||''),geometrySha256:hash,bufferKm:q.bufferKm||0,start:q.start,end:q.end,...(basin?{basin}:{})};
  }
  function scopeLabel(s){
    return (s.mode==='point'?s.lat+', '+s.lon+' · '+s.radiusKm+' km station radius':s.areaName+(s.boundaryId?' · '+s.boundaryId:'')+' · '+s.bufferKm+' km station buffer · SHA-256 '+s.geometrySha256)+' · '+s.start+' to '+s.end;
  }
  function validate(value,products){
    const text=v=>typeof v==='string'&&v.length<=32768;
    const date=d=>typeof d==='string'&&/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    const maxKm=(root.SiteGeometry||(typeof require==='function'&&require('./geometry.js'))).limits.maxRadiusKm;
    const distance=v=>Number.isFinite(v)&&v>=0&&v<=maxKm;
    const invalid=()=>{throw Error('This project contains an invalid kept result or footprint.');};
    const v=value,s=v?.scope;
    if(v?.schema!==schema||!products.includes(v.productId)||!kinds.includes(v.kind)||![v.productName,v.edition,v.build,v.note].every(text)||
      !text(v.keptAt)||!date(v.keptAt.slice(0,10))||!Number.isFinite(Date.parse(v.keptAt))||!s||
      !Array.isArray(v.facts)||!v.facts.every(f=>Array.isArray(f)&&f.length===2&&f.every(text))||
      !Array.isArray(v.sources)||!v.sources.every(url=>typeof url==='string'&&url===sourceUrl(url)&&!!url))invalid();
    if(!date(s.start)||!date(s.end)||s.start>s.end)invalid();
    let scope;
    if(s.mode==='point'&&Number.isFinite(s.lat)&&Math.abs(s.lat)<=90&&Number.isFinite(s.lon)&&Math.abs(s.lon)<=180&&distance(s.radiusKm))scope=footprint(s);
    else if(s.mode==='area'&&text(s.areaName)&&text(s.boundaryId)&&digest(s.geometrySha256)&&distance(s.bufferKm))scope={mode:'area',start:s.start,end:s.end,areaName:s.areaName,boundaryId:s.boundaryId,geometrySha256:s.geometrySha256,bufferKm:s.bufferKm};
    else invalid();
    if(s.basin){
      const b=s.basin;
      if(s.mode!=='area'||b.id!==s.boundaryId||b.sha256!==s.geometrySha256||!['mrb','l5','l6'].includes(b.layer)||![b.edition,b.revision].every(text))invalid();
      scope.basin={layer:b.layer,id:b.id,revision:b.revision,edition:b.edition,sha256:b.sha256};
    }
    const item={schema,productId:v.productId,productName:v.productName,edition:v.edition,build:v.build,keptAt:v.keptAt,kind:v.kind,scope,facts:v.facts.map(f=>[...f]),sources:[...v.sources],note:v.note};
    if(Object.hasOwn(v,'observations')||Object.hasOwn(v,'observationsSha256')){
      if(!['Station observations','Saved observation example'].includes(item.kind)||!digest(v.observationsSha256))invalid();
      const codec=root.SiteKeptSeries||(typeof require==='function'&&require('./kept-series.js'));
      codec.unpack(v.observations,item);
      item.observationsSha256=v.observationsSha256;
      item.observations=v.observations;
    }
    return item;
  }
  // A single group applies within it. Separate groups apply only across them.
  const inputRelationships=[
    {
      left:['gpcc_monthly_v2025','ghcn_daily'],
      variable:'Monthly gauge-analysis precipitation and daily station precipitation', period:'Overlapping historical station records and months in GPCC Monthly v2025.',
      basis:'Possible overlap in rain-gauge networks', sources:['https://opendata.dwd.de/climate_environment/GPCC/PDF/GPCC_intro_products_lastversion.pdf#page=11','https://opendata.dwd.de/climate_environment/GPCC/html/gpcc_precipitation_analysis_monthly_v2025_doi_download.html'],
      text:'The GPCC historical station database incorporates GHCN and national gauge collections. GPCC Monthly v2025 gives gauge counts and distances. Those fields alone cannot establish which GHCN-Daily station contributed to a particular grid cell and month.'
    },
    {
      left:['usgs_streamflow','grdc_discharge'],
      variable:'Daily river discharge', period:'U.S. stations and dates represented in the selected GRDC release.',
      basis:'USGS supplies discharge records to GRDC', sources:['https://grdc.bafg.de/news/2026/new_data_wmo_report/'],
      text:'GRDC includes daily discharge series supplied by USGS. Match the national gauge identifier, dates and discharge statistic to determine whether the two records contain the same observations.'
    },
    {
      left:['usgs_streamflow','gsim_indices'],
      variable:'Daily discharge and derived streamflow indices', period:'The historical USGS series and dates used to calculate the selected GSIM index.',
      basis:'USGS daily discharge used in GSIM', sources:['https://essd.copernicus.org/articles/10/765/2018/','https://essd.copernicus.org/articles/10/787/2018/'],
      text:'GSIM compiled daily discharge from USGS for U.S. stations. Match the GSIM source and national station identifier to the USGS gauge, then check the dates and aggregation used for the index.'
    },
    {
      left:['gridmet_daily_precipitation','ghcn_daily'],
      variable:'CONUS daily precipitation', period:'Dates when PRISM inputs used by gridMET include the same gauge and relevant reporting period.',
      basis:'Possible indirect gauge overlap through PRISM', sources:['https://www.climatologylab.org/gridmet.html','https://prism.oregonstate.edu/documents/PRISM_datasets.pdf#page=19'],
      text:'gridMET uses PRISM precipitation information, and PRISM can incorporate COOP gauges present in GHCN-Daily. Check the gridMET input method for the period and the corresponding PRISM station list to establish local overlap.'
    },
    {
      left:['prism_conus_daily_ppt','ghcn_daily'],
      variable:'Daily precipitation', period:'CONUS days with a matching contributing COOP gauge and reporting period.',
      basis:'Possible common COOP rain gauge', sources:['https://prism.oregonstate.edu/documents/PRISM_datasets.pdf#page=19','https://prism.nacse.org/formats/'],
      text:'PRISM daily precipitation can incorporate a Cooperative Observer Program gauge also present in GHCN-Daily. Check the PRISM station file for the grid date, the gauge identifier and the reporting day.'
    },
    {
      left:['gpm_imerg_final_v07b','trmm_3b42_v7'],
      variable:'Multisatellite precipitation estimates', period:'Overlapping TMPA and IMERG dates through the end of the 3B42 record in 2019.',
      basis:'Overlapping sensor and gauge inputs', sources:['https://gpm.nasa.gov/resources/faq/how-are-tmpa-and-imerg-algorithm-designs-same-and-different','https://gpm.nasa.gov/sites/default/files/2024-12/IMERG_V07_ReleaseNotes_241126.pdf'],
      text:'TMPA 3B42 V7 and IMERG Final V07B draw on overlapping passive-microwave sensors and GPCC gauge analyses. Their calibration, processing and gauge-analysis editions differ. Check sensor availability and gauge inputs for the comparison period.'
    },
    {
      left:['usdm_weekly_drought','usgs_streamflow'],
      variable:'Streamflow indicators and weekly drought categories', period:'For the relevant gauge and period leading up to a U.S. Drought Monitor analysis.',
      basis:'USGS discharge used by a Drought Monitor indicator', sources:['https://droughtmonitor.unl.edu/ConditionsOutlooks/Streamflow.aspx','https://droughtmonitor.unl.edu/About/WhatistheUSDM.aspx'],
      text:'The U.S. Drought Monitor’s streamflow indicator uses USGS daily discharge to calculate 7-, 14- and 28-day percentiles. The weekly category also incorporates other evidence and expert judgment. Check the gauge and the weekly assessment for local influence.'
    },
    {
      left:['chirps_v2_daily'], right:['chirps_v3_daily_sat','chirps_v3_daily_rnl'],
      variable:'Daily precipitation', period:'Dates and land cells covered by both editions.',
      basis:'Related satellite and gauge inputs', sources:['https://www.chc.ucsb.edu/data/chirps','https://www.chc.ucsb.edu/data/chirps3'],
      text:'CHIRPS v2 and v3 both use infrared satellite estimates and rain gauges. Version 3 revises the satellite algorithm and draws on more gauge sources. Check station contributions and the daily product before comparing a particular event.'
    },
    {
      left:['era5_t2m','era5_t2m_interval_extrema','era5_wind10','era5_gust10','era5_single_level_water_balance'],
      variable:'Near-surface temperature, wind or water-balance fields', period:'Overlapping ERA5 dates and retrieval editions.',
      basis:'Same ERA5 reanalysis system', sources:['https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels'],
      text:'These fields come from the same ECMWF ERA5 reanalysis system. Check whether each field is instantaneous, an interval extreme or an accumulation and align the time periods before comparing values.'
    },
    {
      left:['spei_gd_v1','spei_gd_v2'],
      variable:'Standardized precipitation evapotranspiration index', period:'Shared dates and accumulation windows in the two releases.',
      basis:'Shared upstream climate inputs', sources:['https://www.nature.com/articles/s41597-024-03047-z','https://zenodo.org/records/24197933'],
      text:'Both SPEI-GD editions use ERA5 precipitation and Singer potential evapotranspiration. Version 2 includes corrections. Compare the same accumulation window and check each edition’s native values and missing days.'
    },
    {
      left:['esa_cci_sm_combined_v09_2','smap_l4_surface_rootzone_moisture'],
      variable:'Surface soil moisture and modeled root-zone moisture', period:'Overlapping SMAP acquisitions since 2015, subject to instrument outages and local coverage.',
      basis:'Possible shared SMAP radiometer observations', sources:['https://doi.org/10.1038/s41597-026-08559-4','https://nsidc.org/data/spl4smgp/versions/8'],
      text:'ESA CCI COMBINED can include SMAP surface observations. SMAP L4 assimilates radiometer brightness temperatures into a land model. Check the CCI sensor flags and L4 assimilation diagnostics for the cell and date, especially during outages.'
    },
    {
      left:['mrms_mesh'], right:['mrms_radaronly_qpe','mrms_multisensor_qpe'],
      variable:'Radar-estimated hail size and precipitation accumulation', period:'Overlapping radar coverage and processing times.',
      basis:'Possible shared weather-radar observations', sources:['https://www.nssl.noaa.gov/projects/mrms/','https://vlab.noaa.gov/web/wdtd/-/maximum-estimated-size-of-hail-mes-2'],
      text:'MRMS hail size and precipitation estimates can use overlapping weather-radar observations. MESH uses the vertical reflectivity profile. Check the QPE accumulation period and MultiSensor processing pass when comparing a storm.'
    },
    {
      left:['chirps_v3_daily_sat','chirps_v3_daily_rnl'],
      variable:'Precipitation, pentad totals and daily timing', period:'Dates with both SAT and RNL files. The daily README starts SAT in 1998, an earlier guide in 2001.',
      basis:'Common precipitation total', sources:['https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/readme.txt','https://wiki.chc.ucsb.edu/CHIRPS3_FAQ'],
      text:'CHIRPS v3 Final SAT and RNL share each pentad’s rainfall. This is a five-day rainfall total except for the last pentad, which runs from the 26th through month-end. SAT uses IMERG Late V07 and RNL uses ERA5 to distribute the total across days.'
    },
    {
      left:['chirps_v3_daily_sat','chirps_v3_daily_rnl'], right:['gpcc_monthly_v2025'],
      variable:'Rainfall climatology and monthly gauge precipitation', period:'CHIRPS v3 uses a 1991–2020 climatology across the record.',
      basis:'Station normals from GPCC', sources:['https://data.chc.ucsb.edu/products/CHIRPS/v3.0/README-CHIRPSv3.0.txt','https://www.chc.ucsb.edu/data/chirps3'],
      text:'The CHIRPS v3 climatology incorporates GPCC station normals. Underlying gauges may overlap with GPCC Monthly v2025. Direct use of that monthly edition is unverified.'
    },
    {
      left:['chirps_v3_daily_rnl','gpm_imerg_final_v07b'],
      variable:'Rainfall climatology and daily allocation', period:'The CHIRPS v3 climatology applies across the record.',
      basis:'Earlier IMERG edition in the climatology', sources:['https://www.chc.ucsb.edu/data/chirps3'],
      text:'CHIRPS v3 uses IMERG Final v6 in its climatology. RNL uses ERA5 for daily timing. Direct use of the selected IMERG Final V07B files is unverified.'
    },
    {
      left:['chirps_v3_daily_rnl'], right:['era5_single_level_water_balance','era5_land_water_balance'],
      variable:'Daily precipitation and atmospheric forcing', period:'RNL from 1981, during overlap with the selected ERA5 field.',
      basis:'Daily disaggregation', sources:['https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/readme.txt'],
      text:'CHIRPS v3 RNL uses ERA5 precipitation for daily partitioning. ERA5 also supplies atmospheric forcing to ERA5-Land.'
    },
    {
      left:['chirps_v3_daily_sat'], right:['era5_single_level_water_balance','era5_land_water_balance'],
      variable:'Precipitation and atmospheric forcing', period:'Overlapping SAT dates through 2022 where CHIRPS used ERA5 gap filling. Check the fill maps for the location.',
      basis:'Historical gap filling', sources:['https://www.chc.ucsb.edu/data/chirps3/diagnostics','https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/readme.txt'],
      text:'CHIRPS v3 SAT can reflect ERA5 gap filling of infrared inputs through 2022. Gaps from 2023 onward remain missing. SAT uses IMERG Late V07 for daily timing. ERA5-Land also draws on ERA5 forcing.'
    },
    {
      left:['era5_single_level_water_balance','era5_land_water_balance'],
      variable:'Water-balance forcing fields', period:'Dates and variables covered by both reanalyses.',
      basis:'Shared atmospheric forcing', sources:['https://essd.copernicus.org/articles/13/4349/2021/'],
      text:'ERA5-Land uses ERA5 atmospheric forcing. Agreement between their water-balance fields can reflect this common input.'
    },
    {
      left:['era5_land_water_balance'], right:['era5_t2m','era5_t2m_interval_extrema','era5_wind10','era5_gust10'],
      variable:'ERA5 temperature or wind and ERA5-Land water balance', period:'Overlapping dates from 1950, subject to the land mask and selected intervals.',
      basis:'Shared atmospheric forcing', sources:['https://essd.copernicus.org/articles/13/4349/2021/'],
      text:'ERA5-Land uses ERA5 atmospheric forcing, including temperature and wind from the lowest model level. This shared origin limits independence. It does not establish direct use of the selected 2 m temperature, 10 m wind, interval extremes or gusts.'
    },
    {
      left:['spei_gd_v1'], right:['era5_single_level_water_balance','era5_land_water_balance'],
      variable:'Precipitation and potential evapotranspiration', period:'v1 production period. Verify dates against the specific file.',
      basis:'Documented climate inputs', sources:['https://www.nature.com/articles/s41597-024-03047-z'],
      text:'SPEI-GD uses ERA5 precipitation and potential evapotranspiration calculated from ERA5-Land meteorology.'
    },
    {
      left:['smap_l3_enhanced_surface_moisture','smap_l4_surface_rootzone_moisture'],
      variable:'Surface soil moisture', period:'During SMAP operations from 2015, for times with usable radiometer observations.',
      basis:'Shared sensor family',
      text:'SMAP L3 and L4 share SMAP radiometer information when observations are available. L4 also uses a land model and meteorological forcing.'
    },
    {
      left:['nrcs_snotel_daily_swe','nohrsc_snodas_daily_swe'],
      variable:'Snow water equivalent', period:'When the selected gauge, reporting date and snow observation contributed to the analysis.',
      basis:'Possible station contribution',
      text:'SNODAS can incorporate SNOTEL snow observations. Check whether the selected station and date contributed to the analysis.'
    },
    {
      left:['prism_conus_daily_ppt','gridmet_daily_precipitation','nldas2_hourly_forcing_precip'],
      variable:'Precipitation', period:'Overlapping CONUS records. Input contributions vary with location and date.',
      basis:'Shared gauge, climatology or forcing', sources:['https://ldas.gsfc.nasa.gov/nldas/v2/forcing'],
      text:'gridMET uses PRISM spatial information and NLDAS-2 inputs. NLDAS-2 CONUS precipitation uses CPC gauge analyses adjusted with PRISM climatology. Gauge and spatial signals can overlap.'
    },
    {
      left:['prism_conus_daily_ppt','stage_iv'],
      variable:'Daily precipitation', period:'Central and eastern U.S. from January 2002, subject to cell-specific radar weights.',
      basis:'Documented regional blend', sources:['https://prism.oregonstate.edu/documents/PRISM_datasets.pdf#page=12'],
      text:'From January 2002 in the central and eastern U.S., PRISM daily precipitation can include Stage IV blended with climatologically aided station interpolation. The Stage IV weight varies by grid cell from 0 to 1.'
    },
    {
      left:['prism_conus_daily_ppt','mrms_radaronly_qpe'],
      variable:'Daily precipitation and radar weighting', period:'Central and eastern U.S. from July 2020, for the relevant 12 UTC accumulation and weight.',
      basis:'Documented use in weight estimation', sources:['https://prism.oregonstate.edu/documents/PRISM_datasets.pdf#page=12'],
      text:'From July 2020 in the central and eastern U.S., PRISM uses 24-hour radar-only MRMS precipitation (12 UTC to 12 UTC) in place of Stage II Unbiased to estimate the weight assigned to Stage IV. Check the MRMS accumulation and dates for your comparison.'
    },
    {
      left:['openet_ensemble_monthly_v2','gridmet_daily_precipitation'],
      variable:'Actual evapotranspiration and meteorological forcing', period:'Overlapping model runs and months in the OpenET record.',
      basis:'Possible forcing shared by ensemble members',
      text:'OpenET ensemble members use shared meteorological inputs including gridMET. Check which forcing the selected member used.'
    },
    {
      left:['noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot'],
      variable:'Precipitation frequency', period:'Montana pilot overlap, subject to station identity and record years.',
      basis:'Possible gauge-record overlap',
      text:'NOAA Atlas 14 and the Atlas 15 Montana pilot can share historical precipitation gauges within their overlapping coverage.'
    },
    {
      left:['gesla3','gesla41','noaa_coops_water_level','psmsl_rlr'],
      variable:'Tide-gauge sea level', period:'Overlap of station, datum, aggregation and dates in the selected archives.',
      basis:'Possible common original gauge',
      text:'Sea-level archives can contain observations from the same original tide gauge. Match station, period, datum and aggregation before treating records as independent.'
    },
    {
      left:['nasa_coolr','lhasa_model'],
      variable:'Landslide inventories',period:'The LHASA v2 study used 2015–2018 inventories in model development and held out 2019–2020 inventories for evaluation.',
      basis:'Possible overlap with model development or evaluation data',
      sources:['https://www.frontiersin.org/journals/earth-science/articles/10.3389/feart.2021.640043/full'],
      text:'COOLR includes the Global Landslide Catalog and Landslide Reporter Catalog used in the LHASA v2 study. Check the inventory, date and event ID before claiming independent validation.'
    },
    {
      left:['gpm_imerg_final_v07b','lhasa_model'],
      variable:'Rainfall forcing',period:'Match the nowcast issue date, forcing window, processing run and IMERG version.',
      basis:'Common precipitation product family',
      sources:['https://www.frontiersin.org/journals/earth-science/articles/10.3389/feart.2021.640043/full'],
      text:'The LHASA v2 study used IMERG precipitation. This does not establish that the archived nowcasts used the selected Final V07B files. Check the forcing run and version.'
    },
    {
      left:['smap_l4_surface_rootzone_moisture','lhasa_model'],
      variable:'Antecedent soil wetness and snow mass',period:'Match the preceding model state, assimilation dates and SMAP release.',
      basis:'Common land model inputs',
      sources:['https://www.frontiersin.org/journals/earth-science/articles/10.3389/feart.2021.640043/full'],
      text:'The LHASA v2 study used SMAP Level 4 profile wetness and snow mass. Profile wetness differs from volumetric root-zone moisture. Confirm the field and release before comparing.'
    },
    {
      left:['swot_raster_d','swot_riversp_d'],
      variable:'Water-surface observations', period:'During overlapping SWOT coverage for the applicable cycle, pass and acquisition.',
      basis:'Shared pixel-cloud retrievals',
      text:'SWOT Raster and RiverSP share SWOT pixel-cloud retrievals. River reaches and raster cells represent different spatial supports.'
    },
    {
      left:['dfo_event_archive','gfd_modis_v1'],
      variable:'Flood-event sampling', period:'Events present in both archives during the period of the MODIS mapping study.',
      basis:'Event-selection input', sources:['https://doi.org/10.5281/zenodo.19288171'],
      text:'The Global Flood Database used Dartmouth Flood Observatory events to select floods for MODIS mapping. Check event identifiers and dates against the 2026 archive release before treating individual records as matches.'
    },
    {
      left:['ibtracs_v04r01','hurdat2'],
      variable:'Tropical cyclone tracks', period:'Common storms and agency reporting periods.',
      basis:'Documented best-track source',
      text:'IBTrACS incorporates NHC best tracks also reported in HURDAT2. Check the storm, basin and source agency.'
    },
    {
      left:['mrms_radaronly_qpe','mrms_multisensor_qpe'],
      variable:'Precipitation', period:'Overlapping radar acquisitions and processing versions.',
      basis:'Common radar inputs',
      text:'MRMS RadarOnly and MultiSensor share radar inputs. MultiSensor can also use gauges and other adjustments.'
    },
    {
      left:['ghcnh_hourly','isd_global_hourly','ghcn_daily'],
      variable:'Station meteorology', period:'Match station identity, variable, reporting day and archive period.',
      basis:'Possible original station-report overlap',
      text:'GHCNh incorporates ISD holdings. These NOAA hourly and daily archives can share stations and source reports. Match the observation and its reporting period.'
    },
    {
      left:['grdc_discharge','gsim_indices'],
      variable:'Discharge and streamflow indices', period:'For matching original gauge records and the dates used for the index.',
      basis:'Possible common discharge record',
      text:'GSIM indices can derive from discharge records held by GRDC. Match the original gauge and record period.'
    },
    {
      left:['modis_active_fire_standard','mcd64a1','gfed_5_1','gfed4_1s_legacy'],
      variable:'Fire detections, burned area and emissions', period:'Periods with the relevant sensor, input edition and GFED processing method.',
      basis:'Possible fire-observation overlap',
      text:'MODIS active-fire and burned-area observations contribute to this product family. GFED versions also model fuel consumption and emissions. Input overlap depends on edition and period.'
    },
    {
      left:['ncei_storm_events_hail','ncei_storm_events_tornado','ncei_storm_events_thunderstorm_wind'],
      variable:'Storm reports', period:'Overlapping event dates and reporting collections.',
      basis:'Shared NWS reporting collection',
      text:'The selected NOAA Storm Events views draw from one NWS Storm Data reporting collection.'
    },
    {
      left:['daymet_v4r1_daily_prcp','ghcn_daily'],
      variable:'Station precipitation and gridded daily precipitation', period:'For overlapping station reporting dates and the Daymet region and production year.',
      basis:'Production station inputs', sources:['https://doi.org/10.3334/ORNLDAAC/2132'],
      text:'Daymet V4 R1 precipitation interpolates selected GHCN-Daily station observations. Check the station ID, precipitation element and year in the Daymet station-input archive before using the grid as independent confirmation. The archive also labels held-out predictions separately.'
    },
    {
      left:['chirps_v3_daily_sat','gpm_imerg_final_v07b'],
      variable:'Precipitation and within-pentad daily timing', period:'Overlapping archive dates. The CHIRPS daily README starts SAT in 1998, while earlier guidance starts it in 2001.',
      basis:'Different runs of the IMERG family', sources:['https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/readme.txt','https://www.chc.ucsb.edu/data/chirps3','https://gpm.nasa.gov/sites/default/files/2023-07/IMERG_V07_ATBD_final_230712.pdf#page=11'],
      text:'CHIRPS v3 SAT uses IMERG Late V07 for daily timing and IMERG Final v6 in its climatology. Shared retrievals can affect agreement with IMERG Final V07B. Direct use of the V07B Final files is unverified.'
    },
    {
      left:['nldas2_hourly_forcing_precip','stage_iv'],
      variable:'Hourly precipitation disaggregation', period:'CONUS from 1996 where Stage II is available. CMORPH, hourly gauges and NARR are fallbacks.',
      basis:'Different radar processing products', sources:['https://ldas.gsfc.nasa.gov/nldas/v2/forcing'],
      text:'NLDAS-2 uses Stage II radar among the inputs that weight daily gauge precipitation across hours. The catalogued Stage IV product is a different analysis. Ingestion of this Stage IV archive is unverified.'
    },
    {
      left:['gpm_imerg_final_v07b','gpcc_monthly_v2025'],
      variable:'Monthly precipitation gauge adjustment', period:'IMERG V07 Final gauge-adjustment periods. Check Full Data or Monitoring inputs for the selected month.',
      basis:'GPCC family with different editions', sources:['https://gpm.nasa.gov/sites/default/files/2023-07/IMERG_V07_ATBD_final_230712.pdf#page=11'],
      text:'IMERG V07 Final documents GPCC V2022 gauge analyses for its monthly adjustment. The catalogued GPCC analysis is v2025. Shared underlying gauges are possible. Direct use of the v2025 series is unverified.'
    },
    {
      left:['gleam_v4_2a_actual_evaporation','era5_wind10'],
      variable:'Wind forcing of actual evaporation', period:'GLEAM4.2a’s 1980–2023 archive, subject to overlapping dates.',
      basis:'Documented ERA5 wind forcing', sources:['https://zenodo.org/records/14724263/files/README_GLEAM4.2.pdf'],
      text:'GLEAM4.2a uses ERA5 wind as a meteorological input to evaporation. Check the wind field, sampling and dates for the proposed comparison.'
    },
    {
      left:['gleam_v4_2a_actual_evaporation','esa_cci_sm_combined_v09_2'],
      variable:'Surface-soil-moisture input to evaporation', period:'Overlapping years within the GLEAM4.2a 1980–2023 archive.',
      basis:'Input family documented, exact CCI edition unresolved', sources:['https://zenodo.org/records/14724263/files/README_GLEAM4.2.pdf'],
      text:'GLEAM4.2a uses ESA CCI soil moisture. The release documentation establishes the input family. It leaves the exact relationship to the catalogued COMBINED v09.2 edition unresolved.'
    },
    {
      left:['esa_cci_sm_combined_v09_2','smap_l3_enhanced_surface_moisture'],
      variable:'Surface soil moisture from passive microwave observations', period:'SMAP era from March 31, 2015 during overlap with CCI v09.2, subject to native coverage and outages.',
      basis:'Shared radiometer lineage, cell-day contribution requires native evidence', sources:['https://doi.org/10.1038/s41597-026-08559-4','https://nsidc.org/data/spl3smp_e/versions/6'],
      text:'ESA CCI COMBINED v09.2 and SMAP L3 can share SMAP radiometer observations. Inspect the CCI native sensor bitmask for the cell and date. A sensor tag identifies a contributing instrument. Direct ingestion of NASA’s catalogued L3 product is unverified.'
    },
    {
      left:['spei_gd_v1','spei_gd_v2'], right:['era5_t2m','era5_wind10'],
      variable:'Meteorological inputs to potential evapotranspiration', period:'Overlapping SPEI-GD windows and ERA5 dates. Check the local day and release.',
      basis:'Common reanalysis forcing through ERA5-Land',
      sources:['https://zenodo.org/records/24197933','https://www.nature.com/articles/s41597-024-03047-z','https://www.nature.com/articles/s41597-021-01003-9','https://essd.copernicus.org/articles/13/4349/2021/'],
      text:'Singer hPET uses ERA5-Land temperature and wind. ERA5 drives ERA5-Land, so SPEI-GD and the selected ERA5 field have a common upstream source. Direct use of the catalogued ERA5 2 m temperature or 10 m wind file is unverified.'
    },
    {
      left:['openet_ensemble_monthly_v2','modis_mod16a2gf_actual_et'],
      variable:'Vegetation and reflectance inputs to actual evapotranspiration', period:'Overlapping CONUS months from 2000. DisALEXI enters the OpenET record in 2001.',
      basis:'Possible MODIS sensor overlap, dependent on model and period',
      sources:['https://doi.org/10.1111/1752-1688.12956','https://developers.google.com/earth-engine/datasets/catalog/MODIS_061_MOD16A2GF'],
      text:'Published OpenET methods describe MODIS inputs to DisALEXI and PT-JPL. MOD16A2GF also uses MODIS land properties. Check v2.0 member inputs and et_ensemble_mad_index bits 0 and 3 for each pixel and month. Model inclusion alone cannot prove a shared observation or direct use of MOD16 ET.'
    },
    {
      left:['spei_gd_v2'], right:['era5_single_level_water_balance','era5_land_water_balance'],
      variable:'Precipitation and potential evapotranspiration', period:'SPEI-GD v2 archive from 1982 through 2025, for the selected accumulation window.',
      basis:'Documented climate inputs', sources:['https://zenodo.org/records/24197933','https://www.nature.com/articles/s41597-021-01003-9'],
      text:'SPEI-GD v2 uses ERA5 precipitation and Singer hPET derived from ERA5-Land meteorology. Check the accumulation window and local calendar dates against the forcing before assessing agreement.'
    }
  ];
  // Catalog edition labels reviewed with these methods. A new edition under the same ID needs a new review.
  const reviewedEditions={
    chirps_v2_daily:'2.0; legacy stream, planned production end December 2026',
    chirps_v3_daily_rnl:'3.0 Final, daily rnl',
    chirps_v3_daily_sat:'3.0 Final, daily sat',
    daymet_v4r1_daily_prcp:'Daymet V4 R1, ORNL DAAC 2129 · prcp',
    dfo_event_archive:'v0.9.0 · Zenodo 19288171',
    era5_land_water_balance:'ERA5-Land hourly historical reanalysis, CDS regular grid',
    era5_single_level_water_balance:'ERA5 hourly historical reanalysis, CDS regular grid',
    era5_t2m:'ERA5; pin retrieval snapshot and final versus ERA5T',
    era5_t2m_interval_extrema:'ERA5; pin retrieval snapshot and final versus ERA5T',
    era5_gust10:'ERA5; pin retrieval snapshot and final versus ERA5T',
    era5_wind10:'ERA5; pin retrieval snapshot and final versus ERA5T',
    esa_cci_sm_combined_v09_2:'09.2',
    gesla3:'3.0, November 2021; historical pinned release',
    gesla41:'4.1, July 2026, as listed on the official downloads page',
    gfd_modis_v1:'v1',
    gfed4_1s_legacy:'4 / 4.1s; pin individual files and small-fire treatment',
    gfed_5_1:'5.1; Zenodo record 16794692 v1 (2025-10-01)',
    ghcn_daily:'Version 3 family; pin daily archive version and source flags',
    ghcnh_hourly:'Version 1 family; documentation version 1.1.0, updated 2026-03-10; pin actual release',
    gleam_v4_2a_actual_evaporation:'GLEAM4.2a, frozen 1980–2023 archive (Zenodo 14724263)',
    gpcc_monthly_v2025:'2025',
    gpm_imerg_final_v07b:'V07B, historical Final archive; V08 availability unresolved',
    grdc_discharge:'Station request snapshot',
    gridmet_daily_precipitation:'gridMET (METDATA), daily pr',
    gsim_indices:'2018 Parts 1 and 2',
    hurdat2:'Snapshot; Atlantic and NE/NC Pacific files separately versioned',
    ibtracs_v04r01:'v04r01; pin snapshot',
    isd_global_hourly:'Legacy ISD snapshot; superseded by GHCN-hourly',
    lhasa_model:'Global_Landslide_Nowcast 2.0.0 (GES DISC)',
    mcd64a1:'Collection 6.1 (061)',
    modis_active_fire_standard:'Collection 6.1 (061)',
    nasa_coolr:'Snapshot and individual source inventory',
    modis_mod16a2gf_actual_et:'MOD16A2GF Collection 6.1 (061), Terra',
    mrms_multisensor_qpe:'Pin required: operational algorithm, Pass1/Pass2, field, archive date and input sources',
    mrms_mesh:'Selected operational field MESH; pin algorithm, domain, archive and timestamp. The reviewed field table describes v12.2, not necessarily the current deployed algorithm.',
    mrms_radaronly_qpe:'Pin required: operational algorithm, field and archive date; the inspected official table describes v12.2',
    ncei_storm_events_hail:'Live archive; bulk CSV structure v1.0. Pin data year, file-creation date and retrieval date.',
    ncei_storm_events_thunderstorm_wind:'Live archive; bulk CSV structure v1.0. Pin data year, file-creation date and retrieval date.',
    ncei_storm_events_tornado:'Live archive; bulk CSV structure v1.0. Pin data year, file-creation date and retrieval date.',
    nldas2_hourly_forcing_precip:'NLDAS_FORA0125_H V2.0, primary forcing File A',
    noaa_atlas14_precip_frequency:'Published regional volumes and revisions shown by PFDS',
    noaa_atlas15_montana_v1_pilot:'Montana pilot, Volume 1 · technical report v1.1.p, March 2025',
    noaa_coops_water_level:'API snapshot; verified historical observations are preferred',
    nohrsc_snodas_daily_swe:'G02158 Version 1, masked CONUS analysis, variable 11034',
    nrcs_snotel_daily_swe:'Air and Water Database (AWDB) REST v1, daily WTEQ',
    openet_ensemble_monthly_v2:'CONUS gridMET monthly ensemble v2.0 · et_ensemble_mad',
    prism_conus_daily_ppt:'Daily time series, 4 km AN product · ppt',
    psmsl_rlr:'Dated extraction snapshot',
    smap_l3_enhanced_surface_moisture:'SPL3SMP_E V006',
    smap_l4_surface_rootzone_moisture:'SPL4SMGP V008',
    spei_gd_v1:'v1',
    spei_gd_v2:'v2 · Zenodo 24197933',
    stage_iv:'NCAR archive record 1.0; Archive record version is not a common algorithm version; pin source snapshot, RFC, date and revision',
    swot_raster_d:'D; Verified selectable collection, not an asserted latest release for every granule',
    swot_riversp_d:'D; Verified selectable collection, not an asserted latest release for every granule',
    trmm_3b42_v7:'7, discontinued legacy product',
    usdm_weekly_drought:'USDM weekly categorical analysis, archived GIS polygons',
    usgs_streamflow:'Live service; pin the response timestamp and API version',
  };
  const lineageSchema='climate-inventory-shared-inputs/1';
  const productKey=p=>JSON.stringify([p.productId,p.edition]);
  const compareText=(a,b)=>a<b?-1:a>b?1:0;
  const sortProducts=products=>[...products].sort((a,b)=>compareText(productKey(a),productKey(b)));

  function editionRef(item,byId){
    return {productId:item.productId,edition:item.edition??byId.get(item.productId)?.version??''};
  }
  function currentLineage(items){
    if(items.length<2)return [];
    const catalog=root.InventoryApp?.data?.products||(typeof require==='function'&&require('../data/catalog.json').products)||[];
    const byId=new Map(catalog.map(product=>[product.product_id,product]));
    const rules=root.InventoryApp?.data?.screening?.rules||(typeof require==='function'&&require('../data/screening.json').rules)||{};
    const selected=new Map(),reviewed=new Map(),stations=new Map(),nonstation=new Map();
    for(const item of items){
      const product=editionRef(item,byId),key=productKey(product);
      selected.set(key,product);
      const catalogEdition=byId.get(product.productId)?.version;
      if(product.edition===catalogEdition&&Object.hasOwn(reviewedEditions,product.productId)&&product.edition===reviewedEditions[product.productId])
        reviewed.set(product.productId,product);
      const fields=Object.fromEntries(item.facts||[]),id=fields['Station ID'];
      if(!['Station observations','Saved observation example'].includes(item.kind)){
        if(product.edition&&!id&&!item.kind?.startsWith('Station ')&&rules[product.productId]?.support_type!=='station')
          nonstation.set(key,(nonstation.get(key)||0)+1);
        continue;
      }
      if(!id)continue;
      const stationKey=JSON.stringify([product.productId,id]);
      if(!stations.has(stationKey))stations.set(stationKey,{id,names:new Set(),datums:new Set(),products:new Map(),sources:new Set(),dates:new Set(),variables:new Set(),count:0});
      const station=stations.get(stationKey);
      station.count++;
      station.products.set(key,product);
      if(fields.Station)station.names.add(fields.Station);
      if(fields.Datum)station.datums.add(fields.Datum);
      const variable=product.productId==='usgs_streamflow'?'Daily mean discharge':fields['Series ID']||fields['Sampling product']||fields['Variable / statistic'];
      if(variable)station.variables.add(variable);
      const period=fields['Retrieved period']||[item.scope?.start,item.scope?.end].filter(Boolean).join(' to ');
      if(period)station.dates.add(period);
      for(const url of item.sources||[])if(sourceUrl(url))station.sources.add(sourceUrl(url));
    }
    const records=[];
    for(const [,s] of [...stations].sort(([a],[b])=>compareText(a,b))){
      if(s.count<2)continue;
      const label=[[...s.names].sort()[0],s.id].filter(Boolean).join(' · ');
      const datums=[...s.datums].sort((a,b)=>a===b?0:a==='MSL'?-1:b==='MSL'?1:compareText(a,b));
      const detail=datums.length>1?'The recorded vertical datums are '+new Intl.ListFormat('en-US').format(datums)+'. ':'';
      const context=s.variables.size>1?'The entries include different variables or sampling products. A station ID alone cannot establish shared measurements.':
        s.dates.size>1?'The recorded periods differ. Check the timestamps before treating any readings as repeated observations.':
        'Check the dates, variable and reference before counting independent observations.';
      records.push({text:s.count+' kept observations use the same station and product at '+label+'. '+detail+context,
        products:sortProducts(s.products.values()),variable:'Station observations',period:s.dates.size===1?[...s.dates][0]:'Check the returned periods in the kept station summaries.',
        basis:'Identical station and product IDs in the kept evidence',sources:[...s.sources].sort()});
    }
    // Repeated uses of one edition are distinct from relationships between two catalog products.
    for(const [key,count] of [...nonstation].sort(([a],[b])=>compareText(a,b))){
      if(count<2)continue;
      const product=selected.get(key),id=product.productId,catalogEntry=byId.get(id);
      const reviewedEdition=reviewed.get(id)?.edition===product.edition;
      let guidance='Check the variables, locations, dates and processing choices before treating the results as independent.';
      if(reviewedEdition&&id==='spei_gd_v2')
        guidance='Overlapping SPEI windows at the same grid cell can reuse precipitation and potential evapotranspiration inputs. Check the accumulation windows and ending dates.';
      if(reviewedEdition&&id==='mrms_multisensor_qpe')
        guidance='MRMS Pass 1 and Pass 2 can reuse radar observations where their footprints and accumulation periods overlap. Check the field, pass and ending time.';
      const url=catalogEntry?.version===product.edition&&sourceUrl(catalogEntry.documentation_url);
      records.push({text:count+' kept results use the same dataset and edition ('+(catalogEntry?.product_name||id)+'). '+guidance,
        products:[product],variable:'Selected variables',period:'Check each kept period and accumulation window.',
        basis:'Identical dataset and edition in the kept results',sources:url?[url]:[]});
    }
    const covered=new Set();
    for(const rule of inputRelationships){
      const matched=new Map();
      for(const a of rule.left)for(const b of rule.right||rule.left){
        if(a===b||!reviewed.has(a)||!reviewed.has(b))continue;
        covered.add([a,b].sort().join('|'));
        matched.set(a,reviewed.get(a));matched.set(b,reviewed.get(b));
      }
      if(!matched.size)continue;
      const products=sortProducts(matched.values());
      const urls=[...(rule.sources||[]),...products.map(p=>byId.get(p.productId)?.documentation_url)];
      records.push({text:rule.text,products,variable:rule.variable,period:rule.period,basis:rule.basis,
        sources:[...new Set(urls.map(sourceUrl).filter(Boolean))]});
    }
    const products=sortProducts(selected.values());
    if(covered.size<products.length*(products.length-1)/2){
      const unreviewed=products.length<=4?products.flatMap((a,i)=>products.slice(i+1)
        .filter(b=>!covered.has([a.productId,b.productId].sort().join('|'))||reviewed.get(a.productId)?.edition!==a.edition||reviewed.get(b.productId)?.edition!==b.edition)
        .map(b=>a.productId+' / '+b.productId)):[];
      const pairs=unreviewed.length?' ('+unreviewed.join(', ')+')':'';
      records.push({text:'Other pairwise input relationships in this selection have not been established here'+pairs+'. Review the shared-input note for each product.',
        products,variable:'Selected variables',period:'Selected periods and editions',basis:'Relationship unverified',sources:[]});
    }
    return records;
  }
  function sharedInputs(items){return currentLineage(items).map(record=>record.text);}

  // Kept evidence is immutable except for analyst notes. Use its identity and observed scope
  // to bind a warning list to a selection without copying notes, raw rows or polygon geometry.
  const selectionFields=['productId','edition','keptAt','kind','start','end','footprint','stationId','seriesId','datum','fileId','retrievedAt','responseDigest'];
  function selectionFor(items){
    return sortSelection(items.map(item=>{
      const fields=Object.fromEntries(item.facts||[]),scope=item.scope;
      const identity={productId:item.productId,edition:item.edition||''};
      if(item.keptAt)identity.keptAt=item.keptAt;
      if(item.kind)identity.kind=item.kind;
      if(scope){
        identity.start=scope.start;identity.end=scope.end;
        identity.footprint=scope.mode==='area'?scope.geometrySha256+' · '+scope.bufferKm+' km buffer':scope.lat+', '+scope.lon+' · '+scope.radiusKm+' km radius';
      }
      for(const [key,value] of [['stationId',fields['Station ID']],['seriesId',fields['Series ID']],['datum',fields.Datum],
        ['fileId',fields['File ID']||fields['Scene ID']],['retrievedAt',fields['Retrieved at']],
        ['responseDigest',fields['Raw response SHA-256']||fields['Extract SHA-256']]])if(value)identity[key]=value;
      return identity;
    }));
  }
  function sortSelection(selection){
    return selection.map(item=>[JSON.stringify(item),item]).sort(([a],[b])=>compareText(a,b)).map(([,item])=>item);
  }
  function invalidLineage(){throw Error('This project contains invalid saved shared-input evidence.');}
  const lineageText=value=>typeof value==='string'; // The complete project already has a UTF-8 byte limit.
  function readSnapshot(snapshot){
    if(!snapshot||!Array.isArray(snapshot.selection)||!(snapshot.records===null||Array.isArray(snapshot.records)))invalidLineage();
    const selection=sortSelection(snapshot.selection.map(item=>{
      if(!item||!lineageText(item.productId)||!item.productId||!lineageText(item.edition))invalidLineage();
      const identity={};
      for(const key of selectionFields)if(Object.hasOwn(item,key)){
        if(!lineageText(item[key]))invalidLineage();
        identity[key]=item[key];
      }
      return identity;
    }));
    const identities=new Set(selection.map(productKey));
    const records=snapshot.records?.map(record=>{
      if(!record||!lineageText(record.text))invalidLineage();
      if(Object.keys(record).length===1)return {text:record.text}; // An imported v0.3 warning has no recorded source metadata.
      if(!Array.isArray(record.products)||!record.products.length||![record.variable,record.period,record.basis].every(lineageText)||
        !Array.isArray(record.sources)||!record.sources.every(url=>lineageText(url)&&url&&sourceUrl(url)===url))invalidLineage();
      const products=record.products.map(p=>{
        if(!p||!lineageText(p.productId)||!lineageText(p.edition)||!identities.has(productKey(p)))invalidLineage();
        return {productId:p.productId,edition:p.edition};
      });
      return {text:record.text,products,variable:record.variable,period:record.period,basis:record.basis,sources:[...record.sources]};
    })??null;
    return {selection,records};
  }
  function openLineage(value,items){
    const selection=selectionFor(items);
    const legacy=value.sharedInputs;
    if(legacy!==undefined&&(!Array.isArray(legacy)||!legacy.every(lineageText)))invalidLineage();
    if(value.sharedInputEvidence===undefined)return [{selection,records:legacy?.map(text=>({text}))??null}];
    const data=value.sharedInputEvidence;
    if(data?.schema!==lineageSchema||!Array.isArray(data.snapshots)||!data.snapshots.length)invalidLineage();
    const snapshots=data.snapshots.map(readSnapshot),keys=snapshots.map(s=>JSON.stringify(s.selection));
    if(keys[0]!==JSON.stringify(selection)||new Set(keys).size!==keys.length)invalidLineage();
    if(legacy!==undefined&&JSON.stringify(snapshots[0].records?.map(r=>r.text))!==JSON.stringify(legacy))invalidLineage();
    // This optional view describes the exporting build. Always compute current guidance locally on reopen.
    if(data.currentAtExport!==undefined){
      if(!Array.isArray(data.currentAtExport))invalidLineage();
      readSnapshot({selection,records:data.currentAtExport});
    }
    return snapshots;
  }
  function recordMatches(a,b){
    if(a.text!==b.text)return false;
    if(!a.products||!b.products)return true; // Legacy projects can only attest to their wording.
    return a.variable===b.variable&&a.period===b.period&&a.basis===b.basis&&
      JSON.stringify(sortProducts(a.products))===JSON.stringify(sortProducts(b.products))&&
      JSON.stringify([...a.sources].sort())===JSON.stringify([...b.sources].sort());
  }
  function lineageView(items,keptLineage=null){
    const selection=selectionFor(items),current=currentLineage(items),key=JSON.stringify(selection);
    const matched=keptLineage?.find(s=>JSON.stringify(s.selection)===key);
    const snapshot=matched||keptLineage?.[0];
    const recorded=snapshot?snapshot.records:current,selectionChanged=!!snapshot&&!matched;
    const added=recorded===null?current:current.filter(r=>!recorded.some(old=>recordMatches(old,r)));
    const removed=recorded?.filter(old=>!current.some(r=>recordMatches(old,r)))||[];
    const addedDetails=current.some(r=>r.products?.length&&recorded?.some(old=>!old.products&&old.text===r.text));
    return {recorded,current,changed:selectionChanged||!!(added.length||removed.length),selectionChanged,addedDetails,added,removed,
      selection,recordedSelection:snapshot?.selection||selection,earlierSelections:keptLineage?.filter(s=>s!==snapshot)||[]};
  }
  function lineageExport(items,keptLineage=null){
    if(!items.length)return {};
    const view=lineageView(items,keptLineage);
    const records=view.selectionChanged?view.current:view.recorded;
    const snapshots=[{selection:view.selection,records}];
    if(view.selectionChanged)snapshots.push({selection:view.recordedSelection,records:view.recorded});
    snapshots.push(...view.earlierSelections);
    const evidence={schema:lineageSchema,snapshots};
    if(!view.selectionChanged&&(view.changed||view.addedDetails||records===null))evidence.currentAtExport=view.current;
    return {...(records===null?{}:{sharedInputs:records.map(r=>r.text)}),sharedInputEvidence:evidence};
  }
  async function open(value,query,products){
    if(value.keptResults===undefined)return {};
    if(!Array.isArray(value.keptResults))throw Error('Invalid list of kept results.');
    const keptResults=value.keptResults.map(v=>validate(v,products)),keptFootprints={};
    const hashes=new Set(keptResults.filter(r=>r.scope.mode==='area').map(r=>r.scope.geometrySha256));
    const areas=root.SiteAreas||(typeof require==='function'&&require('./areas.js'));
    async function verifiedDigest(data){
      let hash;
      try{hash=await areas.sha256(JSON.stringify(data));}catch(_){/* Unavailable verification must stop the import. */}
      if(!digest(hash))throw Error('SHA-256 verification is unavailable. Open the inventory with preview.py on 127.0.0.1 or over HTTPS, then reopen the project.');
      return hash;
    }
    for(const item of keptResults){
      if(item.observations&&await verifiedDigest(item.observations)!==item.observationsSha256)
        throw Error('A kept station preview does not match its SHA-256. Open the original project locally or over HTTPS.');
    }
    const current=hashes.size&&query.mode==='area'?await verifiedDigest(query.geometry):null;
    for(const hash of hashes){
      if(hash===current){keptFootprints[hash]=query.geometry;continue;}
      // A project can omit a separate footprint for its active polygon. The
      // stored JSON can differ from the normalized query even in key order.
      const raw=value.keptFootprints?.[hash]??(query.mode==='area'?value.query?.geometry:null);
      if(!raw||await verifiedDigest(raw)!==hash)throw Error('A kept result’s boundary is missing or does not match its SHA-256.');
      const ref=keptResults.find(r=>r.scope.geometrySha256===hash&&r.scope.basin)?.scope.basin;
      if(ref&&root.SiteGlobalBasins?.reference({...ref,geometrySha256:hash})){
        try{const bundled=await root.SiteGlobalBasins.load(ref.layer,ref.id);
          if(bundled.source.geometrySha256===hash){keptFootprints[hash]=bundled.geometry;continue;}
        }catch(_){ /* The original embedded geometry can still be validated offline. */ }
      }
      // Validate topology, then preserve exactly what was hashed for later saves.
      root.SiteGeometry.normalize(raw);
      keptFootprints[hash]=raw;
    }
    const keptLineage=openLineage(value,keptResults),recorded=keptLineage[0].records;
    return {keptResults,keptFootprints,keptLineage,...(recorded===null?{}:{sharedInputs:recorded.map(r=>r.text)})};
  }
  const api={schema,facts,observation,observationFacts,displayObservationFacts,displayEpoch,km2PerMi2,metricArea,displayArea,flagGuide,footprint,scopeLabel,sourceUrl,validate,sharedInputs,lineageView,lineageExport,open};
  root.SiteKeptResults=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
