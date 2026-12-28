/* Display-only calculations. Provider values, flags and exports stay unchanged. */
(function(root){
  'use strict';
  const DAY=86400000;
  const cf6Source=flag=>flag==='1'||flag==='D';
  function usgsStatus(flags) {
    const labels = flags?.approvalStatus ? [String(flags.approvalStatus)] : [];
    const qualifiers = (Array.isArray(flags?.qualifier) ? flags.qualifier : [flags?.qualifier])
      .flatMap(value => typeof value === 'string' ? value.toUpperCase().split(/[\s,;|]+/) : []);
    if (qualifiers.includes('ESTIMATED') || qualifiers.includes('E')) labels.push('Estimated');
    if (qualifiers.includes('REVISED')) labels.push('Revised');
    return labels;
  }
  // The first preliminary six-minute flag counts outliers, even when it is 1.
  // https://api.tidesandcurrents.noaa.gov/api/prod/responseHelp.html
  function waterFlags(key,flags){
    const raw=flags?.dataFlags,hourly=key==='hourly_height',preliminary=!hourly&&flags?.quality==='p';
    if(typeof raw!=='string'||!hourly&&(key!=='water_level'||!['v','p'].includes(flags.quality)))return null;
    const [first,...limits]=raw.split(',').map(v=>v.trim());
    if(limits.length!==(hourly?1:3)||limits.some(v=>!/^[01]$/.test(v))||!(preliminary?/^\d+$/:/^[01]$/).test(first))return null;
    return {first,limits,preliminary,inferred:!preliminary&&first==='1'};
  }
  function waterStatus(key,flags){
    const status=key==='hourly_height'?'Verified hourly height':({v:'Verified',p:'Preliminary'})[flags?.quality];
    const decoded=waterFlags(key,flags);
    return [status,decoded?.inferred?'Inferred':null,decoded?.limits.includes('1')?'Limit exceeded':null].filter(Boolean);
  }
  function ambiguousRain(key,point){return key==='PRCP'&&point.value===0&&point.flags?.measurementFlag==='H';}
  function timestamp(value,daily,requireTime=false){
    // Daily values use the provider's civil date even if an offset accompanies it.
    const match=typeof value==='string'&&/^((?!0000)\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3}0*)?)?)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.exec(value);
    if(!match||requireTime&&!match[2])return NaN;
    const date=Date.parse(match[1]);
    if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==match[1])return NaN;
    return daily||!match[2]?date:Date.parse(match[1]+'T'+match[2]+(match[3]||'Z'));
  }
  function model(series,window,productId){
    const daily=series.cadenceMs===DAY;
    const start=timestamp(window.startTime??window.start,daily),end=window.endTime!=null?timestamp(window.endTime,daily):timestamp(window.end,daily)+(daily?0:DAY-1);
    const cadence=Number.isSafeInteger(series.cadenceMs)&&series.cadenceMs>0?series.cadenceMs:null;
    const first=cadence?Math.ceil(start/cadence)*cadence:start,last=cadence?Math.floor(end/cadence)*cadence:end;
    const accumulation=['PRCP','SNOW'].includes(series.key);
    const rows=(series.points||[]).map(point=>{
      const status=productId==='usgs_streamflow'?usgsStatus(point.flags):[];
      const inferred=productId==='noaa_coops_water_level'&&waterFlags(series.key,point.flags)?.inferred===true;
      return {...point,ms:timestamp(point.time,daily,productId==='noaa_coops_water_level'),inferred,ambiguousRain:productId==='ghcn_daily'&&ambiguousRain(series.key,point),estimated:status.includes('Estimated'),revised:status.includes('Revised'),preliminarySource:productId==='ghcn_daily'&&cf6Source(point.flags?.sourceFlag),failed:productId==='ghcn_daily'&&!!String(point.flags?.qualityFlag||'').trim(),trace:productId==='ghcn_daily'&&point.flags?.measurementFlag==='T',presumedZero:productId==='ghcn_daily'&&accumulation&&point.flags?.measurementFlag==='P',provisional:point.flags?.approvalStatus==='Provisional'||point.flags?.quality==='p'};
    }).sort((a,b)=>a.ms-b.ms);
    const numeric=rows.filter(p=>Number.isFinite(p.value)&&p.ms>=start&&p.ms<=end);
    const counts=new Map();for(const row of rows)counts.set(row.ms,(counts.get(row.ms)||0)+1);
    const irregular=rows.some(p=>!Number.isFinite(p.ms)||p.ms<start||p.ms>end||(cadence&&p.ms%cadence!==0)||(counts.get(p.ms)>1));
    const expected=cadence&&Number.isFinite(start)&&Number.isFinite(end)&&end>=start&&!irregular?Math.max(0,(last-first)/cadence+1):null;
    const present=new Map(rows.map(p=>[p.ms,p]));
    const missing=[];
    // Provider previews are bounded. Refuse an unbounded synthetic slot expansion.
    if(expected!==null&&expected<=100000)for(let ms=first;ms<=last;ms+=cadence){const p=present.get(ms);if(!p||!Number.isFinite(p.value))missing.push({ms,kind:p?.multiDay?'multi-day total; daily value unavailable':p?'missing value':'absent timestamp'});}
    const assessed=expected!==null&&expected<=100000;
    const direction=/^(WDF|WDIR|AWDR$)/.test(series.key);
    const kind=accumulation&&assessed?'bars':!direction&&assessed?'line':'points';
    const segments=[];let segment=[];
    if(kind==='line')for(const row of rows){
      if(!Number.isFinite(row.value)||row.failed){if(segment.length)segments.push(segment);segment=[];continue;}
      if(segment.length&&row.ms-segment[segment.length-1].ms!==cadence){segments.push(segment);segment=[];}
      segment.push(row);
    }
    if(segment.length)segments.push(segment);
    const presumedZeroCount=rows.filter(p=>p.presumedZero).length;
    const ambiguousRainCount=rows.filter(p=>p.ambiguousRain).length;
    const accepted=numeric.filter(p=>!p.failed&&!p.trace&&!p.presumedZero&&!p.ambiguousRain);
    const traceCount=rows.filter(p=>p.trace&&!p.failed).length,failedCount=rows.filter(p=>p.failed).length;
    const subtotal=kind==='bars'&&(accepted.length||numeric.some(p=>p.trace&&!p.failed))?accepted.reduce((n,p)=>n+p.value,0):null;
    const sum=Number.isFinite(subtotal)?subtotal:null;
    const peak=accepted.length?accepted.reduce((a,b)=>a.value>=b.value?a:b):null;
    const peakRows=peak?accepted.filter(p=>p.value===peak.value):[];
    const flagged=numeric.filter(p=>p.failed&&!p.presumedZero&&!p.ambiguousRain),flaggedPeak=flagged.length?flagged.reduce((a,b)=>a.value>=b.value?a:b):null;
    const multiDay=rows.filter(p=>p.multiDay),multiDayMissing=multiDay.filter(p=>!Number.isFinite(p.value)).length;
    // A lower-bound display is conditional on accepted nonnegative measurements, not a QC certification.
    const lowerBound=sum!==null&&accepted.every(p=>p.value>=0)&&(traceCount>0||missing.length>0||failedCount>0||presumedZeroCount>0||ambiguousRainCount>0);
    return {kind,rows,numeric,segments,cadence,inferredCount:numeric.filter(p=>p.inferred).length,estimatedCount:numeric.filter(p=>p.estimated).length,revisedCount:numeric.filter(p=>p.revised).length,preliminarySourceCount:numeric.filter(p=>p.preliminarySource).length,expected:assessed?expected:null,missing:assessed?missing:null,absent:assessed?missing.filter(p=>p.kind==='absent timestamp').length:null,returnedMissing:rows.filter(p=>!Number.isFinite(p.value)).length,traceCount,failedCount,presumedZeroCount,ambiguousRainCount,quantifiedCount:accepted.length,sum,peak,peakRows,flaggedPeak,multiDay,multiDayMissing,lowerBound,complete:assessed&&expected>0&&missing.length===0&&failedCount===0&&presumedZeroCount===0&&ambiguousRainCount===0&&subtotal===sum,start,end,daily,irregular};
  }
  function missingDailyDates(model){
    if(!model.daily||!model.missing?.length)return '';
    const dates=model.missing.slice(0,5).map(({ms})=>new Date(ms).toISOString().slice(0,10));
    return dates.join(', ')+(model.missing.length>5?' and '+(model.missing.length-5)+' more':'');
  }
  function multiDayAmount(total,formatted){
    return typeof total.attributes==='string'&&total.attributes.split(',')[0].trim()==='T'?'Trace (NOAA flag T)':formatted;
  }
  const api={model,usgsStatus,waterFlags,waterStatus,cf6Source,ambiguousRain,missingDailyDates,multiDayAmount};root.SiteObservationChart=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
