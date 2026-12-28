// node tests/availability-browser.cjs <inventory URL or file URL> [chrome|msedge|firefox]
const assert=require('node:assert/strict');
const {chromium,firefox}=require('playwright-core');
const [url,engine='chrome']=process.argv.slice(2);
const local=new URL(url).protocol==='file:';
const expectedAreas=require('../data/geography.json').examples;
const stationElevation=require('../data/station-reference.json').elevationsM.USW00013743;
async function fullReport(page,label='Export screening evidence (JSON)'){
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:label,exact:true}).click()]);
  const parts=[];for await(const bytes of await file.createReadStream())parts.push(bytes);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
async function checkSiteGuidance(page){
  await page.goto(new URL('#site-check',url).href);
  const run=page.locator('#sc-run'),status=page.locator('#sc-check-guidance'),ready=page.locator('.sc-check-actions.sc-ready');
  const focus=()=>page.evaluate(()=>document.activeElement.id);
  const actionInView=()=>run.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  });
  assert.equal(await page.locator('.sc-query button[type=submit]').count(),1);
  assert.equal(await status.textContent(),'');
  await page.locator('#sc-lat').fill('45.2');await page.locator('#sc-lon').fill('-110.5');
  await page.locator('#sc-radius').fill('');assert.equal(await ready.count(),0);
  await page.locator('#sc-radius').fill('0');assert.equal(await focus(),'sc-radius');assert.equal(await ready.count(),1);
  assert(await actionInView(),'Check site should be in reach with the map collapsed');
  await page.locator('#sc-start').fill('2020-08-01');assert.equal(await ready.count(),0);
  await run.click();assert(await page.locator('.sc-query [role=alert]:focus').isVisible());
  await page.locator('#sc-period').focus();await page.locator('#sc-period').selectOption('7');
  assert.equal(await ready.count(),1);assert.equal(await focus(),'sc-period');
  await page.locator('#sc-period').selectOption('days');await page.locator('#sc-past-days').fill('0');
  assert.equal(await ready.count(),0);await page.locator('#sc-period').selectOption('dates');assert.equal(await ready.count(),1);
  await run.focus();await page.keyboard.press('Enter');
  assert(await page.locator('.sc-interests:focus').isVisible());assert.equal(await status.textContent(),'');

  // A long map workflow should keep the action in reach without taking focus from the inputs.
  await page.locator('#sc-mode').selectOption('area');assert.equal(await ready.count(),0);
  await page.locator('#sc-area-method').selectOption('rectangle');
  const accept=page.getByRole('button',{name:'Use rectangle',exact:true});await accept.click();
  assert(await accept.evaluate(el=>el===document.activeElement));assert.equal(await ready.count(),1);
  await page.locator('#sc-east').fill('-76.8');assert.equal(await ready.count(),0);assert.match(await status.textContent(),/Use rectangle/);await accept.click();
  await page.getByRole('button',{name:'Draw two corners',exact:true}).click();
  const map=page.locator('#sc-project-map');await map.click({position:{x:140,y:120}});assert.equal(await ready.count(),0);
  await map.click({position:{x:180,y:145}});assert.equal(await ready.count(),1);
  await page.locator('#sc-mode').focus();
  for(let i=0;i<70&&await focus()!=='sc-run';i++){
    const covered=await page.evaluate(()=>{const r=document.activeElement.getBoundingClientRect();return [.1,.5,.9].every(d=>document.elementFromPoint(r.x+r.width/2,r.y+r.height*d)?.closest('.sc-check-actions'));});
    assert(!covered,'The pending Check site action must leave the focused control visible');await page.keyboard.press('Tab');
  }
  assert.equal(await focus(),'sc-run');
  await page.locator('#sc-project-map').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  assert(await actionInView(),'Check site should be in reach beside the open map');
  await page.locator('#sc-area-method').selectOption('upload');
  await page.evaluate(()=>{
    const read=File.prototype.arrayBuffer;
    File.prototype.arrayBuffer=async function(){await new Promise(resolve=>{window.finishBoundaryRead=resolve;});return read.call(this);};
  });
  const shape={type:'Feature',properties:{name:'Survey area'},geometry:{type:'Polygon',coordinates:[[[-77,38],[-76,38],[-76,39],[-77,39],[-77,38]]]}};
  const upload=name=>page.locator('#sc-area-file').setInputFiles({name:name+'.geojson',mimeType:'application/geo+json',buffer:Buffer.from(JSON.stringify({...shape,properties:{name}}))});
  await upload('Survey area');
  assert(await run.isEnabled());assert.equal(await ready.count(),0);assert.match(await run.textContent(),/Check when ready/);
  await run.click();assert.match(await status.textContent(),/will run when/);assert(await run.isDisabled());
  await page.locator('#sc-buffer').fill('5');assert(await run.isEnabled());await page.evaluate(()=>window.finishBoundaryRead());
  await page.getByRole('status').filter({hasText:'Ready to check Survey area.'}).waitFor();
  assert.equal(await focus(),'sc-buffer');assert.equal(await page.locator('#sc-buffer').inputValue(),'5');
  await page.locator('[data-hazard-group="temperature"]').click();
  await page.evaluate(()=>{
    SiteProviders.discover=async()=>({stations:[],complete:true,requests:[]});
    const original=SiteScreening;window.screenedAreas=[];
    window.SiteScreening={...original,evaluateAll(products,rules,query,...rest){window.screenedAreas.push(query.areaName);return original.evaluateAll(products,rules,query,...rest);}};
    if(window.Worker){
      const post=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(message,...options){
        if(message?.query?.mode==='area')window.screenedAreas.push(message.query.areaName);
        return post.call(this,message,...options);
      };
    }
  });
  await upload('Superseded area');await run.click();
  await page.evaluate(()=>{window.releaseSuperseded=window.finishBoundaryRead;});
  await upload('Final area');await page.evaluate(()=>window.releaseSuperseded());
  assert(await run.isEnabled());assert.match(await status.textContent(),/Loading Final area/);
  assert.deepEqual(await page.evaluate(()=>window.screenedAreas),[]);
  await run.click();await page.locator('.sc-query').evaluate(form=>form.requestSubmit());
  await page.evaluate(()=>window.finishBoundaryRead());await page.locator('#sc-overview:focus').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.screenedAreas),['Final area']);
  const report=await fullReport(page);assert.equal(report.query.areaName,'Final area');assert.equal(report.query.bufferKm,5);assert.equal(await ready.count(),0);
}
async function checkTemperaturePreview(page){
  const project={schema:'climate-inventory-project/1',query:{mode:'point',lat:31.4,lon:-83.2,radiusKm:50,start:'2020-07-01',end:'2020-07-03'},hazard:'temperature',selectedId:'ghcn_daily'};
  await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(project)),url).href);
  await page.locator('[data-hazard-group="temperature"][aria-pressed="true"]').waitFor();
  await page.evaluate(()=>{
    const station={id:'US1GABE0003',name:'Station without temperature reports',lat:31.4,lon:-83.2,distanceKm:0,start:'2020-07-01',end:'2020-07-03',variables:['PRCP','SNOW'].map(key=>({key,start:'2020-07-01',end:'2020-07-03'}))};
    SiteProviders.discover=async()=>({stations:[station],requests:[],complete:true});
  });
  let requests=0;
  await page.route('**/access/services/data/v1?*',route=>{
    requests++;
    return route.fulfill({json:[
      {STATION:'US1GABE0003',DATE:'2020-07-01',PRCP:34.8,SNOW:0},
      {STATION:'US1GABE0003',DATE:'2020-07-02',PRCP:0,PRCP_ATTRIBUTES:'T,,N,0700'},
      {STATION:'US1GABE0003',DATE:'2020-07-03',MDPR:6,DAPR:2}
    ]});
  });
  await page.getByRole('button',{name:'Find station candidates',exact:true}).click();
  await page.getByRole('button',{name:/Retrieve .*day preview/i}).click();
  const sample=page.locator('.sc-sample');
  const variable=name=>sample.getByRole('button',{name,exact:true});
  const max=variable('Daily maximum temperature'),min=variable('Daily minimum temperature'),prcp=variable('Daily precipitation');
  await max.waitFor();
  assert.equal(await max.getAttribute('aria-pressed'),'true');
  for(const [tab,expected] of [[max,'0 of 3 days reported'],[min,'0 of 3 days reported'],[prcp,'2 of 3 days reported · 1 multi-day total'],[variable('Daily snowfall'),'1 of 3 days reported']]){
    const description=page.locator('#'+await tab.getAttribute('aria-describedby'));
    assert(await description.isVisible());
    assert.equal(await description.innerText(),expected);
  }
  assert.match(await sample.innerText(),/No daily maximum or minimum temperature/);
  assert.match(await sample.locator('.sc-workflow-status').textContent(),/No numeric daily temperature values/);
  const temperature=await fullReport(page);
  assert.equal(temperature.observationPreview.selectedSeries,'TMAX');
  assert(!temperature.availability.ghcn_daily?.observationDays?.length);
  await page.locator('#sc-keep-result').click();
  assert.equal((await fullReport(page)).keptResults.at(-1).kind,'Station observation check');
  await sample.getByRole('button',{name:'Choose another station'}).click();
  assert(await page.locator('.sc-candidate-drawer').evaluate(el=>el.open));
  await prcp.click();
  assert.match(await sample.innerText(),/34\.8 mm/);
  const note=page.locator('#sc-keep-note');
  await note.fill('Check the multi-day report');
  await max.press('Enter');assert.equal(await note.inputValue(),'');
  await note.fill('Maximum missing');
  await prcp.press('Space');assert.equal(await note.inputValue(),'Check the multi-day report');
  await sample.locator('.sc-observation-source>summary').click();
  const source=await fullReport(page,'Download sources and request details');
  assert.equal(source.hazardGroup,'temperature');assert.equal(source.selectedSeries.key,'PRCP');
  await page.locator('#sc-keep-result').click();
  const keptRain=(await fullReport(page)).keptResults.at(-1);
  assert.equal(keptRain.note,'Check the multi-day report');
  const rainFacts=Object.fromEntries(keptRain.facts);
  await max.click();assert.equal(await note.inputValue(),'Maximum missing');
  await prcp.click();assert.equal(await note.inputValue(),'');
  assert.equal(rainFacts['Series ID'],'PRCP');assert.equal(rainFacts['Measurement fit'],source.measurementFit);
  assert.equal(rainFacts['Trace'],'1');assert.equal(rainFacts['Multi-day reports'],'1');
  assert.match(source.measurementFit,/Daily precipitation.*temperature/);
  await page.locator('[data-hazard-group="precipitation"]').click();
  assert.equal(await prcp.getAttribute('aria-pressed'),'true');
  const rain=(await fullReport(page)).availability.ghcn_daily;
  assert.deepEqual(rain.observationDays,['2020-07-01']);
  assert.equal(rain.label,'Quantified values · 1 day');
  const matrix=page.locator('[data-overview-product="ghcn_daily"]');
  assert.match(await matrix.innerText(),/1 of 3 project days with quantified values at US1GABE0003/);
  assert.equal(await matrix.locator('[data-day]').getAttribute('title'),'Quantified station value on 2020-07-01');
  assert.match(await sample.innerText(),/2 of 3 days reported · 1 multi-day total/);
  assert.equal(rain.checkedAt,temperature.observationPreview.result.requests.at(-1).retrievedAt);
  await min.click();
  assert.equal(await min.getAttribute('aria-pressed'),'true');
  const warning=page.locator('#sc-detail .sc-callout').filter({hasText:/displayed variable.*TMIN.*project requests precipitation/i});
  assert(await warning.isVisible());
  await page.locator('#sc-keep-result').click();
  const offScope=await fullReport(page),kept=offScope.keptResults.at(-1),facts=Object.fromEntries(kept.facts);
  assert.equal(kept.kind,'Station observation check');assert.equal(facts['Series ID'],'TMIN');
  assert.equal(facts.Hazard,'precipitation');assert.equal(facts['Measurement fit'],await warning.innerText());
  assert.match(facts.Outcome,/No numeric values for Daily minimum temperature/);
  assert.deepEqual(offScope.availability.ghcn_daily,rain);
  await prcp.click();
  assert.equal(await prcp.getAttribute('aria-pressed'),'true');assert.equal(await warning.count(),0);
  assert.equal(await page.locator('[data-hazard-group="precipitation"]').getAttribute('aria-pressed'),'true');
  await page.locator('[data-hazard-group="temperature"]').click();
  assert.equal(await max.getAttribute('aria-pressed'),'true');
  await page.locator('[data-hazard-group="snow"]').click();
  assert.equal(await variable('Daily snowfall').getAttribute('aria-pressed'),'true');
  const snow=await fullReport(page);
  assert.equal(snow.observationPreview.selectedSeries,'SNOW');
  assert.deepEqual(snow.availability.ghcn_daily.observationDays,['2020-07-01']);
  assert.equal(requests,1,'switching variables and hazards reuses the station response');
}
async function checkSelectionAndAccess(page){
  const query={mode:'point',lat:38.9,lon:-77.04,radiusKm:25,start:'2000-07-01',end:'2000-07-03'};
  async function open(hazard,selectedId,measurement='',mode='explicit'){
    const state={schema:'climate-inventory-project/1',query,hazard,selectedId,measurement,selectionMode:mode};
    await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(state)),url).href);
    await page.locator('[data-hazard-group="'+hazard+'"][aria-pressed="true"]').waitFor();
  }
  async function kept(){await page.locator('#sc-keep-result').click();return (await fullReport(page)).keptResults.at(-1);}
  page.on('dialog',dialog=>dialog.accept());
  await open('precipitation','hadex3');
  const choose=page.locator('#sc-access-option-indexFile');
  await page.locator('#sc-prepare-access').click();
  const missing=await kept();assert.equal(missing.kind,'Catalog screening');assert.equal(Object.fromEntries(missing.facts)['Request preparation'],'Request not prepared');
  const rain=await choose.locator('option').evaluateAll(list=>list.find(o=>o.value.includes('Rx1day')).value);
  await choose.selectOption(rain);await page.locator('#sc-prepare-access').click();
  await page.locator('[data-hazard-group="temperature"]').click();
  assert.equal(await choose.inputValue(),'');assert.equal(await choose.locator('option').evaluateAll(opts=>opts.some(o=>o.value.includes('Rx1day'))),false);
  assert.equal(await page.getByText('Optional project records and request details',{exact:true}).count(),0);
  await open('temperature','ghcn_daily','daily-extrema','automatic');
  await page.evaluate(()=>{SiteProviders.discover=async()=>({stations:[],complete:true,searchedRecordsTotal:0,requests:[]});});
  await page.locator('#sc-check-availability').click();
  await page.locator('#sc-ghcn-locations').waitFor();
  const emptyWeather=await fullReport(page);
  assert.equal(emptyWeather.availability.ghcn_daily.level,0);
  assert.equal(emptyWeather.availability.ghcn_daily.coverage.emptyDirectory,true);
  assert.equal(emptyWeather.selectedProductId,'ghcn_daily');
  assert.equal(await page.locator('.sc-matrix-empty').count(),0);
  // A nonempty provider catalog filtered by the requested geography remains negative evidence.
  await page.evaluate(()=>{SiteProviders.discover=async()=>({stations:[],complete:true,searchedRecordsTotal:1,requests:[]});});
  await page.locator('#sc-check-availability').click();await page.locator('.sc-matrix-empty').waitFor();
  assert.equal((await fullReport(page)).selectedProductId,null);assert.equal(await page.locator('#sc-detail h2').count(),0);
  await page.locator('#sc-dataset-picker').selectOption('era5_t2m');await page.getByRole('button',{name:'Open dataset',exact:true}).click();
  assert.match(Object.fromEntries((await kept()).facts)['Measurement fit'],/daily maximum or minimum/i);
  await open('precipitation','gpm_imerg_final_v07b');
  await page.evaluate(()=>{SiteAccess.discover=async()=>{throw Error('Provider unavailable in test');};});
  await page.locator('#sc-prepare-access').click();await page.getByRole('alert').filter({hasText:'Provider unavailable in test'}).waitFor();
  assert.equal((await kept()).kind,'Provider check unresolved');

  const noaaRequests=[];
  await page.route('https://www.ncei.noaa.gov/**',route=>{noaaRequests.push(route.request().url());return route.abort();});
  await open('temperature','era5_t2m');
  await page.getByRole('button',{name:/^Compare all \d+$/}).click();
  const detail=page.locator('#sc-detail');
  await page.locator('[data-overview-product="ghcn_daily"]').click();
  const candidates=detail.getByRole('button',{name:'Find station candidates',exact:true});
  assert(await candidates.isVisible());

  const hourly=page.locator('[data-overview-product="ghcnh_hourly"]');
  assert(await hourly.getByText('Look up station at NOAA',{exact:true}).isVisible());
  await hourly.click();
  const lookup=detail.locator('.sc-detail-head').getByRole('link',{name:/^Look up station at NOAA(?: ↗)?$/});
  assert.equal(await lookup.getAttribute('href'),'https://www.ncei.noaa.gov/access/search/datasets/global-historical-climatology-network-hourly/');
  assert.equal(await candidates.count(),0);
  await detail.getByRole('button',{name:'Show provider steps',exact:true}).click();
  const archive=detail.getByRole('region',{name:'How to get the data'}).getByRole('link',{name:/^Browse hourly files at NOAA(?: ↗)?$/});
  assert.equal(await archive.getAttribute('href'),'https://www.ncei.noaa.gov/oa/global-historical-climatology-network/index.html#hourly/');
  assert.deepEqual(noaaRequests,[]);
}
(async()=>{
  const browser=engine==='firefox'?await firefox.launch():await chromium.launch(engine==='chromium'?{}:{channel:engine});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],loads=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',request=>{if(request.url().includes('/data/on-demand/'))loads.push(request.url());});
    await page.goto(new URL('#inventory?compare=ghcn_daily,stage_iv',url).href);
    await page.waitForFunction(()=>document.querySelector('#comparison').open&&document.activeElement===document.querySelector('#comparison > summary'));
    const bounds=await page.locator('#comparison > summary').boundingBox();
    assert(bounds.y>=0&&bounds.y+bounds.height<=900,'shared comparison must open on screen');
    const rights=await page.locator('#commercial').evaluate(el=>{
      const style=getComputedStyle(el),ctx=document.createElement('canvas').getContext('2d');
      ctx.font=style.font;return ctx.measureText(el.selectedOptions[0].text).width+parseFloat(style.paddingLeft)+Math.max(22,parseFloat(style.paddingRight))<el.clientWidth;
    });
    assert(rights,'commercial filter text must fit');assert.deepEqual(loads,[]);
    for(const [term,expected] of [
      ['tide gauge',['noaa_coops_water_level']],['streamflow',['grdc_discharge']],
      ['return period',['noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot','fathom_gfm3']],
      ['100-year',['noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot','fathom_gfm3']],
      ['SWE',['era5_land_water_balance']],['sea level rise',['psmsl_rlr','noaa_coops_water_level']]
    ]){
      await page.locator('#search').fill(term);
      const ids=await page.locator('#results .product-card').evaluateAll(cards=>cards.map(c=>c.dataset.id));
      for(const id of expected)assert(ids.includes(id),term+' misses '+id);
    }
    await page.goto(new URL('#site-check',url).href);
    await page.setViewportSize({width:390,height:844});
    await page.locator('#sc-mode').focus();let lastTop=-1;
    for(const id of ['sc-mode','sc-lat','sc-lon','sc-radius']){
      assert.equal(await page.locator(':focus').getAttribute('id'),id);
      const top=await page.locator(':focus').evaluate(el=>Math.round(el.getBoundingClientRect().top+scrollY));
      assert(top>=lastTop,'mobile tab order must follow the visual rows');lastTop=top;await page.keyboard.press('Tab');
    }
    await page.locator('#sc-radius').fill('20000');assert.match(await page.locator('#sc-query-hint').innerText(),/Wide station search/);
    await page.locator('#sc-radius').fill('21000');assert(await page.locator('#sc-radius').evaluate(el=>el.validity.rangeOverflow));
    await page.locator('#sc-radius').fill('100');
    await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify({schema:'climate-inventory-project/1',query:{mode:'point',lat:38.9,lon:-77.04,radiusKm:100,start:'2020-07-01',end:'2020-07-03'},hazard:'precipitation',selectedId:'stage_iv',selectionMode:'automatic'})),url).href);
    // Fixed directory and archive replies isolate navigation and evidence storage from provider churn.
    await page.evaluate(()=>{
      SiteProviders.discover=async()=>{window.stationReplied=true;return {stations:[{variables:[{key:'PRCP',start:'2000-01-01'}]}],complete:true,requests:[]};};
      SiteAccess.discover=async id=>{
        if(id==='gpm_imerg_final_v07b'&&!window.heldGridReply)await new Promise(resolve=>{window.heldGridReply=resolve;});
        return {files:[{}],complete:true,requests:[]};
      };
    });
    async function check(){
      await page.locator('#sc-check-availability').click();
      await page.waitForFunction(()=>document.querySelector('#sc-check-availability')?.textContent==='Check local availability');
    }
    const start=await fullReport(page);
    await page.locator('#sc-check-availability').click();
    await page.waitForFunction(()=>window.heldGridReply&&window.stationReplied);
    const inProgress=await fullReport(page);assert.deepEqual(inProgress.availability,start.availability);assert.deepEqual(inProgress.shortlist,start.shortlist);
    await page.evaluate(()=>window.heldGridReply());await page.waitForFunction(()=>document.querySelector('#sc-check-availability')?.textContent==='Check local availability');
    const rain=await fullReport(page);
    assert.deepEqual(rain.shortlist,start.shortlist);assert.match(rain.availability.ghcn_daily.label,/Stations listed/);
    await page.locator('[data-hazard-group="flood"]').click();
    const flood=await fullReport(page);assert.deepEqual(flood.availability,{});
    assert.deepEqual(flood.shortlist,['usgs_streamflow','cems_rapid_mapping','cems_gfm']);
    await check();const checkedFlood=await fullReport(page);
    assert(checkedFlood.shortlist.every(id=>!checkedFlood.screeningRules[id].context_for?.includes('flood')));
    await page.locator('[data-hazard-group="precipitation"]').click();
    const again=await fullReport(page);assert.deepEqual(again.shortlist,rain.shortlist);assert.deepEqual(again.availability,rain.availability);
    await page.locator('[data-overview-product="stage_iv"]:visible').click();
    await page.getByText('Why this result?',{exact:true}).click();
    const more=page.getByText('Full coverage qualifications',{exact:true});await more.waitFor();
    assert(!await more.evaluate(el=>el.parentElement.open));await more.click();assert(await more.evaluate(el=>el.parentElement.querySelectorAll('li').length>0));
    await page.getByLabel('What do you need to measure?').selectOption('daily-rain');
    assert((await fullReport(page)).shortlist.includes('ghcn_daily'));
    await page.locator('#sc-mode').selectOption('area');await page.locator('#sc-area-method').selectOption('upload');
    const upload=async(name,coords)=>page.locator('#sc-area-file').setInputFiles({name:'field-survey.geojson',mimeType:'application/geo+json',
      buffer:Buffer.from(JSON.stringify({type:'Feature',properties:{name},geometry:{type:'Polygon',coordinates:[coords]}}))});
    await upload('South test footprint',[[38,-77],[39,-77],[39,-76],[38,-76],[38,-77]]);
    await page.locator('.sc-area-selection strong').filter({hasText:'South test footprint'}).waitFor();
    const selected=await page.locator('.sc-area-selection').innerText();assert.match(selected,/south of 60°S/);assert.match(selected,/38.000°/);assert.match(selected,/field-survey.geojson/);
    await upload('Invalid axis order',[[38,120],[39,120],[39,121],[38,121],[38,120]]);
    await page.getByRole('alert').filter({hasText:'axes were swapped'}).waitFor();assert.match(await page.locator('.sc-area-selection').innerText(),/South test footprint/);
    await page.locator('#sc-area-method').selectOption('saved');
    await page.locator('#sc-saved-area').selectOption(expectedAreas[0].id);
    await page.locator('.sc-area-selection strong').filter({hasText:expectedAreas[0].name}).waitFor();
    const area=await page.evaluate(async()=> (await InventoryApp.loadReference('saved-areas'))[0].geometry);
    assert.deepEqual(area,expectedAreas[0].geometry);
    const overview=await page.evaluate(async()=>Object.keys(await InventoryApp.loadReference('overview-tiles')));
    assert(overview.includes('0/0/0'));
    if(!local){
      await page.route('**/on-demand/station-elevations.js*',route=>route.abort(),{times:1});
      assert.match(await page.evaluate(()=>InventoryApp.loadReference('station-elevations').then(()=>'',e=>e.message)),/Could not load/);
    }
    const elevation=await page.evaluate(async()=> (await InventoryApp.loadReference('station-elevations')).USW00013743);
    assert.equal(elevation,stationElevation);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const guidance=await browser.newPage({viewport:{width:390,height:700},reducedMotion:'reduce'});
    try{await checkSiteGuidance(guidance);}finally{await guidance.close();}
    await checkTemperaturePreview(page);
    const routes=await browser.newPage();try{await checkSelectionAndAccess(routes);}finally{await routes.close();}
    assert.deepEqual(errors,[]);
    console.log(engine+' '+(local?'file':'HTTP')+' passed shared-compare focus, aliases, mobile tab order, Check site guidance, station radius, hazard-specific station previews, detailed reasons, measurements, upload geometry and all three deferred references.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
