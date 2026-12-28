/* Project-specific shortlist. Evidence describes the actual scope of a provider check. */
(function (root) {
  'use strict';
  const publicProviders=[
    [/^NOAA/,'NOAA'],[/^USGS/,'USGS'],[/^NASA/,'NASA'],[/^ESA /,'ESA'],[/^ECMWF/,'ECMWF / Copernicus'],
    [/^DWD /,'DWD / GPCC'],[/^GRDC\b/,'GRDC'],[/^European Commission JRC\b/,'European Commission JRC'],[/^(?:Copernicus|CEMS|European Commission Copernicus)/,'Copernicus'],
    [/^U\.S\. Geological Survey\b/,'USGS'],[/\bORNL DAAC\b/,'ORNL DAAC (NASA archive)'],
    [/^Met Office/,'Met Office'],[/^US National Ice Center/,'USNIC / NSIDC'],[/^PSMSL$/,'PSMSL'],[/^USDA NRCS/,'USDA NRCS'],
    [/^National Drought Mitigation Center/,'U.S. Drought Monitor partners']
  ];
  function publisher(name) {
    const match=publicProviders.find(([pattern])=>pattern.test(name));
    return {name:match?.[1] || (name.startsWith('UCSB Climate Hazards')?'UCSB CHC':name.split(/;| \/ /)[0]),publicService:!!match};
  }
  function key(id,hazard,measurementId) {
    return id+'/'+(hazard||'all')+(id==='ghcn_daily'&&hazard==='drought'&&measurementId==='daily-rain'?'/precipitation':'');
  }
  // Use the same text for the on-screen guide, the printable brief and the plain-text handoff.
  const dailyNotes=[
    ['GHCN-Daily','Use PRCP for the station’s observation day. Check flags and missing days.'],
    ['IMERG','Integrate valid half-hourly rates over their intervals. Check retrieval support at high latitudes.'],
    ['ERA5 and ERA5-Land','Use each product’s accumulation convention and convert metres to millimetres.'],
    ['MRMS','Choose one 24-hour field per day at a common ending hour and retain the selected pass. Hourly updates of that field overlap.'],
    ['NLDAS-2','Sum 24 non-overlapping hourly amounts and flag incomplete days. Rainf covers the previous hour. For a UTC day, use 01:00 through the next 00:00 UTC. The search includes midnight on the following date.']
  ];
  function rainGuide(hazard,id){
    if(id==='daily-rain'&&['drought','precipitation'].includes(hazard)){
      const notes=hazard==='precipitation'?[...dailyNotes,['Stage IV','For 24-hour totals, check the regional archive and ending hour.']]:dailyNotes;
      return {lead:'Match the start and end of each rainfall day. Overlapping 24-hour totals can double-count rain.',notes};
    }
    if(id==='subdaily-rain'&&hazard==='precipitation')return {
      lead:'Match the interval and end time before combining rates or totals.',
      notes:[
        ['Station reports','Check whether a total spans several reporting intervals.'],
        ['MRMS','Retain the selected MultiSensor pass.'],
        ['Satellite rates','Integrate over each interval. Historical TRMM 3B42 uses three-hour intervals.'],
        ['ERA5','Each hourly precipitation amount covers the preceding hour.'],
        ['ERA5-Land','On the hourly CDS grid, use 01 UTC directly. Difference successive steps through the next 00 UTC, which holds the 24-hour total.']
      ]};
    return null;
  }
  function rainText(hazard,id){
    const guide=rainGuide(hazard,id);
    return [guide.lead,...guide.notes.map(([name,text])=>name+' · '+text)].join(' ');
  }
  const dailyRain=['daily-rain','Daily precipitation',['chirps_v2_daily','chirps_v3_daily_rnl','chirps_v3_daily_sat','prism_conus_daily_ppt','daymet_v4r1_daily_prcp','gridmet_daily_precipitation','ghcn_daily','gpm_imerg_final_v07b','era5_single_level_water_balance','era5_land_water_balance','mrms_radaronly_qpe','mrms_multisensor_qpe','nldas2_hourly_forcing_precip'],
    rainText('drought','daily-rain')];
  const designRain=['design-rain','Design rainfall (IDF)',['noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot'],'Select a published precipitation-frequency depth or intensity, duration and annual exceedance probability. The Atlas 15 Montana pilot is a preliminary comparison product.'];
  const dailyFlow=['daily-flow','Observed daily mean river discharge',['usgs_streamflow','grdc_discharge'],
    'Select a gauge and compare daily means over the period returned. Check units, gaps, regulation and drainage area. A 7Q10 estimate needs an adequate long record and a separate low-flow frequency analysis.',{
      usgs_streamflow:[
        ['Discharge statistic','USGS parameter 00060, daily mean statistic 00003. Retain the station, reporting day and returned unit, usually ft³/s.'],
        ['Access and qualification','Daily observations can be retrieved at listed USGS gauges. Retain provisional or approved qualifiers and check for gaps, diversions and regulation before deriving low-flow statistics.']
      ],
      grdc_discharge:[
        ['Discharge statistic','Request daily mean discharge in m³/s. Retain the station, contributing area, units and record supplied by GRDC.'],
        ['Access and qualification','The station directory identifies candidates. Obtain the daily series under GRDC terms and inspect missing days and regulation before deriving low-flow statistics.']
      ]
    }];
  const actualET=['actual-et','Actual evapotranspiration',['gleam_v4_2a_actual_evaporation','openet_ensemble_monthly_v2','modis_mod16a2gf_actual_et'],
    'Choose the support of the actual water loss estimate. Compare daily rates, calendar-month totals or composite totals only after matching units and dates.',{
      gleam_v4_2a_actual_evaporation:[
        ['Variable and support','GLEAM v4.2a E is actual land evaporation. Daily E is in mm/day. Monthly and annual aggregates have their own units and support.'],
        ['Missing values','Inspect the selected native file. The sampled daily E header declares −999, and the sampled annual file uses NaN. Negative net evaporation can represent condensation.']
      ],
      openet_ensemble_monthly_v2:[
        ['Variable and support','OpenET v2 et_ensemble_mad is actual ET in mm per calendar month. A monthly total cannot resolve individual days within the month.'],
        ['Ensemble support','Inspect per-pixel model count and range. DisALEXI is unavailable before 2001. Smaller monthly ensemble counts change the basis for comparison.']
      ],
      modis_mod16a2gf_actual_et:[
        ['Variable and support','MOD16A2GF.061 ET_500m is a gap-filled actual ET sum over each 8-day composite. The last composite covers 5 or 6 days.'],
        ['Scale and mask','Mask fill and non-vegetated codes and inspect ET_QC_500m before applying the 0.1 scale to stored ET (mm per composite). Use actual interval length for a mean daily rate.']
      ]
    }];
  const regionalStorage=['storage-anomaly','Regional terrestrial water-storage anomaly',['grace_jpl_mascon_cri_rl063_v04'],
    'Use a monthly regional storage anomaly for a basin large enough to resolve with GRACE. The water-equivalent thickness integrates multiple stores. Check the land mask. Ocean mass changes cannot establish terrestrial water storage.',{
      grace_jpl_mascon_cri_rl063_v04:[
        ['Storage reference','JPL describes anomalies relative to the January 2004–December 2009 mean. Record the reference used for the selected RL06.3Mv04 series and any rebaselining.'],
        ['Spatial and time support','Monthly lwe_thickness in cm of liquid-water-equivalent thickness across terrestrial stores. The 0.5° grid posts 3° mascon estimates. Check basin size, leakage, missing months and actual solution bounds.']
      ]
    }];
  const spei=['spei','Meteorological drought index (SPEI)',['spei_gd_v2'],
    'Choose the accumulation window for the precipitation-minus-potential-evapotranspiration index. Retain the edition, local date and fitting reference when comparing values.',{
      spei_gd_v2:[
        ['Edition and reference','SPEI-GD v2 uses ERA5 precipitation and Singer hPET. The versioned deposit and sampled headers leave its fitting reference unspecified.'],
        ['Date and mask','Unitless index by local calendar date using fixed hPET UTC offsets. The sampled 30-day files use a proleptic Gregorian calendar and NaN fill. Check the selected window and native cells.']
      ]
    }];
  const measurements={
    precipitation:[
      [dailyRain[0],dailyRain[1],['stage_iv',...dailyRain[2]],rainText('precipitation','daily-rain')],
      ['subdaily-rain','Subdaily precipitation',['stage_iv','gpm_imerg_final_v07b','mrms_radaronly_qpe','mrms_multisensor_qpe','nldas2_hourly_forcing_precip','trmm_3b42_v7','ghcnh_hourly','isd_global_hourly','era5_single_level_water_balance','era5_land_water_balance'],
        rainText('precipitation','subdaily-rain')],
      designRain
    ],
    temperature:[
      ['daily-extrema','Station daily maximum or minimum air temperature',['ghcn_daily'],'Select station TMAX or TMIN. Check its observation day, flags and completeness for the requested dates.'],
      ['hourly-air','Hourly near-surface air temperature',['ghcnh_hourly','isd_global_hourly','era5_t2m'],'Distinguish station reports from ERA5 hourly 2 m analyses. Check measurement height, timestamps and missing reports.'],
      ['interval-extrema','Modelled interval maximum or minimum air temperature',['era5_t2m_interval_extrema'],'Use the ERA5 forecast extrema and retain forecast origin, step and interval bounds. A maximum of hourly instantaneous samples can miss the interval peak.']
    ],
    flood:[
      [dailyFlow[0],'Daily mean river discharge',dailyFlow[2],'Check the station’s daily series, statistic and flags.'],
      ['annual-peak','Annual instantaneous peak discharge',['usgs_streamflow'],'Check the USGS annual peak record, including the water year, date and qualifiers. The station preview shows daily means.',{
        usgs_streamflow:[['Peak record','The station search covers daily mean discharge. It can miss gauges with annual peaks. Check USGS peak records separately even if the daily search returns no stations.']]
      }],
      ['high-water','Surveyed high-water mark elevation',['usgs_hwm_harvey_2017'],'The catalog includes the Harvey high-water mark survey. Check the mark, elevation datum and survey quality.'],
      ['flood-extent','Observed flood extent',['cems_gfm','gfd_modis_v1','cems_rapid_mapping'],'Use the observed delineation layer. Check acquisition time, observation masks and event activation.'],
      ['design-depth','Modelled 100-year river flood depth',['jrc_glofas_rp100_depth','fathom_gfm3'],'Select the fluvial depth layer for 1% annual exceedance probability. Check the native cell and scenario.'],
      ['coastal-level','Observed coastal water level / storm tide',['noaa_coops_water_level','gesla41','gesla3'],'Find a gauge operating during the event. Compare observed total water level using the sampling interval, datum and epoch. A surge residual also requires compatible predicted tides.'],
      designRain
    ],
    snow:[
      ['snow-cover','Mapped snow cover',['modis_snow_mod10a1','ims_snow_ice'],'Check MODIS cloud and quality flags or the IMS daily snow/ice class and grid edition.'],
      ['measured-swe','Station-measured snow water equivalent',['nrcs_snotel_daily_swe'],'The reviewed NRCS directory supplies candidate stations. Retrieve daily WTEQ and its flags.'],
      ['modelled-swe','Modelled snow water equivalent',['nohrsc_snodas_daily_swe','era5_single_level_water_balance','era5_land_water_balance'],'Use modelled SWE. ERA5 calls the water-equivalent state snow_depth and ERA5-Land calls it snow_depth_water_equivalent.'],
      ['daily-snowfall','Station daily snowfall',['ghcn_daily'],'Use GHCN-Daily SNOW for new snowfall depth in millimetres. Check reporting dates and flags. A multi-day total cannot establish each day’s snowfall. Snow depth on the ground (SNWD) is available separately from NOAA where reported.']
    ],
    drought:[
      dailyFlow,actualET,regionalStorage,spei,
      ['groundwater','Measured depth to groundwater',['usgs_groundwater_discrete_levels'],'Check the well, reference surface, units and discrete measurement date.'],
      ['classification','U.S. drought classification',['usdm_weekly_drought'],'Check the weekly drought category and valid date.'],
      ['soil-moisture','Satellite-retrieved surface soil moisture',['smap_l3_enhanced_surface_moisture','esa_cci_sm_combined_v09_2'],'Check the retrieval flags, sensing depth and valid land pixels.'],
      ['root-zone','Modelled root-zone soil moisture',['smap_l4_surface_rootzone_moisture'],'Check the root-zone field and any dates when the model ran without contemporaneous SMAP observations.'],
      dailyRain
    ]
  };
  function measurement(hazard,id){return measurements[hazard]?.find(row=>row[0]===id);}
  function measurementFacts(hazard,id,productId,selection={}) {
    const facts=measurement(hazard,id)?.[4]?.[productId]||[];
    const windowDays=String(selection?.window||'');
    const validWindow=['5','30','90','180','360'].includes(windowDays);
    const directChoice=!id && (!hazard || hazard==='drought') && productId==='spei_gd_v2' && validWindow;
    if (!directChoice && (id!=='spei' || !facts.length)) return facts;
    const windowNote=validWindow ? windowDays+'-day accumulation' : 'Choose 5, 30, 90, 180 or 360 days in the access plan.';
    return [['SPEI accumulation window',windowNote],...facts];
  }
  function elements(hazard) {
    if(hazard==='snow')return ['SNOW','MDSF'];
    return hazard==='precipitation'?['PRCP','MDPR']:hazard==='temperature'?['TMAX','TMIN']:null;
  }
  function ghcnHint(station,hazard,query) {
    const wanted=elements(hazard), span=Date.parse(query.end)-Date.parse(query.start)+86400000;
    let best=null;
    for(const v of station.variables||[]) {
      if(v.key==='MDPR' || v.key==='MDSF' || (wanted&&!wanted.includes(v.key)) || !v.start) continue;
      const overlap=Math.max(0,Math.min(Date.parse(v.end||query.end),Date.parse(query.end))-Math.max(Date.parse(v.start),Date.parse(query.start))+86400000);
      const percent=v.providerRecordCoveragePercent;
      if(!overlap || !Number.isFinite(percent) || percent<0 || percent>100) continue;
      const score=overlap/span*percent;
      if(!best||score>best.score) best={key:v.key,percent,score};
    }
    return best;
  }
  // A directory hit is a location. Only its relevant series, element or
  // product inventory can establish a period match, never a count of values.
  function stationPeriod(id,hazard,station,query) {
    if(station.locationConflict)return 'unresolved';
    if(id==='grdc_discharge')return station.dateState==='Year ranges overlap'?'match':station.dateState==='Outside project years'?'outside_period':'unresolved';
    if(id==='nrcs_snotel_daily_swe')return station.dateState;
    if(id==='noaa_coops_water_level'){
      const state=station.coopsAvailability?.state;
      return ['match','partial'].includes(state)?'match':['outside_period','product_not_listed'].includes(state)?state:'unresolved';
    }
    if(id==='ghcn_daily'){
      if(!station.variables?.length)return station.unsupportedElementsOnly?'product_not_listed':'unresolved';
      const keys=elements(hazard);
      if(keys){
        const variables=station.variables.filter(v=>keys.includes(v.key));
        if(!variables.length)return station.incompleteElements?'unresolved':'product_not_listed';
        station={...station,variables};
      }
    }
    const providers=root.SiteProviders||(typeof require==='function'&&require('./providers.js'));
    const status=providers.previewWindow(id,query,station).coverageStatus;
    if(station.incompleteElements&&status==='no_overlap')return 'unresolved';
    return status==='nominal_overlap'?'match':status==='no_overlap'?'outside_period':'unresolved';
  }
  function stationSummary(id,hazard,result,query) {
    const located=result.otherStations?.length?result.stations.concat(result.otherStations):result.stations;
    const area=query.mode==='area',total=located.length;
    const complete=!!result.complete&&!result.error&&!result.cancelled&&!result.savedExample;
    const scope=id==='usgs_streamflow'?'daily discharge':id==='noaa_coops_water_level'?'water level':
      id==='grdc_discharge'?'discharge':id==='nrcs_snotel_daily_swe'?'station operating':
      ({precipitation:'precipitation',temperature:'temperature',snow:'snowfall'})[hazard]||'weather';
    const counts={total,inside:0,buffer:0,withinRadius:0,matching:0,matchingInside:0,outsidePeriod:0,unlisted:0,unresolved:0};
    for(const s of located){
      const inside=area&&s.relation==='inside';
      counts[area?(inside?'inside':'buffer'):'withinRadius']++;
      const period=stationPeriod(id,hazard,s,query);
      if(period==='match'){counts.matching++;if(inside)counts.matchingInside++;}
      else if(period==='outside_period')counts.outsidePeriod++;
      else if(period==='product_not_listed')counts.unlisted++;
      else counts.unresolved++;
    }
    const stations=n=>n.toLocaleString('en-US')+(n===1?' station':' stations');
    // A successful empty NCEI response can occur where NOAA lists active stations.
    // A nonempty directory filtered to zero by the project geometry is distinct.
    const {emptyTilesTotal,searchTilesTotal}=result;
    const rawCount=result.searchedRecordsTotal??result.searchedRecords;
    const allEmpty=emptyTilesTotal>0&&emptyTilesTotal===searchTilesTotal;
    if(id==='ghcn_daily'&&complete&&!total&&(allEmpty||!(rawCount>0))){
      const message=allEmpty&&rawCount>0?'All final NOAA search boxes returned no station records.':
        rawCount===0?'NOAA returned no station records.':'No stations were returned and the NOAA metadata count is unknown.';
      return {...counts,scope,complete:false,emptyDirectory:true,
        summary:message+' Local coverage remains unresolved. Check the NOAA station file or a known station ID before excluding GHCN-Daily.'};
    }
    if(id==='ghcn_daily'&&result.directorySource==='ghcn-station-file'){
      const where=area?stations(counts.inside)+' inside your boundary · '+counts.buffer+' in the outside buffer':stations(total)+' within your search radius';
      return {...counts,scope,complete:false,locationsOnly:true,
        summary:'NOAA station file · '+where+'. The file lists locations only. It cannot confirm elements or dates.'};
    }
    const where=!complete&&!total?'No station locations confirmed yet':area?
      stations(counts.inside)+' inside your boundary'+(counts.buffer||query.bufferKm>0?' · '+counts.buffer+' outside within the buffer':''):
      stations(total)+' within your search radius';
    const {matching,unresolved}=counts;
    if(id==='ghcn_daily'&&complete&&(emptyTilesTotal>0||emptyTilesTotal===null)){
      const note=emptyTilesTotal>0?emptyTilesTotal+' of '+searchTilesTotal+' NOAA search boxes returned no metadata.':'Earlier NOAA box counts are unknown.';
      return {...counts,scope,complete:false,partialDirectory:true,summary:where+' · '+matching+' with overlapping '+scope+' dates. '+note+' Coverage in those boxes remains unresolved.'};
    }
    const unit=id==='grdc_discharge'?'years':'dates';
    let dates;
    if(matching)dates=stations(matching)+' with overlapping '+scope+' '+unit+(area&&!counts.matchingInside?' (buffer only)':'')+(unresolved?' · '+unresolved+' unresolved':'');
    else if(!complete||unresolved)dates=unresolved?'Record coverage unresolved at '+stations(unresolved):'Record coverage unresolved';
    else if(!total)dates='No listed stations to check for your '+unit;
    else if(id==='nrcs_snotel_daily_swe')dates='0 station operating periods overlap your dates';
    else dates='0 matching '+scope+' records for your '+unit;
    const prefix=result.savedExample?'Saved example · ':complete?'':'Partial search · ';
    return {...counts,scope,complete,summary:prefix+where+' · '+dates+'.'};
  }
  function stationEvidence(id,hazard,result,query) {
    const coverage=stationSummary(id,hazard,result,query);
    if(coverage.emptyDirectory)return {level:0,label:'Empty NOAA directory · Coverage unresolved',detail:coverage.summary,coverage};
    if(coverage.locationsOnly)return {level:0,label:'NOAA station file · Coverage unresolved',detail:coverage.summary,coverage};
    const detail=coverage.summary+' Listed periods can have gaps. Check observations separately.';
    if(coverage.matching){
      const label=query.mode==='point'?'In search radius':coverage.matchingInside?'Inside project area':'In project buffer';
      return {level:2,label:'Stations listed · '+label,detail,coverage};
    }
    if(coverage.complete&&!coverage.unresolved)
      return {level:-1,label:coverage.total?coverage.summary:'No stations listed in this area',detail,coverage};
    return {level:0,label:coverage.total?'Stations listed · Coverage unresolved':'Station coverage unresolved',detail,coverage};
  }
  function fileEvidence(profile,response,query) {
    if(response.footprintWarning&&!response.files?.length)
      return {level:0,label:'Check scene location',detail:response.footprintWarning};
    if (response.files?.length) {
      const scope=profile.spatialMode==='global'?'global files':query.mode==='area'?'area envelope':'project point';
      return {level:2,label:'Files listed · '+scope,detail:'Provider file metadata overlap the request. Check the cell, variable and observation dates in the files.'+(response.footprintWarning?' '+response.footprintWarning:'')};
    }
    if (response.complete && !response.error && !response.cancelled)
      return {level:-1,label:'No matching files listed',detail:'The provider returned a complete empty listing for this request.'};
    return {level:0,label:'File coverage unresolved',detail:'The provider listing was incomplete or unavailable.'};
  }
  function previewEvidence(id,hazard,result) {
    const wanted=id==='ghcn_daily' && elements(hazard), days=new Set(), qualifications=new Set();
    const chart=id==='ghcn_daily'&&(root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js')));
    for (const series of result.series || []) {
      if (wanted && !wanted.includes(series.key)) continue;
      const points=chart?chart.model(series,result.window,id).rows:series.points||[];
      for (const p of points) {
        if(!Number.isFinite(p.value)||p.flags?.qualityFlag)continue;
        if(p.ambiguousRain)qualifications.add('H-flagged zero with indeterminate amount');
        else if(p.presumedZero)qualifications.add('missing value presumed zero');
        else if(p.trace)qualifications.add('trace below measurement precision');
        else days.add(p.time.slice(0,10));
      }
    }
    let scope='';
    let waterLevelScope;
    if (id==='noaa_coops_water_level') {
      const availability=result.provenance?.coopsAvailability;
      const product=result.window.product || availability?.product || result.series?.[0]?.key;
      const datum=result.provenance?.datumCode || result.provenance?.datum || availability?.selectedDatum;
      const coops=root.SiteCoopsAvailability || require('./coops-availability.js');
      const productLabel=['water_level','hourly_height'].includes(product) ? coops.productSpec({coopsProduct:product}).label : 'Sampling interval unrecorded';
      scope=productLabel+' · '+(datum?'datum '+datum:'datum unrecorded');
      waterLevelScope={product,datum};
    }
    const detail=[result.station.id,result.window.start+' to '+result.window.end,scope,...qualifications].filter(Boolean).join(' · ');
    if (days.size) return {level:3,label:(id==='ghcn_daily'?'Quantified values':'Observations returned')+' · '+days.size+' '+(days.size===1?'day':'days')+(scope?' · '+result.station.id+' · '+scope:''),detail,
      ...(waterLevelScope?{waterLevelScope}:{}),
      stationId:result.station.id,observationDays:[...days].sort(),window:{start:result.window.start,end:result.window.end}};
    if (wanted && ['precipitation','snow'].includes(hazard) && result.series.some(s=>s.key===wanted[0] && s.points.some(p=>Number.isFinite(p.multiDay?.value))))
      return {level:2,label:hazard==='snow'?'Multi-day snowfall reported':'Multi-day precipitation reported',detail};
    if(qualifications.size)return {level:2,label:'No quantified daily amount · '+[...qualifications].join(' / '),detail,stationId:result.station.id};
    return null;
  }
  function isObservationLookup(result,rule) {
    return /^Find /.test(result.label) || (!!rule?.station_lookup_label && result.label===rule.station_lookup_label);
  }
  function rankDetails(scoped,{byId,rules,evidence,hazard,offshore,regionalRain,limit,query,measurementId=''}) {
    const choice=measurement(hazard,measurementId);
    if(choice)scoped=scoped.filter(r=>choice[2].includes(r.productId));
    const catalogCount=scoped.length;
    const access=root.SiteAccess||(typeof require==='function'&&require('./access.js'));
    if(query && scoped.some(r=>r.productId==='nrcs_snotel_daily_swe'&&r.networkInScope) &&
        !access.hasSnotelStation(query)){
      scoped=scoped.filter(r=>r.productId!=='nrcs_snotel_daily_swe');
    }
    const landNetworks=['ghcn_daily','ghcnh_hourly','isd_global_hourly','grdc_discharge','gsim_indices','usgs_streamflow','nrcs_snotel_daily_swe'];
    const terrestrial=['cems_gfm','cems_rapid_mapping','gesla3','gesla41','psmsl_rlr','nasa_coolr'];
    const landFloodLayers=['dfo_event_archive','fathom_gfm3','gfd_modis_v1'];
    const state=r=>measurementId==='annual-peak'&&r.productId==='usgs_streamflow'?0:evidence.get(key(r.productId,hazard,measurementId))?.level ?? 0;
    const kind=r=>r.productId==='noaa_coops_water_level'&&(r.atCoastalGauge||state(r)>=2)?'local coastal water level':
      rules[r.productId].support_type==='grid' && rules[r.productId].domain.kind==='regional'?'regional grid':rules[r.productId].support_type;
    const nationalRiver=r=>['flood','drought'].includes(hazard) && !offshore && r.productId==='usgs_streamflow' && r.networkInScope;
    const regionalConcern=r=>(r.landCheck?.withinLake && !r.landCheck.lakeShore && state(r)<3) ||
        !(state(r)>=3||state(r)===2&&rules[r.productId].support_type==='station') && (r.spatialRelation==='unknown'||r.spatialRelation==='near'&&!nationalRiver(r)&&!droughtMonitor(r));
    const regionalStorm=r=>regionalRain && (!choice||measurementId==='subdaily-rain') && r.status==='possible' ? (r.productId==='stage_iv'?2:r.productId==='gpm_imerg_final_v07b'?1:0) : 0;
    const fit=r=>r.status==='possible'||state(r)>=2&&rules[r.productId].support_type==='station'?2:isObservationLookup(r,rules[r.productId])?1:0;
    const documented=r=>r.temporalSegments?.some(s=>s.kind==='documented');
    const snowWater=r=>hazard==='snow' && ((r.productId==='nrcs_snotel_daily_swe' && r.networkInScope) ||
      (r.productId==='nohrsc_snodas_daily_swe' && r.status==='possible' && r.spatialRelation==='within'));
    const recentIndicator=r=>['Check recent files','Latest dates unchecked'].includes(r.label) && r.spatialRelation==='within' &&
      !r.partial && !r.temporalQualifications?.length && !r.landCheck?.withinLake && !r.landCheck?.iceRegion;
    const droughtMonitor=r=>hazard==='drought' && r.productId==='usdm_weekly_drought' &&
      (r.domesticLandAssessment || recentIndicator(r) || r.status==='possible' && (r.spatialRelation==='within' || r.partialFromLimitedLakes) || r.label==='Check extent edge' &&
        r.landCheck?.nearCoast && r.landCheck.nearCountryIds?.length>0 && r.landCheck.nearCountryIds.every(id=>rules[r.productId].domain.country_ids.includes(id)));
    const droughtIndicator=r=>hazard==='drought' && (r.status==='possible' || r.productId.startsWith('smap_')&&recentIndicator(r)) && ['spei_gd_v2','smap_l3_enhanced_surface_moisture','smap_l4_surface_rootzone_moisture','esa_cci_sm_combined_v09_2'].includes(r.productId);
    const countryFlood=hazard==='flood'&&query?.mode==='area'&&scoped.some(r=>r.landCheck?.mappedCountry);
    const localOperator=r=>snowWater(r) || droughtMonitor(r) || nationalRiver(r) || (r.productId==='noaa_coops_water_level' && r.networkInScope && !countryFlood) ||
      (r.status==='possible' && r.spatialRelation==='within' && rules[r.productId].domain.kind==='regional' && /^NOAA/.test(byId.get(r.productId).provider));
    const catalogue=byId, authority=r=>publisher(catalogue.get(r.productId).provider).publicService;
    const contextual=r=>!choice && (rules[r.productId].context_for?.includes(hazard) || false);
    // The weekly drought classification remains a starting point for short drought queries.
    // Its cadence warning still appears on the result and in exports.
    const scaleConcern=r=>!!r.resolutionChecks?.length && !droughtMonitor(r) ||
      rules[r.productId].time?.release_cadence==='annual' && r.confirmedThrough && query?.start>r.confirmedThrough && state(r)<=0;
    const partialPenalty=r=>!!r.partial && !(hazard==='drought' && (r.partialFromLimitedLakes||droughtMonitor(r)));
    const fullMonths=query && query.start.endsWith('-01') && new Date(Date.parse(query.end)+86400000).getUTCDate()===1;
    const rainScope=query && (hazard==='precipitation'||measurementId==='daily-rain');
    const geo=root.SiteGeometry || (typeof require==='function'&&require('./geometry.js'));
    const highLatitude=rainScope && (query.mode==='area'?geo.searchBoxes({...query,bufferKm:0}).some(box=>box[3]>60||box[1]<-60):Math.abs(query.lat)>=60);
    const groups=root.InventoryApp?.data?.hazard_groups || (typeof require==='function'&&require('../data/hazard_groups.json')) || [];
    const sequence=choice?.[2]||groups.find(g=>g.id===hazard)?.products||[];
    const catalogueOrder=id=>sequence.includes(id)?sequence.indexOf(id):Number.MAX_SAFE_INTEGER;
    function rainfallPreference(r) {
      if(hazard!=='precipitation' && measurementId!=='daily-rain')return 0;
      const id=r.productId;
      if(id==='stage_iv' && r.status==='possible' && r.spatialRelation==='within')return 6;
      if(id==='gpcc_monthly_v2025')return fullMonths?4:0;
      if(measurementId==='daily-rain'){
        if(['prism_conus_daily_ppt','gridmet_daily_precipitation','daymet_v4r1_daily_prcp'].includes(id)&&r.spatialRelation==='within')return 7;
        if(id.startsWith('chirps_v3_'))return 5;
        if(id==='chirps_v2_daily')return 4;
        if(rules[id].time_step==='daily')return 5;
      }
      if(id==='gpm_imerg_final_v07b')return highLatitude?0:3;
      if(['prism_conus_daily_ppt','daymet_v4r1_daily_prcp','gridmet_daily_precipitation'].includes(id)&&r.status==='possible'&&r.spatialRelation==='within')return 5;
      if(id==='ghcn_daily')return 3;
      if(id.startsWith('chirps_v3_')&&!highLatitude)return 2;
      return 1;
    }
    const outsideRoute=r=>!!(query&&rules[r.productId].time?.access_route_start&&query.end<rules[r.productId].time.access_route_start);
    const compareFit=(a,b)=>Number(contextual(a))-Number(contextual(b)) ||
      Number(outsideRoute(a))-Number(outsideRoute(b)) || Number(regionalConcern(a))-Number(regionalConcern(b)) ||
      Number(scaleConcern(a))-Number(scaleConcern(b)) || Number(partialPenalty(a))-Number(partialPenalty(b));
    const localEvidence=r=>state(r)===2&&['station','event','acquisition','track'].includes(rules[r.productId].support_type);
    const candidates=scoped.filter(r=>r.status!=='excluded' && state(r)>=0 && !(offshore && landFloodLayers.includes(r.productId)) &&
      (measurementId!=='design-rain'||['within','partial'].includes(r.spatialRelation)) &&
      (state(r)>0 || (r.networkInScope!==false && !(offshore&&(landNetworks.includes(r.productId)||terrestrial.includes(r.productId)||rules[r.productId].domain.mask)) &&
        !(query && rules[r.productId].time?.access_route_end && query.start>rules[r.productId].time.access_route_end) &&
        !(query && r.productId==='c3s_lake_water_level' && !access.projectLakes(query).length))))
      .sort((a,b)=>compareFit(a,b) || Number(!!b.eventStudyMatch)-Number(!!a.eventStudyMatch) ||
        Number(state(b)>=3)-Number(state(a)>=3) || regionalStorm(b)-regionalStorm(a) || Number(localEvidence(b))-Number(localEvidence(a)) ||
        Number(!!localOperator(b))-Number(!!localOperator(a)) ||
        Number(droughtMonitor(b))-Number(droughtMonitor(a)) || Number(droughtIndicator(b))-Number(droughtIndicator(a)) ||
        fit(b)-fit(a) || Number(!!documented(b))-Number(!!documented(a)) ||
        (measurementId==='design-depth'?Number(b.productId==='jrc_glofas_rp100_depth'&&b.spatialRelation==='within')-Number(a.productId==='jrc_glofas_rp100_depth'&&a.spatialRelation==='within'):0) ||
        rainfallPreference(b)-rainfallPreference(a) || Number(state(b)===2)-Number(state(a)===2) || Number(authority(b))-Number(authority(a)) ||
        Number(landNetworks.includes(b.productId)&&hazard==='flood')-Number(landNetworks.includes(a.productId)&&hazard==='flood') ||
        catalogueOrder(a.productId)-catalogueOrder(b.productId) || a.productId.localeCompare(b.productId));
    const picked=new Set();
    // Keep the regional classification alongside local evidence when several files are listed.
    const monitor=candidates.find(droughtMonitor);
    if (monitor && limit>1) picked.add(monitor);
    // Diversify among comparable fits before considering qualified or background records.
    const pools=[];
    for(const row of candidates){
      const current=pools.at(-1);
      if(current&&compareFit(current[0],row)===0)current.push(row);
      else pools.push([row]);
    }
    for (const pool of pools) {
      if (picked.size>=limit) break;
      for (const r of pool.filter(r=>r.eventStudyMatch || state(r)>=3)) {
        if(picked.size>=limit)break;
        picked.add(r);
      }
      for (const distinguish of [kind,r=>kind(r)+'/'+rules[r.productId].time_step,r=>r.productId]) {
        const represented=new Set([...picked].map(distinguish));
        for (const r of pool) {
          if(picked.size>=limit)break;
          const type=distinguish(r);
          if (!represented.has(type)) {picked.add(r);represented.add(type);}
        }
      }
    }
    return {ids:new Set(candidates.filter(r=>picked.has(r)).map(r=>r.productId)),eligibleCount:candidates.length,catalogCount};
  }
  function rank(scoped,options){return rankDetails(scoped,options).ids;}
  const api={publisher,key,stationPeriod,stationSummary,stationEvidence,fileEvidence,previewEvidence,ghcnHint,elements,rank,rankDetails,measurements,measurement,rainGuide,measurementFacts,isObservationLookup};
  root.SiteShortlist=api;
  if(typeof module!=='undefined' && module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
