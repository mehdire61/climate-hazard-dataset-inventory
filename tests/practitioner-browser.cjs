// node tests/practitioner-browser.cjs <preview URL> [chromium|chrome|msedge|firefox]
const assert=require('node:assert/strict');
const {chromium,firefox}=require('playwright-core');
const [base,engine='chrome']=process.argv.slice(2);
async function download(page,label){
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:label,exact:true}).click()]);
  const chunks=[];for await(const chunk of await file.createReadStream())chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}
(async()=>{
  const browser=engine==='firefox'?await firefox.launch():await chromium.launch(engine==='chromium'?{}:{channel:engine});
  try {
    await require('./guided-cases-browser.cjs')(browser,base,download);
    console.log(engine+' passed guided case previews, offline downloads, unsaved work protection and project exports.');
    const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(new URL('#inventory',base).href);
    for(const [word,id] of [['wildfire','modis_active_fire_standard'],['storm surge','noaa_coops_water_level'],['typhoon','ibtracs_v04r01'],['flooding','usgs_streamflow'],['extreme precipitation','gpm_imerg_final_v07b'],['drought','usdm_weekly_drought'],['snow cover','ims_snow_ice']]){
      await page.locator('#search').fill(word);
      const ids=await page.locator('#results .product-card').evaluateAll(cards=>cards.map(c=>c.dataset.id));
      assert(ids.includes(id),word+' -> '+ids);
    }
    await page.locator('#search').fill('');
    const tile=page.locator('#tiles [data-id="drought"]');
    await tile.click();
    assert.equal(await tile.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#group').inputValue(),'drought');
    await tile.click();
    assert.equal(await tile.getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('#group').inputValue(),'');
    async function point(lat,lon,hazard,selectedId,measurement){
      const query={mode:'point',lat,lon,radiusKm:25,start:'2020-07-01',end:'2020-07-31'};
      const state={schema:'climate-inventory-project/1',query,hazard,selectedId,...(measurement?{measurement}:{})};
      await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(state)),base).href);
      await page.waitForFunction(([value,id])=>Number(document.querySelector('#sc-lat').value)===value && document.querySelector('[data-hazard-group="'+id+'"]').getAttribute('aria-pressed')==='true',[lat,hazard]);
    }
    await point(60.17,24.94,'drought','era5_single_level_water_balance','daily-rain');
    await page.setViewportSize({width:320,height:720});
    for(const id of ['sc-start','sc-end'])assert((await page.locator('#'+id).boundingBox()).width>=160,'Leave room for the full date and calendar picker.');
    await page.setViewportSize({width:390,height:844});
    let full=JSON.parse(await download(page,'Export screening evidence (JSON)'));
    assert.equal(full.measurement.id,'daily-rain');assert(full.shortlist.length);
    assert.match(await download(page,'Download screening brief (HTML)'),/Daily precipitation/);
    await page.locator('[data-hazard-group="drought"]').click();
    assert.equal(await page.getByLabel('What do you need to measure?').inputValue(),'daily-rain');
    await point(46.2044,6.1432,'drought','c3s_lake_water_level');
    const options=page.locator('#sc-access-option-lakeTarget option');
    assert((await options.allTextContents()).some(s=>s.includes('Leman')));
    assert(await options.count()<20);
    const toggle=page.locator('#sc-all-lakes'),size=await toggle.boundingBox();
    assert(size.width>=16&&size.width<=24&&size.height<=24);
    assert.match(await page.locator('.sc-access-options').innerText(),/1 project match using/);
    const selector=page.locator('#sc-access-option-lakeTarget'),search=page.locator('#sc-lake-search');
    await selector.selectOption('southern_europe/leman');
    await search.pressSequentially('Leman');
    assert.equal(await search.inputValue(),'Leman');assert.equal(await search.evaluate(el=>el.selectionStart),5);
    assert.equal(await selector.inputValue(),'southern_europe/leman');
    await search.fill('');
    await page.locator('#sc-all-lakes').check();assert.equal(await options.count(),312);
    await page.locator('#sc-lake-search').fill('Geneva');assert((await options.allTextContents()).some(s=>s.includes('Leman')));
    await point(42,50,'drought','c3s_lake_water_level');
    assert((await options.allTextContents()).some(s=>s.includes('Caspian')));
    await point(40.7128,-74.006,'precipitation','stage_iv');
    full=JSON.parse(await download(page,'Export screening evidence (JSON)'));assert(full.shortlist.includes('stage_iv'));
    await page.locator('#sc-keep-result').click();
    await page.getByRole('heading',{name:'Kept results (1)',exact:true}).waitFor();
    assert.match(await page.locator('#sc-kept-results').innerText(),/Unsaved/);
    const dialogPromise=page.waitForEvent('dialog',{timeout:7000}).then(async dialog=>{assert.equal(dialog.type(),'beforeunload');await dialog.dismiss();});
    await Promise.all([dialogPromise,page.evaluate(()=>setTimeout(()=>location.reload(),0))]);
    assert.match(await page.locator('#sc-kept-results').innerText(),/Unsaved/);
    if(!await page.getByRole('button',{name:'Download project file',exact:true}).isVisible())
      await page.getByText('Share or reopen a project',{exact:true}).click();
    const saved=JSON.parse(await download(page,'Download project file'));assert.equal(saved.keptResults.length,1);
    assert(!/Unsaved/.test(await page.locator('#sc-kept-results').innerText()));
    await page.locator('#sc-mode').selectOption('area');
    assert.match(await page.locator('#sc-overview .sc-stale').innerText(),/Inputs changed.*40.713° N, 74.006° W/);
    assert(await page.getByRole('button',{name:'Export screening evidence (JSON)'}).isDisabled());
    await page.locator('#sc-area-method').selectOption('upload');
    const kml='<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>6,46 7,46 7,47 6,47 6,46</coordinates></LinearRing></outerBoundaryIs><innerBoundaryIs><LinearRing><coordinates>6.2,46.2 6.2,46.4 6.4,46.4 6.4,46.2 6.2,46.2</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark></kml>';
    await page.locator('#sc-area-file').setInputFiles({name:'Swiss project.kml',mimeType:'application/vnd.google-earth.kml+xml',buffer:Buffer.from(kml)});
    await page.locator('.sc-area-selection p.sc-area-help').filter({hasText:'KML 2.2 polygon coordinates and interior rings imported in WGS84.'}).waitFor();
    await page.evaluate(()=>{const btn=document.querySelector('#sc-run');new MutationObserver((_,observer)=>{
      if(btn.getAttribute('aria-busy')==='true'){requestAnimationFrame(()=>{window.sawBusy=btn.textContent==='Screening footprint…';});observer.disconnect();}
    }).observe(btn,{attributes:true,attributeFilter:['aria-busy']});});
    await page.locator('#sc-run').click();
    await page.waitForFunction(()=>window.sawBusy&&!document.querySelector('#sc-run').hasAttribute('aria-busy'));
    const areaFile=JSON.parse(await download(page,'Export screening evidence (JSON)'));
    assert.equal(await page.locator('#sc-overview .sc-stale').count(),0);
    assert.match(await page.locator('#sc-overview .sc-applied-site').innerText(),/Swiss project/);
    assert.equal(areaFile.query.geometry.coordinates.length,2);
    assert.equal(areaFile.query.areaSource.kind,'user-upload');
    assert.match(await download(page,'Download screening results (CSV)'),/KML 2.2 polygon/);
    await page.locator('#sc-area-file').setInputFiles({name:'survey.shp',mimeType:'application/octet-stream',buffer:Buffer.from('x')});
    await page.getByRole('alert').filter({hasText:'keep its .shp, .shx, .dbf and .prj together'}).waitFor();
    assert.equal(await page.locator('#sc-area-file').inputValue(),'');assert.match(await page.locator('#sc-upload-error').innerText(),/Swiss project.kml/);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);console.log(engine+' passed hazard searches, coastal U.S. screening, daily precipitation in Helsinki, lake selection in Geneva and the Caspian, kept-result reload protection and file export.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
