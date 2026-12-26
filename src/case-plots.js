/* Guided examples use only the archived series or an explicitly identified native extract.
   Keep them separate from the user's site and from the historical project JSON. */
(function(root){
  'use strict';
  const days=(from,to)=>{
    const labels=[];
    for(let t=Date.parse(from);t<=Date.parse(to);t+=86400000)labels.push(new Date(t).toISOString().slice(0,10));
    return labels;
  };
  const matrix=(cols,rows)=>[cols,...rows];
  function plotData(study){
    const {id,sample,project:{query,keptResults}}=study;
    const calendar=days(query.start,query.end);
    if(id==='salina'){
      return {title:'180-day SPEI · dimensionless',ticks:[-2,-1.5,-1,-0.5,0],bottom:-2.1,
        lines:['SPEI'],unit:'',focus:sample.samples.length-1,series:sample.samples,precision:3,
        note:'0.25° cell at 38.875° N, 97.625° W · Local dates · Lower values mean drier conditions.',
        source:['Xuebang Liu · SPEI-GD v2 · CC BY 4.0','https://doi.org/'+sample.doi],
        csv:matrix(['local_date','spei_180_day','units','cell_latitude_deg_north','cell_longitude_deg_east','source_doi'],
          sample.samples.map(row=>[...row,'1',...sample.cell,sample.doi]))};
    }
    if(id==='nairobi'){
      return {title:'Daily rainfall · mm/day',ticks:[0,1,2,3,4,5],bars:true,lines:['SAT','RNL'],unit:' mm/day',focus:2,precision:3,series:sample.samples,
        note:'0.05° cell at 1.275° S, 36.825° E · Dots near zero mark small positive amounts.',
        source:['UCSB Climate Hazards Center · CHIRPS v3 Final',sample.documentation],
        csv:matrix(['date','SAT_mm_per_day','RNL_mm_per_day','latitude','longitude','source_SAT','source_RNL'],
          sample.samples.map(row=>[...row,...sample.cell,sample.sat.url,sample.rnl.url]))};
    }
    if(id==='ahr'){
      const groups=calendar.map(day=>sample.samples.filter(([t])=>t.startsWith(day)));
      const held=Object.fromEntries(keptResults[0].facts)['Scene acquisition (UTC)'];
      return {title:'Sentinel-1 scenes per day · UTC',ticks:[0,1,2,3,4,5],bars:true,
        lines:['Scenes'],unit:'',focus:calendar.indexOf(held.slice(0,10)),precision:0,
        series:calendar.map((day,i)=>[day,groups[i].length]),
        note:'One satellite pass can supply several scenes. These counts describe imaging times. Check the pixels for flooding.',
        source:['Copernicus Emergency Management Service · GFM','https://extwiki.eodc.eu/GFM/PUM/Products'],
        csv:matrix(['date_utc','acquisitions','acquisition_times_utc','scene_ids','selected_layers_per_scene','source'],
          calendar.map((day,i)=>[day,groups[i].length,groups[i].map(a=>a[0]).join(' | '),groups[i].map(a=>a[1]).join(' | '),sample.assetKeys.length,sample.source]))};
    }
    if(id==='houston'){
      const {rows,flags,stationId}=keptResults[0].observations;
      const entries=new Map(rows.map(([t,y,f])=>[t,[y,flags[f]]]));
      const series=calendar.map(day=>[day,entries.get(day)?.[0]??null]);
      const labels=calendar.map(day=>entries.get(day)?.[1]?.qualifier?.join(' · ')||'');
      return {title:'Daily mean discharge · ft³/s',ticks:[0,10000,20000,30000],lines:['Flow'],unit:' ft³/s',precision:0,
        focus:series.findIndex(r=>r[1]===Math.max(...rows.map(v=>v[1]))),series,labels,
        note:'Buffalo Bayou · 25 August is missing. USGS flags the 28 August daily mean as estimated and revised.',
        source:['USGS · 08074000','https://waterdata.usgs.gov/monitoring-location/08074000/'],
        csv:matrix(['provider_date','daily_mean_ft3_s','status','qualifiers','station_id','source'],
          series.map(([t,y],i)=>[t,y,entries.get(t)?.[1]?.approvalStatus||'Missing',labels[i],stationId,keptResults[0].sources.find(url=>url.includes('/daily/items'))||keptResults[0].sources[0]]))};
    }
    if(id==='battery'){
      const [a,b]=['MSL','MLLW'].map(d=>keptResults.find(k=>k.observations.window.datum===d).observations);
      const series=a.rows.map(([time,value],i)=>{
        if(time!==b.rows[i]?.[0])throw Error('The Battery case requires paired observation times.');
        return [time,value,b.rows[i][1]];
      });
      const flags=(s,i)=>s.flags[s.rows[i][2]];
      const labels=series.map((_,i)=>[a,b].some(s=>flags(s,i).dataFlags.startsWith('1,'))?'Inferred':'');
      return {title:'Water level · m above each datum',ticks:[-1,0,1,2,3,4,5],lines:['MSL','MLLW'],unit:' m',precision:3,
        focus:series.findIndex(r=>r[1]===Math.max(...series.map(v=>v[1]))),series,labels,
        note:'Marks along the bottom flag inferred values. Both series use the 1983–2001 epoch. On 30 October, NOAA’s high/low product lists 4.280 m above MLLW at 01:12 UTC. The six-minute series peaks at 4.284 m at 01:24 UTC.',
        source:['NOAA Sandy report · The Battery peak','https://tidesandcurrents.noaa.gov/publications/Hurricane_Sandy_2012_Water_Level_and_Meteorological_Data_Report.pdf#page=11'],
        highLow:'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=high_low&application=climate_inventory_review&begin_date=20121029+00%3A00&end_date=20121030+23%3A54&datum=MLLW&station=8518750&time_zone=gmt&units=metric&format=json',
        csv:matrix(['timestamp_utc','MSL_m','MLLW_m','MLLW_minus_MSL_m','MSL_quality','MSL_flags','MLLW_quality','MLLW_flags','station_id'],
          series.map(([t,u,v],i)=>[t,u,v,Number((v-u).toFixed(3)),flags(a,i).quality,flags(a,i).dataFlags,flags(b,i).quality,flags(b,i).dataFlags,a.stationId]))};
    }
  }

  function render(study,{node,button,link,save}){
    const d=plotData(study);
    if(!d)return null;
    const {series,ticks,lines,bars,precision}=d, last=series.length-1;
    const bottom=d.bottom??ticks[0], top=ticks.at(-1);
    const x=i=>bars?(i+0.5)/series.length:i/last;
    const y=v=>(top-v)/(top-bottom);
    const num=(v,n=0)=>v.toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n}).replace('-','−');
    const stamp=(i,full=false)=>{
      const t=series[i][0],day=Number(t.slice(8,10)),month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(t.slice(5,7))-1];
      if(t.length>10)return (full?day+' '+month+' '+t.slice(11,16)+' UTC':t.slice(11,16)==='00:00'?day+' '+month:t.slice(11,16));
      return day+' '+month;
    };
    const fig=node('figure',{class:'sc-plot sc-plot-'+study.id});
    const readout=node('div',{class:'sc-plot-readout'});
    const plot=node('div',{class:'sc-plot-canvas'});
    const svgEl=(tag,attrs)=>{
      const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
      for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
      return el;
    };
    const svg=svgEl('svg',{viewBox:'0 0 1000 200',preserveAspectRatio:'none','aria-hidden':true});
    for(const value of ticks){
      plot.append(node('span',{class:'sc-plot-y',style:'top:'+y(value)*100+'%'},num(value,Number.isInteger(value)?0:1)));
      svg.append(svgEl('path',{d:'M0 '+200*y(value)+'h1000',stroke:value===0?'#79948b':'#dbe5e0','vector-effect':'non-scaling-stroke'}));
    }
    const tickIndices=study.id==='battery'?[0,120,240,360,last]:study.id==='salina'?[0,7,14,21,last]:series.map((_,i)=>i);
    for(const [j,i] of tickIndices.entries()){
      plot.append(node('span',{class:'sc-plot-x'+(j%2?' sc-minor-tick':''),style:'left:'+x(i)*100+'%'},stamp(i)));
    }
    const cursor=node('span',{class:'sc-plot-cursor','aria-hidden':true});
    const dots=[];
    for(const [k] of lines.entries()){
      const color='var(--case-'+k+')';
      let path='',pen='M';
      for(const [i,row] of series.entries()){
        const v=row[k+1],cx=x(i)*1000;
        if(!Number.isFinite(v)){
          plot.append(node('span',{class:'sc-plot-gap',style:'left:'+x(i)*100+'%','aria-hidden':true},'×'));
          pen='M';continue;
        }
        if(bars){
          const w=600/series.length/lines.length;
          if(v>0&&y(0)-y(v)<0.015)plot.append(node('span',{class:'sc-plot-point',style:'left:'+(cx+w*(k-(lines.length-1)/2))/10+'%;top:'+y(v)*100+'%;background:'+color}));
          svg.append(svgEl('rect',{x:cx+w*(k-lines.length/2)+2,y:y(v)*200,width:w-4,height:200*(y(0)-y(v)),rx:3,fill:color}));
        }else{
          path+=pen+cx.toFixed(3)+' '+(y(v)*200).toFixed(3);
          pen='L';
          if(series.length<=31)plot.append(node('span',{class:'sc-plot-point',style:'left:'+cx/10+'%;top:'+y(v)*100+'%;background:'+color}));
        }
      }
      if(path)svg.append(svgEl('path',{d:path,fill:'none',stroke:color,'stroke-width':2.7,'stroke-dasharray':k?'7 4':'none','stroke-linejoin':'round','vector-effect':'non-scaling-stroke'}));
      dots.push(node('span',{class:'sc-plot-dot',style:'background:'+color}));
    }
    if(study.id==='battery')d.labels.forEach((s,i)=>{
      if(s)plot.append(node('span',{class:'sc-plot-flag',style:'left:'+x(i)*100+'%','aria-hidden':true}));
    });
    // The native slider supports touch, mouse and arrow keys. Its readout includes the original date and unit.
    const range=node('input',{type:'range',min:0,max:last,step:1,value:d.focus,'aria-label':'Inspect '+study.title+' plot by date'+(study.id==='battery'?' and time':'')});
    function inspect(){
      const i=Number(range.value),row=series[i];
      cursor.style.left=x(i)*100+'%';
      readout.replaceChildren(node('strong',{},stamp(i,true)));
      lines.forEach((label,k)=>{
        const v=row[k+1],dot=dots[k];
        dot.hidden=!Number.isFinite(v);
        if(!dot.hidden){
          dot.style.top=y(v)*100+'%';
          dot.style.left=(x(i)+(bars?0.6/series.length/lines.length*(k-(lines.length-1)/2):0))*100+'%';
        }
        readout.append(node('span',{class:'sc-plot-key sc-plot-key-'+k},label+' '+(dot.hidden?'missing':num(v,precision)+d.unit)));
      });
      if(d.labels?.[i])readout.append(node('small',{},d.labels[i]));
      range.setAttribute('aria-valuetext',[...readout.children].map(el=>el.textContent).join(', '));
    }
    range.addEventListener('input',inspect);
    if(bars)range.style.cssText='left:'+50/series.length+'%;width:'+(100-100/series.length)+'%';
    plot.append(svg,cursor,...dots,range);
    inspect();
    fig.append(node('figcaption',{},d.title,node('span',{},'Drag or use arrow keys')),readout,plot,node('div',{class:'sc-plot-note'},d.note),
      node('div',{class:'sc-plot-footer'},link(d.source[1],d.source[0]+' ↗'),d.highLow?link(d.highLow,'NOAA high/low data ↗'):null,button('Download plot CSV',()=>save(d.csv,study.id+'-plot.csv'))));
    return fig;
  }
  const api={render,plotData};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.SiteCasePlots=api;
})(globalThis);
