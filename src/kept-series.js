/* Keep only the selected preview. Preserve timestamps and repeated rows, leaving gaps unfilled. */
(function(root){
  'use strict';
  const schema='climate-inventory-kept-series/1',day=86400000;
  const flagKeys={
    ghcn_daily:['attributes','measurementFlag','qualityFlag','sourceFlag','observationTime','missingSentinel'],
    usgs_streamflow:['approvalStatus','qualifier','lastModified','timeSeriesId'],
    noaa_coops_water_level:['quality','dataFlags','sigma']
  };
  const object=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
  const text=(s,max=128)=>typeof s==='string'&&s.length>0&&s.length<=max&&!/[\u0000-\u001f]/.test(s);
  const flagText=v=>v===null||v===''||text(v);
  function check(ok,detail){
    if(!ok)throw Error('Invalid kept observation series. Check '+detail+'.');
  }
  function timestamp(s,precise){
    check(text(s,24)&&(precise?/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.000)?Z$/:/^\d{4}-\d\d-\d\d$/).test(s),'the date or UTC timestamp');
    const ms=Date.parse(s);
    check(!s.startsWith('0000-')&&Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===s.slice(0,10),'the calendar date');
    return ms;
  }
  function flagsFor(flags,id,key,unit){
    if(flags===null)return null;
    check(object(flags,flagKeys[id]),'provider flags');
    for(const [name,value] of Object.entries(flags)){
      if(name==='qualifier'&&Array.isArray(value))check(value.length<=32&&value.every(flagText),'USGS qualifiers');
      else if(name==='timeSeriesId')check(text(value)&&key===value+'|'+unit,'the USGS time series');
      else check(flagText(value)||name==='sigma'&&Number.isFinite(value),'provider flag values');
    }
    if(id==='ghcn_daily'&&typeof flags.attributes==='string'){
      const parts=flags.attributes.split(',').map(value=>value.trim());
      check(['measurementFlag','qualityFlag','sourceFlag'].every((name,i)=>(flags[name]||'').trim()===(parts[i]||'')),'the decoded GHCN flags');
    }
    return {...flags,...(Array.isArray(flags.qualifier)?{qualifier:[...flags.qualifier]}:{})};
  }
  function multiDay(report,key){
    const element=key==='PRCP'?'MDPR':key==='SNOW'?'MDSF':null;
    check(element&&object(report,['element','value','days','attributes','daysAttributes'])&&report.element===element&&
      Number.isFinite(report.value)&&(report.days===null||Number.isSafeInteger(report.days)&&report.days>0)&&
      flagText(report.attributes??null)&&flagText(report.daysAttributes??null),'the multi-day precipitation or snowfall report');
    return {...report};
  }
  function decode(s){
    check(object(s,['schema','productId','stationId','key','label','unit','cadenceMs','window','timeConvention','flags','rows'])&&
      s.schema===schema&&typeof s.productId==='string'&&Object.hasOwn(flagKeys,s.productId),'the snapshot format and product');
    const {productId:id,stationId,key,label,unit,cadenceMs,window:w,flags,rows}=s;
    const coops=id==='noaa_coops_water_level',ghcn=id==='ghcn_daily';
    const cadence=coops?(key==='water_level'?360000:3600000):day;
    check(text(key)&&text(label,256)&&text(unit,32)&&cadenceMs===cadence&&text(stationId,32)&&
      (!Object.hasOwn(s,'timeConvention')||text(s.timeConvention,256)),'the station, variable, units and cadence');
    check(object(w,['start','end','startTime','endTime','datum','product']),'the preview window');
    if(coops){
      check(/^\d{7}$/.test(stationId)&&['water_level','hourly_height'].includes(key)&&unit==='m'&&
        text(w.datum,16)&&(!Object.hasOwn(w,'product')||w.product===key),'the NOAA station, product or datum');
    }else{
      check(Object.keys(w).every(k=>k==='start'||k==='end'),'the daily reporting dates');
      if(ghcn)check(/^[A-Z]{2}[A-Z0-9][A-Za-z0-9_-]{8}$/.test(stationId)&&
        ({TMIN:'°C',TMAX:'°C',PRCP:'mm',SNOW:'mm'})[key]===unit,'the GHCN station, element or unit');
      else check(/^USGS-\d{8,15}$/.test(stationId)&&key.endsWith('|'+unit)&&key.length>unit.length+1,'the USGS station, series or unit');
    }
    const first=timestamp(w.start,false),last=timestamp(w.end,false),maxDays=coops?28:31;
    check(first<=last&&last-first<maxDays*day,'the preview length');
    let from=first,to=last+day-1;
    if(Object.hasOwn(w,'startTime')||Object.hasOwn(w,'endTime')){
      from=timestamp(w.startTime,true);to=timestamp(w.endTime,true);
      check(from<=to&&w.startTime.startsWith(w.start)&&w.endTime.startsWith(w.end),'the precise UTC bounds');
    }
    // Reserve one extra row only for a repeated timestamp in a full preview.
    const limit=maxDays*day/cadence;
    check(Array.isArray(rows)&&rows.length>0&&rows.length<=limit+1&&
      Array.isArray(flags)&&flags.length>0&&flags.length<=rows.length,'the number of rows and flag records');
    const overflow=rows.length>limit?new Set():null;
    const table=Array.from(flags,f=>flagsFor(f,id,key,unit));
    const points=Array.from(rows,row=>{
      check(Array.isArray(row)&&(row.length===3||ghcn&&row.length===4),'the observation row');
      const [time,value,index]=row,ms=timestamp(time,coops);
      check(ms>=from&&ms<=to&&(value===null||Number.isFinite(value))&&Number.isInteger(index)&&index>=0&&index<table.length,'the observation time, value or flag reference');
      if(ghcn)check(value!==-9999&&(!table[index]?.missingSentinel||value===null),'the GHCN missing value');
      if(overflow){
        check(ms%cadence===0,'the timing of the full preview');
        overflow.add(ms);
      }
      return {time,value,...(table[index]?{flags:table[index]}:{}),...(row.length===4?{multiDay:multiDay(row[3],key)}:{})};
    });
    if(overflow)check(overflow.size===limit,'the repeated timestamp in the full preview');
    check(points.some(p=>p.value!==null||p.multiDay),'the retained values');
    return {series:{key,label,unit,cadenceMs,points},window:{...w}};
  }
  function pack(sample,series,productId){
    const w=sample?.window,prov=sample?.provenance||{},points=series?.points;
    if(typeof productId!=='string'||!Object.hasOwn(flagKeys,productId)||!w||!Array.isArray(points)||!points.length||points.length>28*240+1)return;
    if(prov.productId&&prov.productId!==productId||w.cadenceMs&&w.cadenceMs!==series.cadenceMs)return;
    const {key,label,unit,cadenceMs}=series,window={start:w.start,end:w.end};
    if(productId==='noaa_coops_water_level'){
      if(w.startTime||w.endTime)Object.assign(window,{startTime:w.startTime,endTime:w.endTime});
      if(w.product)window.product=w.product;
      window.datum=prov.datumCode||prov.datum;
      if(w.datum&&w.datum!==window.datum)return;
    }
    // Store [time, value, flags index, optional multi-day report]. Never serialize the source response.
    const flags=[],indices=new Map(),rows=[];
    try{
      for(const point of points){
        const f=flagsFor(point.flags??null,productId,key,unit),signature=JSON.stringify(f);
        if(!indices.has(signature)){indices.set(signature,flags.length);flags.push(f);}
        const row=[point.time,point.value,indices.get(signature)];
        if(point.multiDay)row.push(multiDay(point.multiDay,key));
        rows.push(row);
      }
      const snapshot={schema,productId,stationId:sample.station.id,key,label,unit,cadenceMs,window,flags,rows};
      if(prov.timeConvention)snapshot.timeConvention=prov.timeConvention;
      decode(snapshot);
      return snapshot;
    }catch(_){return undefined;} // A summary can still be kept when a preview cannot be represented safely.
  }
  function unpack(snapshot,item){
    check(item&&['Station observations','Saved observation example'].includes(item.kind)&&
      snapshot?.productId===item.productId&&Array.isArray(item.facts),'the kept result type and product');
    const result=decode(snapshot),{series,window}=result;
    if(item.scope)check(window.start>=item.scope.start&&window.end<=item.scope.end,'the kept project dates');
    const kept=root.SiteKeptResults||(typeof require==='function'&&require('./kept-results.js'));
    const sample={station:{id:snapshot.stationId},window,provenance:{datumCode:window.datum,timeConvention:snapshot.timeConvention}};
    const expected=new Map(kept.observation(sample,series,item.productId));
    const optional=['Datum','Sampling product','Time convention','Highest quantified value','Peak observation time','Peak flags','Tied maximum',
      'Lower-bound subtotal','Reported subtotal','Reported total','Provider flag counts'];
    const seen=new Set();let epoch;
    for(const fact of item.facts){
      check(Array.isArray(fact)&&fact.length===2,'the kept facts');
      const [name,value]=fact;
      if(name==='NOAA datum-table epoch'){
        const years=typeof value==='string'&&/^([12]\d{3})\s*[-–]\s*([12]\d{3})$/.exec(value);
        check(!epoch&&years&&years[1]<=years[2]&&['MSL','MHHW','MHW','MTL','MLW','MLLW'].includes(window.datum),'the NOAA datum-table epoch');
        epoch=value;
      }
      if(!expected.has(name)&&!optional.includes(name))continue;
      check(!seen.has(name)&&expected.has(name)&&value===expected.get(name),'the recorded '+name);
      seen.add(name);
    }
    check(seen.size===expected.size,'the recorded station and observation summary');
    return result;
  }
  const api={pack,unpack};root.SiteKeptSeries=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
