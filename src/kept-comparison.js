/* Inspect a pair of kept results without changing the active site, provider preview or saved evidence. */
(function(root){
  'use strict';
  const number=value=>Number(value.toPrecision(12));
  function amount(value,unit,mean=false){
    if(!Number.isFinite(value))return '—';
    // CO-OPS water levels are reported to 0.001 m. Round only the displayed value.
    if(unit==='m')return number(value).toFixed(3).replace(/^-0\.000$/,'0.000')+' m';
    return number(value).toLocaleString('en-US',{maximumSignificantDigits:mean?5:12})+' '+unit;
  }
  const stamp=(ms,daily)=>new Date(ms).toISOString().slice(0,daily?10:16).replace('T',' ')+(daily?'':' UTC');
  const colors={a:'#106452',b:'#ad4719',delta:'#564497'};
  const names={a:'A',b:'B',delta:'B − A'};
  function timeTicks(start,end,step,width){
    // Always label the first and last slots. Anchor intermediate ticks to the preview.
    const first=Math.ceil(start/step)*step,last=Math.floor(end/step)*step;
    if(first>=last)return [first===last?first:start];
    const min=(end-start)*88/width;
    const spacing=[6,12,30,60,120,180,240,360,720,1440,2880,4320,5760,7200,10080,20160]
      .map(m=>m*60000).find(n=>n>=min&&n%step===0);
    const ticks=[first];
    if(spacing)for(let t=first+spacing;t<=last-min*1.35;t+=spacing)ticks.push(t);
    return [...ticks,last];
  }
  function svg(tag,attrs,text){
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));
    if(text!==undefined)el.textContent=text;
    return el;
  }
  function reason(row){
    if(!row)return 'No reading';
    if(row.duplicate)return 'Duplicate time';
    if(row.failed)return 'QC flag';
    if(row.trace)return 'Trace';
    if(row.presumedZero)return 'Presumed zero';
    if(row.ambiguousRain)return 'Amount unclear';
    if(!row.usable)return row.multiDay?'Multi-day total':'Missing';
    return '';
  }
  const exclusion=(t,k)=>!t[k]&&t[k+'Expected']===false?'Outside preview':reason(t[k]);
  // Annotation rows sit below the value axis. A symbol never represents a measured zero.
  const symbols={
    'No reading':['Missing time','#546372','m-3 -3h6v6h-6z'],
    'Missing':['Missing value','#546372','m-3 0h6'],
    'Trace':['Trace','#80540a','m0 -4l4 7h-8z'],
    'Multi-day total':['Multi-day total','#6c409d','m0 -4l4 4l-4 4l-4 -4z'],
    'QC flag':['Failed QC','#a03237','m-3 -3l6 6m-6 0l6 -6'],
    'Presumed zero':['Presumed zero','#885609','m-3 0h6m-3 -3v6'],
    'Amount unclear':['Uncertain amount','#885609','m0 -4v5m0 2v1'],
    'Duplicate time':['Duplicate time','#993a43','m-2 -3v6m4 -6v6'],
    'Flagged':['Flagged reading','#265890','m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0']
  };
  function symbol(key,d){
    return svg('path',{'data-status':key,d,stroke:symbols[key][1],'stroke-width':1.8,'stroke-linecap':'round',fill:'none'});
  }
  function annotations(timeline,k){
    const byType=new Map();
    function mark(key,ms){
      if(!byType.has(key))byType.set(key,[]);
      byType.get(key).push(ms);
    }
    for(const t of timeline){
      const row=t[k];
      if(!row){
        if(t[k+'Expected']===true)mark('No reading',t.ms);
        continue;
      }
      const why=reason(row);
      if(why)mark(why,t.ms);
      if(row.multiDay&&why!=='Multi-day total')mark('Multi-day total',t.ms);
      if(!why&&!row.multiDay&&(row.provisional||row.preliminarySource||row.estimated||row.revised||/[1-9]/.test(row.flags?.dataFlags||'')))
        mark('Flagged',t.ms);
    }
    return byType;
  }
  const stationName=f=>f.Station||f['Selected station'];
  function savedValue(key,v,id){
    if(key==='Terms'){
      if(v==='PROVIDER_LICENSE_TEXT_CONFLICT')return 'Provider license statements conflict. Check the source terms.';
      if(v==='NOAA_NODD_OPEN_DATA')return 'NOAA Open Data Dissemination (NODD) · open data';
    }
    if(key==='Access options'){
      let options;
      try{options=JSON.parse(v);}catch{return v;}
      if(!options||typeof options!=='object'||Array.isArray(options))return v;
      const definitions=SiteProviderRequests.describeOptions(id);
      return Object.entries(options).map(([key,value])=>{
        const field=definitions.find(f=>f.key===key),choice=field?.choices.find(c=>c.value===value);
        return choice?.label||(field?.label||key.replace(/([A-Z])/g,' $1'))+' · '+(typeof value==='object'?JSON.stringify(value):value);
      }).join(' · ')||'No options recorded';
    }
    return SiteKeptResults.displayArea(key,v);
  }
  function create({node,button,reveal,flagText,multiDayFlagText,chartTickScale,formatChartTick,unit,caseStudies,save}){
    const panel=node('section',{id:'sc-comparison',hidden:'',tabindex:'-1','aria-label':'Kept result comparison'});
    const toggle=button('Compare kept results',()=>panel.hidden?show():hide(),'btn primary small',
      {id:'sc-compare-kept','aria-controls':panel.id,'aria-expanded':'false'});
    let items=[],pair=[],view='overlay',cursor=null;
    let mouseX,mouseY;
    function rememberPointer(e){
      if(e.pointerType==='mouse'){mouseX=e.clientX;mouseY=e.clientY;}
    }
    // Bubble after a plot has checked the previous position. WebKit may always report zero movementX/Y.
    root.addEventListener('pointermove',rememberPointer,{passive:true});
    root.addEventListener('pointerdown',rememberPointer,{passive:true});
    const observer=root.ResizeObserver&&new ResizeObserver(entries=>{
      for(const {target,contentRect} of entries){
        if(target.isConnected&&contentRect.width>0&&target.lastWidth!==contentRect.width){
          target.lastWidth=contentRect.width;
          // Changing an SVG viewBox can resize its height. Draw outside the observer callback.
          requestAnimationFrame(()=>{if(target.isConnected&&target.lastWidth===contentRect.width)target.draw(contentRect.width);});
        }
      }
    });
    function hide(){
      observer?.disconnect();
      panel.replaceChildren();panel.hidden=true;
      toggle.setAttribute('aria-expanded','false');toggle.textContent='Compare kept results';
    }
    function show(){
      if(items.length<2)return;
      if(panel.hidden){
        panel.hidden=false;
        toggle.setAttribute('aria-expanded','true');toggle.textContent='Close comparison';
        render();
      }
      reveal(panel);
    }
    function update(results){
      // Keep the selection on save. A replacement or removal cannot leave an old chart behind.
      if(results.length!==items.length||results.some((item,i)=>item!==items[i])){
        hide();
        items=results.slice();pair=items.slice(-2);
        view='overlay';cursor=null;
      }
      toggle.hidden=items.length<2;
    }
    const title=item=>{
      const f=Object.fromEntries(item.facts);
      const variable=f.Datum||f['Variable / statistic']||f['Sampling product']||
        (f['Access options']&&savedValue('Access options',f['Access options'],item.productId));
      return [items.indexOf(item)+1+'. '+(stationName(f)||item.productName),variable,f['Station ID'],
        item.scope.start+(item.scope.start===item.scope.end?'':' – '+item.scope.end),f.Datum&&f['Sampling interval'],item.note].filter(Boolean).join(' · ');
    };
    function selected(item){
      const facts=Object.fromEntries(item.facts);
      const record={item,facts};
      // Old projects can reuse an exact archived response, never a station/date guess.
      const study=caseStudies.find(c=>c.project.keptResults.some(r=>matches(r)));
      function matches(r){
        if(r.productId!==item.productId||!r.observations||!facts['Raw response SHA-256'])return false;
        const saved=Object.fromEntries(r.facts);
        return ['Station ID','Datum','Raw response SHA-256','Series ID','Retrieved period'].every(k=>saved[k]===facts[k]);
      }
      const snapshot=item.observations||study?.project.keptResults.find(matches)?.observations;
      if(snapshot){
        try{
          Object.assign(record,SiteKeptSeries.unpack(snapshot,item));
          record.archived=!item.observations;
          if(study?.datumReference&&!facts['NOAA datum-table epoch']){
            facts['NOAA datum-table epoch']=study.datumReference.epoch;
            record.item={...item,facts:[...item.facts,['NOAA datum-table epoch',study.datumReference.epoch]]};
          }
        }catch(error){
          if(item.observations)throw error;
          // Historical summary differs from the archive. Leave it as recorded.
        }
      }
      return record;
    }
    function selector(k,i){
      const select=node('select',{id:'sc-result-'+k,class:'sc-select','aria-label':'Result '+names[k]},items.map((item,n)=>
        node('option',{value:n},title(item))));
      select.value=String(items.indexOf(pair[i]));
      select.addEventListener('change',()=>{
        const next=items[Number(select.value)];
        if(next===pair[1-i])pair.reverse();
        else{pair[i]=next;cursor=null;view='overlay';}
        render(select.id);
      });
      return node('label',{class:'kc-picker'},node('span',{'data-series':k},'Result '+names[k]),select);
    }
    function drawTable(records,models){
      const table=node('table',{class:'kc-table'},node('caption',{},models?'Preview statistics':'Saved details'),
        node('thead',{},node('tr',{},...['Measure','Result A','Result B'].map(text=>node('th',{scope:'col'},text)))));
      const body=node('tbody');table.append(body);
      function add(label,values){
        if(values.some(v=>v!==undefined&&v!==null&&v!==''))body.append(node('tr',{},node('th',{scope:'row'},label),
          values.map(v=>node('td',{},v===undefined||v===null||v===''?'—':v))));
      }
      const fact=(key,label=key)=>add(label,records.map(r=>SiteKeptResults.displayArea(key,r.facts[key])));
      add('Dataset',records.map(r=>r.item.productName));
      add('Station',records.map(r=>[stationName(r.facts),r.facts['Station ID']].filter(Boolean).join(' · ')));
      fact('Variable / statistic','Variable');
      fact('Datum');add('Datum epoch',records.map(r=>SiteKeptResults.displayEpoch(r.facts['NOAA datum-table epoch'])));
      add('Project dates',records.map(({item:{scope:s}})=>s.start+(s.end===s.start?'':' to '+s.end)));
      if(models){
        add('Preview',models.map(m=>stamp(m.start,m.daily)+' to '+stamp(m.end,m.daily)));
        fact('Sampling interval','Interval');
        fact('Gauge drainage area (USGS)','Drainage area');
        fact('Contributing area (USGS)','Contributing drainage area');
        fact('Project polygon area (unbuffered)');
        fact('Gauge drainage area / unbuffered polygon area');
        fact('USGS station time zone');
        const dailyFlow=records.map((r,i)=>r.item.productId==='usgs_streamflow'&&models[i].daily);
        const both=dailyFlow.every(Boolean),any=dailyFlow.some(Boolean);
        add(both?'Highest reported daily mean':any?'Highest reported value':'Peak',models.map((m,i)=>m.peak?
          amount(m.peak.value,unit(records[i].series.unit))+(dailyFlow[i]&&!both?' daily mean':''):'—'));
        add(both?'Date of highest reported daily mean':any?'Date or time of maximum':'Peak time',models.map(m=>m.peak?
          stamp(m.peak.ms,m.daily)+(m.peakRows.length>1?' (first of '+m.peakRows.length+')':''):'—'));
        if(any)add('USGS flags on the displayed date',models.map((m,i)=>dailyFlow[i]&&m.peak?
          SiteObservationChart.usgsStatus(m.peak.flags).join(' · ')||'Status unavailable':null));
        if(records.some(r=>r.item.productId==='noaa_coops_water_level')){
          const water=(m,i)=>records[i].item.productId==='noaa_coops_water_level'&&m.peak;
          add('NOAA status at displayed maximum',models.map((m,i)=>water(m,i)?
            SiteObservationChart.waterStatus(records[i].series.key,m.peak.flags).join(' · ')||'Status unavailable':null));
          if(models.some(m=>m.inferredCount))add('Inferred heights',models.map((m,i)=>water(m,i)?m.inferredCount:null));
        }
        add('Quantified / expected',models.map(m=>m.quantifiedCount+' / '+(m.expected??'unknown')));
        add('Missing slots',models.map(m=>m.missing?.length??'Unknown'));
        if(any)add('Missing daily means on',models.map((m,i)=>dailyFlow[i]?SiteObservationChart.missingDailyDates(m):null));
        for(const key of ['Reported total','Reported subtotal','Lower-bound subtotal']){
          add(key,records.map(r=>r.facts[key]&&amount(Number(r.facts[key]),unit(r.series.unit))));
        }
        for(const [key,label] of [['failedCount','Failed QC'],['traceCount','Traces'],['multiDay','Multi-day reports'],['presumedZeroCount','Presumed zero'],['ambiguousRainCount','Uncertain amounts'],['estimatedCount','Estimated'],['revisedCount','Revised']]){
          const counts=models.map(m=>key==='multiDay'?m.multiDay.length:m[key]);
          if(counts.some(Boolean))add(label,counts);
        }
        fact('Provider flag counts','Provider flags');
      }else{
        add('Saved as',records.map(r=>r.item.kind));
        add('Location',records.map(({item:{scope:s}})=>s.mode==='point'?s.lat+', '+s.lon+' · '+s.radiusKm+' km':s.areaName));
        const fields=new Map();
        records.forEach((r,i)=>{
          for(const [key,v] of SiteKeptResults.displayObservationFacts(r.item)){
            if(['Station','Selected station','Station ID','Variable / statistic','Datum','NOAA datum-table epoch'].includes(key))continue;
            if(!fields.has(key))fields.set(key,[[],[]]);
            fields.get(key)[i].push(savedValue(key,v,r.item.productId));
          }
        });
        for(const [key,values] of fields)add(key,values.map(v=>v.join(' ')));
      }
      add('Notes',records.map(r=>r.item.note));
      return table;
    }
    function render(focus){
      observer?.disconnect();
      const expanded=new Set(Array.from(panel.querySelectorAll('.kc-flag-detail[open]'),el=>el.dataset.side));
      const records=pair.map(selected);
      const swap=button('Swap',()=>{
        pair.reverse();render('sc-swap-results');
      },'btn small',{id:'sc-swap-results','aria-label':'Swap results A and B'});
      panel.replaceChildren(node('div',{class:'kc-selectors'},selector('a',0),swap,selector('b',1)));
      if(!records.every(r=>r.series)){
        const missing=records.some(r=>!r.series&&['Station observations','Saved observation example'].includes(r.item.kind));
        panel.append(node('p',{class:'kc-notice'},missing?
          'Only a summary is available for at least one result. Retrieve that preview again and keep it to compare readings.':
          'Compare the saved details below. For plots, select two station previews with saved readings.'));
        for(const text of SiteKeptResults.sharedInputs(pair))panel.append(node('p',{class:'kc-guidance'},text));
        panel.append(drawTable(records));
      }else{
        const c=SiteObservationComparison.compare(...records);
        if(!c.overlay)view='side';
        const toolbar=node('div',{class:'kc-toolbar'});
        const modes=node('div',{class:'kc-modes',role:'group','aria-label':'Comparison view'});
        for(const [key,label] of [['overlay','Overlay'],['side','Side by side'],['delta','Difference']]){
          const id='sc-compare-'+key;
          modes.append(button(label,()=>{if(view!==key){view=key;render(id);}},'btn small',{
            id,'aria-pressed':String(view===key),disabled:key!=='side'&&!c.difference?'':undefined}));
        }
        toolbar.append(modes);
        if(c.difference)toolbar.append(button('Download comparison CSV',()=>exportCSV(records,c),'btn small'));
        panel.append(toolbar);
        if(c.reason)panel.append(node('p',{class:'kc-notice'},c.reason+' Each plot uses its own scale and cursor.'));
        else{
          const {min,max,mean}=c.stats,u=unit(records[0].series.unit);
          const spread=number(min)===number(max)?amount(mean,u):amount(min,u)+' to '+amount(max,u)+' · mean '+amount(mean,u,true);
          panel.append(node('div',{class:'kc-report',role:'status'},
            node('span',{},node('strong',{},c.paired.toLocaleString('en-US')),c.daily?' paired reporting date':' paired UTC timestamp',c.paired===1?'':'s'),node('span',{},'B − A  ',node('strong',{},spread))));
        }
        if(records.some(r=>r.archived))panel.append(node('p',{class:'kc-guidance'},'For an older summary, the readings come from the bundled case with the same response checksum and matching metadata.'));
        if(c.difference)panel.append(plot(records,c,view));
        else panel.append(node('div',{class:'kc-independent'},plot(records,c,'a'),plot(records,c,'b')));
        const notes=c.warnings.slice();
        if(c.difference)notes.push('Only exact matches contribute to B − A. Gaps and unquantified or failed readings are excluded.');
        if(notes.length)panel.append(node('ul',{class:'kc-notes'},notes.map(t=>node('li',{},t))));
        panel.append(drawTable(records,[c.left,c.right]));
        for(const el of panel.querySelectorAll('.kc-flag-detail'))el.open=expanded.has(el.dataset.side);
        // Paint this view immediately. The observer handles later changes in width.
        for(const graph of panel.querySelectorAll('.kc-chart svg')){
          graph.lastWidth=graph.getBoundingClientRect().width;
          if(graph.lastWidth>0)graph.draw(graph.lastWidth);
          observer?.observe(graph);
        }
      }
      if(focus)document.getElementById(focus)?.focus({preventScroll:true});
    }
    function exportCSV(records,c){
      const headers=['Time ('+(c.daily?'provider date':'UTC')+')'];
      for(const letter of ['A','B'])for(const field of ['Station ID','Series ID','Variable','Datum','Datum epoch','Units','Value','Exclusion','Flags','Multi-day report'])headers.push(letter+' '+field);
      headers.push('B minus A ('+unit(records[0].series.unit)+')');
      const rows=c.timeline.map(t=>{
        const out=[new Date(t.ms).toISOString().slice(0,c.daily?10:19)+(c.daily?'':'Z')];
        records.forEach(({facts,series},i)=>{
          const k=i?'b':'a',row=t[k];
          out.push(facts['Station ID'],series.key,series.label,facts.Datum,SiteKeptResults.displayEpoch(facts['NOAA datum-table epoch']),unit(series.unit),
            row?.duplicate?null:row?.value,exclusion(t,k),row?.flags?JSON.stringify(row.flags):'',row?.multiDay?JSON.stringify(row.multiDay):'');
        });
        out.push(t.delta===null?null:number(t.delta));
        return out;
      });
      save([headers,...rows]);
    }
    function plot(records,c,mode){
      const single=mode==='a'||mode==='b',delta=mode==='delta',models={a:c.left,b:c.right};
      const sides=single?[mode]:['a','b'],first=models[sides[0]],daily=first.daily,step=first.cadence;
      const lineKeys=delta?['delta']:sides;
      const timeline=single?SiteObservationComparison.singleTimeline(first,mode):c.timeline;
      const info=k=>records[k==='b'?1:0],units=k=>unit(info(k).series.unit);
      const value=(t,k)=>k==='delta'?(Number.isFinite(t.delta)?number(t.delta):null):t[k]?.usable?t[k].value:null;
      const label=k=>names[k]+' · '+(k==='delta'?'Difference':info(k).facts.Datum||info(k).series.label);
      const container=node('div',{class:'kc-inspector'});
      if(!timeline.length)return node('p',{class:'kc-notice'},'No observation times to plot.');
      const graphs=node('div',{class:'kc-graphs'+(mode==='side'?' kc-split':'')});
      const cells=mode==='side'?[['a'],['b']]:[lineKeys];
      const points=sides.some(k=>models[k].kind==='points');
      const bars=first.kind==='bars'&&!delta&&!points;
      const domain=lineKeys.flatMap(k=>timeline.map(t=>value(t,k)).filter(Number.isFinite));
      const nonnegative=!delta&&(bars||info(sides[0]).item.productId==='usgs_streamflow'||
        ['SNWD','AWND','WDF2','WDF5','WSF2','WSF5'].includes(info(sides[0]).series.key));
      const scale=chartTickScale(delta?[0,...domain]:domain.length?domain:[0],nonnegative);
      const statuses=Object.fromEntries(sides.map(k=>[k,annotations(timeline,k)]));
      const legendKeys=Object.keys(symbols).filter(key=>sides.some(k=>statuses[k].has(key)));
      const legend=legendKeys.length?node('div',{class:'kc-legend'},legendKeys.map(key=>{
        const icon=svg('svg',{width:16,height:16,viewBox:'0 0 16 16','aria-hidden':'true'});
        icon.append(symbol(key,'M8 8'+symbols[key][2]));
        return node('span',{},icon,symbols[key][0]);
      })):null;
      const padding=daily||timeline.length===1?step/2:0;
      const start=Math.min(...sides.map(k=>models[k].start))-padding;
      const end=Math.max(...sides.map(k=>models[k].end))+padding;
      let idx=single?-1:timeline.findIndex(t=>t.ms===cursor);
      if(idx<0){
        // Use the highest available A reading among actual pairs, even during a B outage.
        for(const [i,t] of timeline.entries()){
          if(single?!t[mode]?.usable:t.delta===null)continue;
          if(idx<0||t[sides[0]].value>timeline[idx][sides[0]].value)idx=i;
        }
        if(idx<0)idx=0;
      }
      const marks=[];
      const readout=node('output',{class:'kc-readout','aria-live':'off'});
      const flags=node('div',{class:'kc-flags'});
      const slider=node('input',{type:'range',min:0,max:timeline.length-1,step:1,value:idx,
        'aria-label':single?'Inspect result '+names[mode]:'Inspect both results at the same time'});
      function inspect(i){
        idx=i;slider.value=i;
        const t=timeline[i],text=stamp(t.ms,daily);
        if(!single)cursor=t.ms;
        const reading=k=>exclusion(t,k)||amount(value(t,k),units(k));
        readout.replaceChildren(node('strong',{},text),...sides.map(k=>node('span',{'data-series':k},names[k]+'  '+reading(k))));
        if(!single)readout.append(node('span',{'data-series':'delta'},'B − A  '+amount(t.delta,units('a'))));
        slider.setAttribute('aria-valuetext',[...readout.children].map(e=>e.textContent).join(', '));
        flags.replaceChildren(...sides.map(k=>{
          const row=t[k],report=row?.multiDay;
          const details=report?SiteObservationChart.multiDayAmount(report,amount(report.value,units(k)))+' over '+(report.days?report.days+' days':'an unknown period')+' · '+multiDayFlagText(row):
            row?flagText(row.flags,info(k).series.key):exclusion(t,k);
          return node('div',{},names[k]+' · '+details);
        }));
        for(const move of marks)move(t);
      }
      slider.addEventListener('input',()=>inspect(Number(slider.value)));
      for(const keys of cells){
        const title=keys.map(k=>node('span',{'data-series':k},label(k)+' ('+units(k)+')'));
        const graph=svg('svg',{role:'img','aria-label':keys.map(k=>label(k)+' in '+units(k)).join(' and ')+(daily?' by reporting date':' over time, UTC')});
        const caption=node('div',{class:'kc-key'},title);
        graphs.append(node('div',{class:'kc-chart'},caption,graph));
        let move,locate;
        marks.push(t=>move?.(t));
        graph.draw=width=>{
          const lanes=legendKeys.length?(delta?sides:keys):[];
          const extra=lanes.length?lanes.length*18+5:0,height=(width<480?205:239)+extra;
          graph.setAttribute('viewBox','0 0 '+width+' '+height);
          graph.replaceChildren();
          const ticks=scale.ticks.map(v=>formatChartTick(v,scale.step));
          const L=Math.min(width*.32,Math.max(34,...ticks.map(t=>t.length*7.5+12))),R=width-12,T=12,B=height-41-extra;
          const x=time=>L+(time-start)/(end-start)*(R-L);
          const y=v=>B-(v-scale.min)/(scale.max-scale.min)*(B-T);
          const rule=(x1,y1,x2,y2,stroke)=>svg('line',{x1,y1,x2,y2,stroke});
          for(const [j,tick] of scale.ticks.entries()){
            const yy=y(tick);
            graph.append(rule(L,yy,R,yy,tick===0?'#839b93':'#dce5e1'),svg('text',{x:L-7,y:yy+4,'text-anchor':'end'},ticks[j]));
          }
          for(const ms of timeTicks(start,end,step,R-L)){
            const xx=x(ms),iso=new Date(ms).toISOString();
            const attrs={x:Math.max(42,Math.min(width-42,xx)),'text-anchor':'middle'};
            graph.append(rule(xx,T,xx,B+extra,'#e6ece9'),svg('text',{...attrs,y:B+extra+17},iso.slice(0,10)));
            if(!daily)graph.append(svg('text',{...attrs,y:B+extra+32},iso.slice(11,16)+' UTC'));
          }
          for(const [index,k] of lanes.entries()){
            const yy=B+18*(index+1);
            graph.append(svg('text',{x:L-7,y:yy+4,'text-anchor':'end'},names[k]),rule(L,yy,R,yy,'#e0e8e5'));
            for(const [key,times] of statuses[k]){
              const path=symbol(key,times.map(ms=>'M'+x(ms).toFixed(2)+' '+yy+symbols[key][2]).join(''));
              path.setAttribute('data-side',k);
              path.setAttribute('data-count',times.length);
              graph.append(path);
            }
          }
          const dots=[];
          for(const k of keys){
            const color=colors[k],line=[],circles=[],barWidth=Math.min(28,(R-L)*step/(end-start)*.76/keys.length);
            let previous=null;
            for(const [i,t] of timeline.entries()){
              const v=value(t,k),xx=x(t.ms);
              if(v===null){
                previous=null;continue;
              }
              const yy=y(v);
              if(bars){
                const bx=xx+(keys.length===2?(k==='a'?-barWidth/2:barWidth/2):0);
                const h=Math.max(2,Math.abs(yy-y(0)));
                graph.append(svg('rect',{x:bx-barWidth*.46,y:v<0?y(0):y(0)-h,width:barWidth*.92,height:h,fill:color}));
              }else{
                const continues=!points&&previous!==null&&t.ms-previous===step;
                line.push((continues?'L':'M')+xx.toFixed(3)+' '+yy.toFixed(3));
                if(points||timeline.length<50||!continues&&(timeline[i+1]?.ms!==t.ms+step||value(timeline[i+1],k)===null))
                  circles.push(svg('circle',{cx:xx,cy:yy,r:2.8,fill:color}));
                previous=t.ms;
              }
            }
            if(line.length)graph.append(svg('path',{'data-curve':k,d:line.join(''),stroke:color,'stroke-width':2.35,fill:'none',
              'stroke-linejoin':'round','stroke-dasharray':k==='b'&&keys.length===2?'8 3':'none'}),...circles);
            const dot=svg('circle',{r:4.5,fill:color,stroke:'#fff','stroke-width':1.75});dots.push([k,dot]);
          }
          const guide=rule(L,T,L,B,'#415750');guide.setAttribute('stroke-dasharray','3 3');
          graph.append(guide,...dots.map(d=>d[1]));
          move=t=>{
            const xx=x(t.ms);
            guide.setAttribute('x1',xx);guide.setAttribute('x2',xx);
            for(const [k,dot] of dots){
              const v=value(t,k);
              dot.setAttribute('visibility',v===null?'hidden':'visible');
              if(v!==null){dot.setAttribute('cx',xx);dot.setAttribute('cy',y(v));}
            }
          };
          move(timeline[idx]);
          locate=event=>{
            const bounds=graph.getBoundingClientRect();
            const time=start+(end-start)*((event.clientX-bounds.left)*width/bounds.width-L)/(R-L);
            let low=0,high=timeline.length-1;
            while(low<high){const mid=(low+high)>>1;if(timeline[mid].ms<time)low=mid+1;else high=mid;}
            const i=low&&time-timeline[low-1].ms<timeline[low].ms-time?low-1:low;
            if(i!==idx)inspect(i);
          };
        };
        graph.addEventListener('pointermove',event=>{
          // Scrolling a focused control into view can deliver a move from a stationary mouse.
          if(event.pointerType==='mouse'&&event.clientX===mouseX&&event.clientY===mouseY)return;
          locate?.(event);
        });
        graph.addEventListener('pointerdown',event=>locate?.(event));
      }
      inspect(idx);
      container.append(graphs);
      if(legend)container.append(legend);
      container.append(readout,slider,node('details',{class:'kc-flag-detail','data-side':single?mode:'both'},
        node('summary',{},'Flags at the cursor'),flags));
      return container;
    }
    return {toggle,panel,update,show};
  }
  root.SiteKeptComparison={create};
})(globalThis);
