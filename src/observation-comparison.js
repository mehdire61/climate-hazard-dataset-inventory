/* Compare only returned observations. No resampling or reference conversion. */
(function(root){
  'use strict';

  function index(model){
    const rows=new Map();
    for(const row of model.rows){
      // Chart rows are copies. Keep the original provider points and all their flags intact.
      row.usable=Number.isFinite(row.value)&&Number.isFinite(row.ms)&&row.ms>=model.start&&row.ms<=model.end&&
        !row.failed&&!row.trace&&!row.presumedZero&&!row.ambiguousRain;
      if(!(row.ms>=model.start&&row.ms<=model.end))continue;
      const first=rows.get(row.ms);
      if(first){
        first.duplicate=row.duplicate=true;
        first.usable=row.usable=false;
      }else rows.set(row.ms,row);
    }
    // Use only slots assessed by the chart model. Never extrapolate a cadence,
    // extend the preview, or replace a returned null (which can have flags).
    for(const {ms} of model.missing||[])if(!rows.has(ms))rows.set(ms,null);
    return rows;
  }
  function expected(model,ms){
    if(ms<model.start||ms>model.end)return false;
    return model.expected===null?null:ms%model.cadence===0;
  }
  function singleTimeline(model,side){
    const rows=index(model);
    const slot=(ms,row)=>({ms,[side]:row,[side+'Expected']:expected(model,ms)});
    // Irregular series can contain several actual rows at the same timestamp.
    if(model.expected===null)return model.rows.filter(r=>rows.has(r.ms)).map(r=>slot(r.ms,r));
    return [...rows.keys()].sort((a,b)=>a-b).map(ms=>slot(ms,rows.get(ms)));
  }

  function waterReference(a,b,warnings){
    const station=a['Station ID'],same=station===b['Station ID'];
    const tidal=datum=>['MSL','MHHW','MHW','MTL','MLW','MLLW'].includes(datum);
    const known=datum=>tidal(datum)||['NAVD','IGLD','STND','LWD','CRD'].includes(datum);
    if(!station||!b['Station ID']||!known(a.Datum)||!known(b.Datum))return 'Both water levels need a station ID and a recognized vertical datum.';
    const epoch=f=>f['NOAA datum-table epoch']?.replace(/\s*[-–]\s*/g,'–');
    const first=epoch(a),second=epoch(b);
    if(first&&second&&first!==second)return 'The NOAA datum-table epochs differ ('+first+' and '+second+'). Verify the vertical references before comparing heights.';
    if(!same){
      if(a.Datum!==b.Datum||!['NAVD','IGLD'].includes(a.Datum))
        return 'These stations lack a confirmed common vertical reference. Local datums can differ even when their names match.';
      warnings.push('Check that both stations use the same realization of '+a.Datum+' before interpreting the height difference.');
    }else if(a.Datum!==b.Datum){
      warnings.push('At station '+station+', B ('+b.Datum+') minus A ('+a.Datum+') includes the offset between vertical datums. It does not measure a rise in water level.');
    }
    if(tidal(a.Datum)||tidal(b.Datum)){
      if(tidal(a.Datum)&&!first||tidal(b.Datum)&&!second)warnings.push('A tidal datum epoch is missing. Check the station datum table before reusing any offset.');
      else warnings.push('NOAA datum-table epoch '+(first||second)+'. Verify the station and epoch before reusing any offset.');
    }
    return '';
  }

  function compare(a,b){
    const chart=root.SiteObservationChart||(typeof require==='function'&&require('./observation-chart.js'));
    const model=v=>chart.model(v.series,v.window,v.item.productId);
    const left=model(a),right=model(b),rowsA=index(left),rowsB=index(right);
    const factsA=Object.fromEntries(a.item.facts),factsB=Object.fromEntries(b.item.facts);
    const id=a.item.productId,sameProduct=id===b.item.productId;
    const daily=left.daily&&right.daily,mixed=left.daily!==right.daily;
    const clockA=factsA['Time convention'],clockB=factsB['Time convention'];
    const timeline=[],warnings=[];
    let reason='';
    if(mixed)reason='Daily reporting dates and UTC observation times cannot be paired.';
    else if(!sameProduct||!['ghcn_daily','usgs_streamflow','noaa_coops_water_level'].includes(id))
      reason='The observations describe different or unsupported measurements.';
    else if(clockA&&clockB&&clockA!==clockB)reason='The recorded time conventions differ. Check the original observation times.';
    else if(!left.cadence||left.cadence!==right.cadence)reason='The sampling intervals differ or are unknown. No resampling was applied.';
    // The USGS adapter accepts only daily mean discharge. Its series IDs identify individual records.
    else if(id!=='usgs_streamflow'&&(!a.series.key||a.series.key!==b.series.key))
      reason='Choose the same variable and sampling product for both observations.';
    else if(typeof a.series.unit!=='string'||/^(?:unknown|n\/a)?$/i.test(a.series.unit.trim())||a.series.unit!==b.series.unit)reason='The units differ or are unknown. No unit conversion was applied.';
    else if(id==='usgs_streamflow'&&[a,b].some(v=>typeof v.series.key!=='string'||!v.series.key.endsWith('|'+v.series.unit)))reason='The recorded discharge series and units do not agree.';
    else if(id==='noaa_coops_water_level'&&[a,b].some(({series,window})=>series.cadenceMs!==({water_level:360000,hourly_height:3600000})[series.key]||window.product&&window.product!==series.key))
      reason='The water-level product and sampling intervals do not agree.';
    else if(id!=='noaa_coops_water_level'&&!daily)reason='These records require daily reporting intervals.';
    else if(id==='noaa_coops_water_level'&&(a.window.datum&&a.window.datum!==factsA.Datum||b.window.datum&&b.window.datum!==factsB.Datum))
      reason='The recorded datum differs from the requested datum. Check the vertical references before comparing heights.';
    else if(id==='noaa_coops_water_level')reason=waterReference(factsA,factsB,warnings);

    if(daily)warnings.push('Dates follow each provider’s reporting day. The same date can cover different observation hours.');
    if([left,right].some(m=>m.rows.some(r=>r.duplicate)))
      warnings.push('Repeated timestamps were excluded from the differences. Both original series retain all rows.');
    if([left,right].some(m=>m.irregular))
      warnings.push('The timing is irregular. Points are shown separately and expected counts may be unavailable.');
    if([left,right].some(m=>m.rows.some(r=>r.usable&&(r.provisional||r.preliminarySource||r.estimated||r.revised||/[1-9]/.test(r.flags?.dataFlags||'')))))
      warnings.push('Some numeric values carry provider flags. Review them before interpreting the records.');

    // A daily label at midnight is not an observation at that UTC instant.
    const times=mixed?[]:[...new Set([...rowsA.keys(),...rowsB.keys()])].sort((x,y)=>x-y);
    let paired=0,min=Infinity,max=-Infinity,sum=0,correction=0,overflow=false;
    // Compensate the signed inputs before subtraction can round away small contributions.
    function add(value){
      const next=sum+value;
      correction+=Math.abs(sum)>=Math.abs(value)?(sum-next)+value:(value-next)+sum;
      sum=next;
    }
    for(const ms of times){
      const x=rowsA.get(ms)||null,y=rowsB.get(ms)||null;
      const value=!reason&&x?.usable&&y?.usable?y.value-x.value:null;
      const delta=Number.isFinite(value)?value:null;
      if(delta!==null){
        paired++;min=Math.min(min,delta);max=Math.max(max,delta);
        add(-x.value);add(y.value);
      }else if(value!==null)overflow=true;
      timeline.push({ms,a:x,b:y,aExpected:expected(left,ms),bExpected:expected(right,ms),delta});
    }
    if(sameProduct&&factsA['Station ID']&&factsB['Station ID']){
      if(factsA['Station ID']===factsB['Station ID']){
        const same='These records come from the same station.';
        warnings.push(paired?same+' The paired values may share observations. Avoid counting them as independent evidence.':same);
      }else warnings.push(id==='usgs_streamflow'?'Different gauges may drain different catchments. Check drainage area, regulation and travel time.':
        'These observations come from different stations. Check location and local conditions.');
    }
    if(overflow)warnings.push('Differences outside the numeric range were excluded.');
    if(!reason&&!paired)reason=overflow?'The aligned differences exceed the numeric range.':'No quantified values align on the same '+(daily?'reporting dates.':'UTC timestamps.');
    let mean=paired?(sum+correction)/paired:0;
    if(!Number.isFinite(mean)){
      const scale=Math.max(Math.abs(min),Math.abs(max));
      mean=scale?timeline.reduce((s,t)=>s+(t.delta??0)/scale,0)/paired*scale:0;
    }
    const stats=paired?{min,max,mean}:null;
    return {left,right,timeline,paired,overlay:paired>0,difference:paired>0,warnings,reason,stats,daily};
  }

  const api={compare,singleTimeline};root.SiteObservationComparison=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
