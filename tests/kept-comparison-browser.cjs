// Exercise the same controls for bundled, manually kept and imported results. No provider calls.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const kept=require('../src/kept-results.js');
const codec=require('../src/kept-series.js');
const battery=require('../data/cases/battery.json');

function csvRows(bytes){
  const parser='import csv, io, json, sys; print(json.dumps(list(csv.DictReader(io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8-sig", newline="")))))';
  return JSON.parse(execFileSync('python',['-c',parser],{input:bytes}));
}

// Synthetic series exercise gaps, flags and reversed flow independently of the bundled data.
function daily(template,values,offset=0){
  const item=structuredClone(template);
  const flow=item.productId==='usgs_streamflow';
  const dates=values.map((_,i)=>'2020-07-'+String(i+1+offset).padStart(2,'0'));
  const window={start:dates[0],end:dates.at(-1)},station=flow?{id:'USGS-00000001',name:'Synthetic discharge'}:{id:'USW00000001',name:'Synthetic rain series'};
  const sample={station,window},series={key:flow?'test|ft^3/s':'PRCP',label:flow?'Discharge':'Daily precipitation',unit:flow?'ft^3/s':'mm',cadenceMs:86400000,
    points:values.flatMap((p,i)=>p===undefined?[]:[{time:dates[i],...(typeof p==='number'?{value:p}:p)}])};
  Object.assign(item.scope,window);
  item.note=station.name;item.sources=[];
  item.facts=kept.observation(sample,series,item.productId);
  item.observations=codec.pack(sample,series,item.productId);
  item.observationsSha256=createHash('sha256').update(JSON.stringify(item.observations)).digest('hex');
  return item;
}
function summaries(doc){
  const copy=structuredClone(doc);
  for(const item of copy.keptResults){delete item.observations;delete item.observationsSha256;}
  return copy;
}

module.exports=async function compareKept(browser,base,download){
  const ctx=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'});
  try{
    const page=await ctx.newPage(),errors=[],external=[];
    page.on('pageerror',err=>errors.push(err.message));
    await ctx.route(/^https?:/,route=>{
      const url=new URL(route.request().url());
      if(url.origin===new URL(base).origin)return route.continue();
      external.push(url.href);return route.abort();
    });
    const loc=selector=>page.locator(selector),panel=loc('#sc-comparison'),toggle=loc('#sc-compare-kept');
    const btn=name=>page.getByRole('button',{name,exact:true});
    const setCount=n=>page.getByRole('heading',{name:'Kept results ('+n+')',exact:true}).waitFor();
    const keep=async n=>{await loc('#sc-keep-result').click();await setCount(n);};
    const csv=async()=>csvRows(await download(page,btn('Download comparison CSV')));
    const yTicks=()=>panel.locator('.kc-chart svg').evaluateAll(plots=>plots.map(plot=>
      Array.from(plot.querySelectorAll('text[text-anchor=end]'),el=>Number(el.textContent.replace(/,/g,''))).filter(Number.isFinite)));
    const count=(side,label)=>panel.locator('.kc-chart path[data-side="'+side+'"][data-status="'+label+'"]').getAttribute('data-count');
    const open=async doc=>{
      await page.goto('about:blank');
      await page.goto(new URL('#site-check',base).href);
      await loc('#sc-project-file').setInputFiles({name:'project.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
      await setCount(doc.keptResults.length);
      await toggle.click();
    };
    await page.goto(new URL('#site-check?case=battery',base).href);
    await btn('Open case project').click();
    await setCount(2);
    assert.equal(await toggle.innerText(),'Compare kept results');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await panel.locator('path[data-curve=b]').waitFor({state:'attached'});
    assert.equal(await panel.locator('path[data-curve]').count(),2);
    assert.match(await panel.locator('.kc-report').innerText(),/480 paired UTC timestamps.*0\.783 m/s);
    assert.match(await panel.locator('table').innerText(),/Inferred heights\s+6\s+6/);
    assert.match(await panel.locator('output').innerText(),/2012-10-30 01:24 UTC.*3\.501 m.*4\.284 m/s);
    await panel.locator('summary').click();
    assert.equal(await btn('Side by side').evaluate(el=>{
      el.click();
      return document.querySelectorAll('#sc-comparison .kc-chart svg[role=img] path[data-curve]').length;
    }),2,'Both charts must already be painted before the next frame');
    assert.equal(await panel.locator('.kc-chart svg').count(),2);
    assert.ok(await panel.locator('.kc-flags').isVisible());
    const slider=panel.getByRole('slider');
    await slider.press('Home');
    assert.match(await slider.getAttribute('aria-valuetext'),/2012-10-29 00:00 UTC/);
    await slider.press('ArrowRight');
    await btn('Difference').click();
    await panel.locator('path[data-curve=delta]').waitFor({state:'attached'});
    assert.match(await slider.getAttribute('aria-valuetext'),/00:06 UTC.*0\.783 m/);
    const positive=await csv();
    assert.equal(positive.length,480);
    for(const [i,row] of positive.entries()){
      assert.equal(row['Time (UTC)'],battery.keptResults[0].observations.rows[i][0]);
      assert.equal(row['A Datum'],'MSL');assert.equal(row['B Datum'],'MLLW');
      assert.equal(row['A Station ID'],'8518750');
      assert.equal(row['A Datum epoch'],'1983–2001');assert.equal(row['B Datum epoch'],'1983–2001');
      assert.equal(row['B minus A (m)'],'0.783');
      assert.equal(Number(row['A Value']),battery.keptResults[0].observations.rows[i][1]);
      assert.equal(Number(row['B Value']),battery.keptResults[1].observations.rows[i][1]);
    }
    await loc('#sc-swap-results').click();
    assert.ok(await panel.locator('.kc-flags').isVisible());
    assert.match(await panel.locator('.kc-report').innerText(),/-0\.783 m/);
    assert.ok((await csv()).every(row=>row['B minus A (m)']==='-0.783'));
    await loc('#sc-result-a').selectOption('0');
    assert.equal(await loc('#sc-result-b').inputValue(),'1','Choosing the other result swaps the pair');
    assert.match(await slider.getAttribute('aria-valuetext'),/00:06 UTC.*0\.783 m/);
    const saved=JSON.parse(await download(page,loc('#sc-save-kept')));
    assert.deepEqual(saved.keptResults,battery.keptResults,'Swap affects the view, never the project');
    await toggle.click();
    assert.ok(await panel.isHidden());
    await open(summaries(battery));
    assert.match(await panel.innerText(),/same response checksum/);
    await open(require('../data/cases/nairobi.json'));
    assert.equal(await panel.locator('svg').count(),0);
    assert.match(await panel.innerText(),/Saved details/);
    assert.match(await panel.innerText(),/CHIRPS/);

    await page.reload();
    await btn('USGS streamflow').click();await keep(1);
    assert.ok(await toggle.isHidden());
    assert.match(await loc('#sc-kept-results').innerText(),/Keep one more/);
    await keep(2);await loc('#sc-compare-now').click();
    assert.match(await panel.locator('.kc-report').innerText(),/3 paired reporting dates.*0 ft³\/s/s);
    assert.match(await panel.locator('table').innerText(),/5,010 ft³\/s/);
    assert.equal((await yTicks())[0][0],0);
    assert.ok((await csv()).every(row=>row['A Units']==='ft³/s'&&row['B Units']==='ft³/s'&&row['B minus A (ft³/s)']==='0'));
    await btn('GHCN-Daily').click();
    const variable=name=>loc('.sc-series-tab').filter({hasText:name}).click();
    await variable('Daily maximum temperature');await keep(3);
    await variable('Daily precipitation');await keep(4);
    await toggle.click();
    assert.ok(await btn('Difference').isDisabled());
    assert.ok(await btn('Overlay').isDisabled());
    assert.equal(await panel.getByRole('slider').count(),2);
    assert.match(await panel.innerText(),/same variable/);
    assert.equal(await loc('#sc-result-a').inputValue(),'2');
    assert.equal(await loc('#sc-result-b').inputValue(),'3');
    await loc('#sc-result-a').selectOption('0');
    assert.match(await panel.innerText(),/different or unsupported measurements/);
    await loc('#sc-result-b').selectOption('1');
    assert.equal(await btn('Difference').isEnabled(),true);
    assert.equal(await panel.getByRole('slider').count(),1);
    const manual=JSON.parse(await download(page,loc('#sc-save-kept')));
    assert.deepEqual(manual.keptResults.slice(-2).map(r=>r.observations.key),['TMAX','PRCP']);
    await open(summaries(manual));
    assert.match(await panel.innerText(),/Only a summary/);
    assert.equal(await panel.locator('svg').count(),0);
    const weather=manual.keptResults.at(-1),a=daily(weather,[1,2,0,3,4,5,6]);
    const b=daily(weather,[0,{value:99,flags:{qualityFlag:'X'}},undefined,{value:0,flags:{measurementFlag:'T'}},
      {value:null,multiDay:{element:'MDPR',value:9,days:2,attributes:',X,W'}},{value:6},{value:4}]);
    const fixture={...manual,keptResults:[a,b,daily(weather,[7,8,9],14)]};
    delete fixture.sharedInputs;delete fixture.sharedInputEvidence;
    await open(fixture);
    assert.match(await panel.innerText(),/No quantified values align/);
    assert.equal(await count('a','No reading'),'1');
    assert.ok(await btn('Difference').isDisabled());
    await loc('#sc-result-a').selectOption('0');await loc('#sc-result-b').selectOption('1');
    assert.equal(await btn('Difference').isEnabled(),true);
    assert.match(await panel.innerText(),/3 paired reporting dates/);
    assert.equal(await panel.locator('.kc-key').count(),1);
    for(const mode of ['Overlay','Side by side','Difference','Overlay']){
      await btn(mode).click();
      for(const key of ['No reading','Trace','QC flag','Multi-day total'])assert.equal(await count('b',key),'1');
      assert.match(await panel.locator('.kc-legend').innerText(),/Missing time.*Trace.*Multi-day total.*Failed QC/s);
    }
    const rows=await csv();
    assert.deepEqual(rows.map(row=>row['B minus A (mm)']),['-1','','','','','1','-2']);
    assert.deepEqual(rows.slice(1,5).map(row=>row['B Exclusion']),['QC flag','No reading','Trace','Multi-day total']);
    assert.equal(JSON.parse(rows[4]['B Multi-day report']).days,2);
    await btn('Difference').click();
    await panel.locator('path[data-curve=delta]').waitFor({state:'attached'});
    assert.equal((await panel.locator('path[data-curve=delta]').getAttribute('d')).split('M').length-1,2);
    await slider.press('End');await slider.press('ArrowLeft');await slider.press('ArrowLeft');
    await panel.locator('summary').click();
    assert.match(await panel.locator('.kc-flags').innerText(),/9 mm over 2 days.*QC flag.*X/s);
    await btn('Remove kept result 3').click();
    assert.ok(await panel.isHidden());
    await setCount(2);await toggle.click();
    await btn('Remove kept result 2').click();
    await setCount(1);
    assert.ok(await toggle.isHidden()&&await panel.isHidden()&&await loc('#sc-compare-now').isHidden());
    const stream=manual.keptResults[0],primary=daily(stream,[2,undefined,70,5,4]),secondary=daily(stream,[1,undefined,{value:null},3,8]);
    primary.facts.push(['Gauge drainage area (USGS)','714 mi²'],['Contributing area (USGS)','0 mi²']);
    secondary.facts.push(['Gauge drainage area (USGS)','550 mi²'],['Contributing area (USGS)','Unavailable']);
    await open({...fixture,keptResults:[primary,secondary]});
    const flowTable=await panel.locator('table').innerText();
    assert.match(flowTable,/Highest reported daily mean.*70.*8/s);
    assert.match(flowTable,/Date of highest reported daily mean.*2020-07-03.*2020-07-05/s);
    assert.match(flowTable,/Missing daily means on.*2020-07-02.*2020-07-02, 2020-07-03/s);
    assert.doesNotMatch(flowTable,/\bPeak( time)?\b/);
    assert.match(await panel.locator('table').innerText(),/Drainage area.*714 mi².*550 mi².*Contributing drainage area.*0 mi².*Unavailable/s);
    assert.match(await slider.getAttribute('aria-valuetext'),/2020-07-04.*5 ft³\/s.*3 ft³\/s/);
    assert.match(await panel.locator('table').innerText(),/714 mi² \(1,850 km²\).*550 mi² \(1,420 km²\).*0 mi² \(0 km²\).*Unavailable/s);
    const gaps=await csv();
    assert.equal(gaps.length,5);
    assert.equal(gaps[1]['B minus A (ft³/s)'],'');
    assert.equal(gaps[1]['A Exclusion'],'No reading');assert.equal(gaps[1]['B Exclusion'],'No reading');
    assert.equal(gaps[2]['B Exclusion'],'Missing');
    await btn('Side by side').click();
    assert.equal(await count('a','No reading'),'1');assert.equal(await count('b','Missing'),'1');
    assert.ok((await yTicks()).every(t=>t[0]===0));
    await btn('Difference').click();
    assert.ok((await yTicks())[0][0]<0,'A negative difference is not clipped');
    await open({...fixture,keptResults:[primary,daily(stream,[1,2,-4,8,9])]});
    assert.ok((await yTicks())[0][0]<=-4,'A genuine negative discharge is not clipped');
    assert.equal((await csv())[2]['B Value'],'-4');
    const tied=daily(stream,[{value:42,flags:{approvalStatus:'Provisional',qualifier:['e']}},{value:42,flags:{approvalStatus:'Approved',qualifier:['REVISED']}}]);
    await open({...fixture,keptResults:[primary,tied]});
    const tiedText=await panel.locator('table').innerText();
    assert.match(tiedText,/2020-07-01 \(first of 2\)/);
    assert.match(tiedText,/USGS flags on the displayed date.*Provisional · Estimated/s);
    const originalFlow=summaries({...fixture,keptResults:[stream,structuredClone(stream)]});
    originalFlow.keptResults[1].note='Second saved flow summary';
    await open(originalFlow);
    const summariesText=await panel.locator('table').innerText();
    assert.match(summariesText,/Highest reported daily mean/);
    assert.doesNotMatch(summariesText,/Peak observation time|Peak flags|Highest quantified value/);
    await open({...fixture,keptResults:[daily(weather,[0,1,2]),daily(weather,[2,3,4],1)]});
    const staggered=await csv();
    assert.equal(staggered[0]['B Exclusion'],'Outside preview');assert.equal(staggered[3]['A Exclusion'],'Outside preview');
    assert.equal(await panel.locator('.kc-legend').count(),0);
    assert.equal(await panel.locator('.kc-chart rect').count(),6,'A numeric zero has its own bar');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('Kept comparison passed for Battery, USGS, GHCN, summaries, shared inputs, flags, gaps, CSV and selection changes.');
  }finally{await ctx.close();}
};
