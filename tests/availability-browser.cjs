// node tests/availability-browser.cjs <inventory URL or file URL> [chrome|msedge|firefox]
const assert=require('node:assert/strict');
const {chromium,firefox}=require('playwright-core');
const [url,engine='chrome']=process.argv.slice(2);
const local=new URL(url).protocol==='file:';
const expectedAreas=require('../data/geography.json').examples;
const stationElevation=require('../data/station-reference.json').elevationsM.USW00013743;
async function fullReport(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download full JSON',exact:true}).click()]);
  const parts=[];for await(const bytes of await file.createReadStream())parts.push(bytes);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
async function checkTemperaturePreview(page){
  const project={schema:'climate-inventory-project/1',query:{mode:'point',lat:31.4,lon:-83.2,radiusKm:50,start:'2020-07-01',end:'2020-07-03'},hazard:'temperature',selectedId:'ghcn_daily'};
  await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(project)),url).href);
  await page.locator('[data-hazard-group="temperature"][aria-pressed="true"]').waitFor();
  await page.evaluate(()=>{
    const station={id:'US1GABE0003',name:'Rain-only test station',lat:31.4,lon:-83.2,distanceKm:0,start:'2020-07-01',end:'2020-07-03',variables:[{key:'PRCP',start:'2020-07-01',end:'2020-07-03'}]};
    SiteProviders.discover=async()=>({stations:[station],requests:[],complete:true});
  });
  let requests=0;
  await page.route('**/access/services/data/v1?*',route=>{
    requests++;
    return route.fulfill({json:[{STATION:'US1GABE0003',DATE:'2020-07-01',PRCP:34.8}]});
  });
  await page.getByRole('button',{name:'Find station candidates',exact:true}).click();
  await page.getByRole('button',{name:/Retrieve .*day preview/i}).click();
  const sample=page.locator('.sc-sample'),active=sample.locator('.sc-series-tab[aria-pressed="true"]');
  await active.waitFor();
  assert.equal(await active.innerText(),'Daily maximum temperature');
  assert.match(await sample.innerText(),/No daily maximum or minimum temperature/);
  assert.match(await sample.locator('.sc-workflow-status').textContent(),/No numeric daily temperature values/);
  const temperature=await fullReport(page);
  assert.equal(temperature.observationPreview.selectedSeries,'TMAX');
  assert(!temperature.availability.ghcn_daily?.observationDays?.length);
  await sample.getByRole('button',{name:'Choose another station'}).click();
  assert(await page.locator('.sc-candidate-drawer').evaluate(el=>el.open));
  await sample.getByRole('button',{name:'Daily precipitation',exact:true}).click();
  assert.match(await sample.innerText(),/34\.8 mm/);
  await page.locator('[data-hazard-group="precipitation"]').click();
  assert.equal(await active.innerText(),'Daily precipitation');
  const rain=(await fullReport(page)).availability.ghcn_daily;
  assert.deepEqual(rain.observationDays,['2020-07-01']);
  assert.equal(rain.checkedAt,temperature.observationPreview.result.requests.at(-1).retrievedAt);
  await page.locator('[data-hazard-group="temperature"]').click();
  assert.equal(await active.innerText(),'Daily maximum temperature');
  assert.equal(requests,1,'switching hazards reuses the station response');
}
(async()=>{
  const browser=engine==='firefox'?await firefox.launch():await chromium.launch(engine==='chromium'?{}:{channel:engine});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],loads=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',request=>{if(request.url().includes('/data/on-demand/'))loads.push(request.url());});
    await page.goto(new URL('#inventory?compare=ghcn_daily,stage_iv',url).href);
    await page.waitForFunction(()=>document.querySelector('#comparison').open&&document.activeElement===document.querySelector('#comparison summary'));
    const bounds=await page.locator('#comparison summary').boundingBox();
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
    await checkTemperaturePreview(page);
    assert.deepEqual(errors,[]);
    console.log(engine+' '+(local?'file':'HTTP')+' passed shared-compare focus, aliases, mobile tab order, station radius, hazard-specific station previews, detailed reasons, measurements, upload geometry and all three deferred references.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
