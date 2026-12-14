// node tests/global-basin-browser.cjs <URL> [chrome|msedge|firefox]
const assert=require('node:assert/strict');
const {chromium,firefox}=require('playwright-core');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const url=new URL('#site-check',process.argv[2]).href;
const engine=process.argv[3]||'chrome';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function readDownload(page,label) {
  const ready=page.waitForEvent('download');
  await page.getByRole('button',{name:label,exact:true}).click();
  const chunks=[];
  for await(const chunk of await (await ready).createReadStream())chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function exportRows(page) {
  const csv=await readDownload(page,'Download screening results (CSV)');
  return JSON.parse(execFileSync('python',['-c','import csv,io,json,sys; print(json.dumps(list(csv.DictReader(io.TextIOWrapper(sys.stdin.buffer,encoding="utf-8-sig",newline="")))))'],{input:csv,encoding:'utf8'}));
}
async function openTools(page) {
  const menu=page.locator('.sc-project-tools');
  if(!await menu.evaluate(el=>el.open))await menu.locator('summary').click();
}
async function apply(page,id) {
  await page.locator('[data-basin="'+id+'"]').click();
  await page.getByText('Boundary accepted. Check site to apply it.').waitFor();
  await page.locator('#sc-run').click();
  await page.getByText('Boundary applied to this site check.',{exact:true}).waitFor();
  await openTools(page);
  const bytes=await readDownload(page,'Download project file');
  const q=JSON.parse(bytes).query;
  assert.equal(q.areaSource.id,id);
  assert.equal(digest(q.geometry),q.areaSource.geometrySha256);
  return {q,bytes};
}
async function checkContinentalScreening(browser) {
  const context=await browser.newContext(),page=await context.newPage();
  if(url.startsWith('file:'))await context.setOffline(true);
  try {
    await page.addInitScript(()=>{
      const Native=window.Worker;
      window.areaJobs=0;
      window.Worker=class extends Native {
        constructor(url,options){
          super(url,options);
          if(options?.name==='inventory-area-screening')this.addEventListener('message',event=>{window.areaRows=event.data;});
        }
        postMessage(data,...args){if(data?.query)window.areaJobs++;super.postMessage(data,...args);}
      };
    });
    await page.goto(url);
    await page.locator('#sc-mode').selectOption('area');
    await page.locator('#sc-area-method').selectOption('mrb');
    await page.locator('#sc-area-text').fill('Danube');await page.locator('#sc-area-text').press('Enter');
    await page.locator('[data-basin="6202"]').click();
    await page.getByText('Boundary accepted. Check site to apply it.').waitFor();
    await page.locator('#sc-run').click();
    await page.waitForFunction(()=>window.areaJobs>0);
    // This edit must be accepted while the original overlay is computing.
    await page.locator('#sc-start').fill('2020-07-02');
    await page.waitForFunction(()=>!document.querySelector('#sc-run').hasAttribute('aria-busy'));
    assert.equal(await page.getByText('Boundary applied to this site check.',{exact:true}).count(),0);
    await page.evaluate(()=>{
      window.busyFrames=0;
      const check=()=>{if(document.querySelector('#sc-run').hasAttribute('aria-busy')){window.busyFrames++;requestAnimationFrame(check);}};
      document.querySelector('#sc-run').addEventListener('click',()=>requestAnimationFrame(check),{once:true});
    });
    await page.locator('#sc-run').click();
    await page.waitForFunction(()=>window.areaJobs===2);
    await page.locator('[data-hazard-group="drought"]').click();
    await page.getByText('Boundary applied to this site check.',{exact:true}).waitFor({timeout:90000});
    assert(await page.evaluate(()=>window.busyFrames>=2),'The page should continue rendering during a continental overlay');
    await openTools(page);
    const {query,hazard}=JSON.parse(await readDownload(page,'Download project file'));
    assert.equal(hazard,'drought');
    assert.equal(query.start,'2020-07-02');assert.equal(query.areaSource.id,'6202');assert.equal(digest(query.geometry),query.areaSource.geometrySha256);
    const parity=await page.evaluate(async q=>{
      const area=await SiteGlobalBasins.load('mrb','6202'),data=InventoryApp.data;
      const expected=SiteScreening.evaluateAll(data.products,data.screening.rules,{...q,geometry:area.geometry});
      return JSON.stringify(window.areaRows)===JSON.stringify(expected);
    },query);
    assert(parity,'Every worker result should match synchronous evaluation with the same verified geometry and dates');
  } finally {await context.close();}
}
async function checkReviewCases(browser) {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  if(url.startsWith('file:'))await page.context().setOffline(true);
  try {
    await page.goto(url);
    const method=page.locator('#sc-area-method'), country=page.locator('#sc-basin-country');
    const lat=page.locator('#sc-huc-lat'),lon=page.locator('#sc-huc-lon'),term=page.locator('#sc-area-text');
    const row=id=>page.locator('[data-basin="'+id+'"]');
    await page.locator('#sc-lat').fill('17.9757');await page.locator('#sc-lon').fill('102.6331');
    await page.locator('#sc-mode').selectOption('area');
    assert.equal(await method.inputValue(),'huc');assert.equal(await lat.inputValue(),'17.9757');
    await method.selectOption('mrb');await row('2421').waitFor();
    assert.equal(await lon.inputValue(),'102.6331');
    await method.selectOption('atlas');await row('4061075640').waitFor();
    assert.equal(await term.getAttribute('placeholder'),'ID or Pfafstetter code');
    assert(await term.evaluate(el=>{
      const style=getComputedStyle(el),canvas=document.createElement('canvas').getContext('2d');
      canvas.font=style.font;
      return canvas.measureText(el.placeholder).width <= el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    }));
    await page.locator('#sc-basin-level').selectOption('l5');await row('4051073830').waitFor();
    await country.selectOption('MDV');await page.getByText(/No basins indexed under Maldives/).waitFor();
    assert.match(await country.locator('option:checked').innerText(),/no indexed basins/);
    assert.equal(await lat.inputValue(),'');
    await lat.fill('20.8');await lon.fill('-156.3');await lon.press('Enter');
    await page.getByText(/No packaged basin at this location.*Hawaii/).waitFor();
    assert.equal(await country.inputValue(),'');
    await country.selectOption('CHE');await lat.fill('17.9757');await lon.fill('102.6331');await lon.press('Enter');
    await row('4051073830').waitFor();assert.equal(await country.inputValue(),'');
    await page.getByText(/Searched all countries at 17.9757, 102.6331/).waitFor();
    await term.fill('5050081550');await term.press('Enter');const fiji=await apply(page,'5050081550');
    assert.equal(fiji.q.areaSource.fields.SUB_AREA,175335.2);
    await page.locator('.sc-area-selection > p').filter({hasText:/19,007.7 km²/}).waitFor();
    await page.locator('[data-hazard-group="drought"]').click();
    assert((await readDownload(page,'Download screening brief (HTML)')).toString().includes('19,007.7 km²'));
    assert((await readDownload(page,'Download screening results (CSV)')).toString().includes('more than 10%'));
    await method.selectOption('mrb');await term.fill('Churchill');await term.press('Enter');
    for(const id of ['4109','4207'])assert.match(await row(id).innerText(),/km².*Canada/);
    await term.fill('Euphrates');await term.press('Enter');assert.match(await row('2320').innerText(),/whole Shatt al Arab basin/);
    await term.fill('Rhine');await term.press('Enter');await apply(page,'6242');
    await page.locator('[data-hazard-group="precipitation"]').click();
    const catalog=page.locator('.sc-catalog');
    if(!await catalog.evaluate(el=>el.open))await catalog.locator('summary').click();
    await page.locator('.sc-record[data-product="chirps_v2_daily"]').click();
    const html=(await readDownload(page,'Download screening brief (HTML)')).toString();
    assert.match(html,/outside the documented 50°S–50°N/);assert.match(html,/0.35%/);
    assert(html.includes('163122.3')&&!html.includes('163122.30000000002'));
    const rows=await exportRows(page);
    for(const [id,latitude] of [['chirps_v2_daily',/outside the documented 50°S–50°N/],['chirps_v3_daily_rnl',/Inside the documented 60°S–60°N/]]){
      const r=rows.find(r=>r['Product ID']===id);
      assert.match(r['First screening reason'],latitude);assert.match(r['First screening reason'],/0.35%/);
      assert.equal(r['Provider basin area (km²)'],'163122.3');
    }
    await page.locator('#sc-start').fill('1970-07-01');await page.locator('#sc-end').fill('1970-07-31');
    await page.locator('#sc-run').click();await page.locator('[data-hazard-group="drought"]').click();
    const smapId='smap_l4_surface_rootzone_moisture';
    const smap=(await exportRows(page)).find(r=>r['Product ID']===smapId);
    assert.equal(smap['Screening outcome'],'Outside documented dates');assert.equal(smap['Spatial relation'],'within');
    assert.equal(smap['First screening reason'],'The selected dates do not overlap the documented periods for this dataset.');
    const full=JSON.parse(await readDownload(page,'Export screening evidence (JSON)'));
    assert.match(full.records.find(r=>r.productId===smapId).maskQualification,/^Mapped inland water covers 0.35%/);
    await page.locator('#sc-start').fill('2020-07-01');await page.locator('#sc-end').fill('2020-07-31');
    await term.fill('Nile');await term.press('Enter');await apply(page,'1229');
    assert.equal(await page.locator('[data-hazard-group="drought"]').getAttribute('aria-pressed'),'true');
    const soil=(await exportRows(page)).find(r=>r['Product ID']==='esa_cci_sm_combined_v09_2');
    assert(['1','2','3'].includes(soil['Shortlist rank']));assert.equal(soil['Screening outcome'],'Part of area fits');
    assert.equal(soil['Spatial relation'],'partial');assert.match(soil['First screening reason'],/2.55%/);
    assert.match((await readDownload(page,'Download screening brief (HTML)')).toString(),/2.55%/);
    await page.locator('#sc-dataset-picker').selectOption('esa_cci_sm_combined_v09_2');
    await page.getByRole('button',{name:'Open dataset',exact:true}).click();
    await page.locator('#sc-keep-result').click();
    const nileProject=JSON.parse(await readDownload(page,'Save reopenable project'));
    const evidence=Object.fromEntries(nileProject.keptResults.at(-1).facts);
    assert.equal(evidence['Project inspection level'],'Boundary and catalog screening');
    assert.match(evidence['Sample inspected'],/ESA CCI COMBINED v09\.2, July 1, 2020/);
    assert(nileProject.keptResults.at(-1).sources.some(url=>url.endsWith('20200701000000-fv09.2.nc')));
    assert.match(evidence['Coverage check'],/native cells, quality flags and coverage/);
    assert.equal(nileProject.keptResults.at(-1).scope.geometrySha256.length,64);
    const nileBrief=(await readDownload(page,'Download screening brief (HTML)')).toString();
    assert(nileBrief.includes(evidence['Earlier catalog inspection'])&&nileBrief.includes(evidence['Remaining check']));
    await method.selectOption('rectangle');await page.getByRole('button',{name:'Use rectangle'}).click();
    assert.match(await page.locator('.sc-area-selection').innerText(),/Rectangle entered by coordinates/);
    await method.selectOption('atlas');assert.equal(await lat.inputValue(),'');
    const level=page.locator('#sc-basin-level');
    await level.selectOption('l6');await method.selectOption('huc');
    const location=page.locator('#sc-huc-location');
    if(!await location.evaluate(el=>el.open))await location.locator('summary').click();
    await lat.fill('47.5');await lon.fill('8.5');await method.selectOption('atlas');await row('2060491760').waitFor();
    assert.equal(await lat.inputValue(),'47.5');assert.equal(await lon.inputValue(),'8.5');
    await lat.fill('17.9757');await lon.fill('102.6331');await level.selectOption('l5');await row('4051073830').waitFor();
    assert.equal(await page.locator('[data-basin]').count(),1);assert.equal(await lon.inputValue(),'102.6331');
    await method.selectOption('huc');await term.fill('Potomac');await method.selectOption('mrb');
    assert.equal(await lat.inputValue(),'');assert.equal(await lon.inputValue(),'');
  }finally{await page.close();}
}
async function check(browser) {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  if(url.startsWith('file:'))await page.context().setOffline(true);
  page.setDefaultTimeout(25000);
  const errors=[],requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{if(r.url().includes('/basins/v1/'))requests.push(r.url());});
  await page.goto(url);
  await page.locator('#sc-mode').selectOption('area');
  assert.equal(await page.locator('#sc-area-method').inputValue(),'huc');
  assert.deepEqual(requests,[]);
  await page.locator('#sc-area-method').selectOption('mrb');
  await page.locator('[data-basin]').first().waitFor();
  assert(requests.every(s=>s.endsWith('mrb-index.js')));
  const next=page.getByRole('button',{name:'Next page of global basins'});
  if(await next.count()){
    const first=await page.locator('[data-basin]').first().getAttribute('data-basin');
    await next.click();
    assert.notEqual(await page.locator('[data-basin]').first().getAttribute('data-basin'),first);
    await page.getByRole('button',{name:'Previous page of global basins'}).click();
  }
  await page.locator('#sc-basin-country').selectOption('LAO');
  await page.locator('#sc-area-text').fill('Mekong');
  await page.locator('#sc-area-text').press('Enter');
  const {q}=await apply(page,'2421');
  assert(q.areaSource.countries.includes('CHN')&&q.areaSource.countries.includes('VNM'));
  assert(q.areaSource.citation.includes('World Wildlife Fund'));
  await page.locator('#sc-area-method').selectOption('atlas');
  await page.locator('#sc-huc-lat').fill('17.9757');
  await page.locator('#sc-huc-lon').fill('102.6331');
  await page.locator('#sc-huc-lon').press('Enter');
  const local=await apply(page,'4061075640');
  const atlasCredit=require('../data/global-basin-credits.json').atlas;
  assert.equal(local.q.areaSource.citation,atlasCredit);
  // Use an independently measured interior point for a screen-pixel pick.
  // The city coordinates above are close to a drainage divide at low zoom.
  await page.locator('#sc-huc-lat').fill('18.020091');
  await page.locator('#sc-huc-lon').fill('101.956387');
  await page.locator('#sc-huc-lon').press('Enter');
  await page.locator('[data-basin="4061075640"]').waitFor();
  const map=page.locator('#sc-project-map');
  const marker=await map.locator('.sc-huc-pin').first().evaluate(el=>{
    const pin=el.getBoundingClientRect(),box=el.closest('#sc-project-map').getBoundingClientRect();
    return {x:Math.round(pin.left+pin.width/2-box.left),y:Math.round(pin.top+pin.height/2-box.top)};
  });
  await page.locator('#sc-basin-country').selectOption('CHE');
  await page.locator('#sc-huc-pick').click();
  assert.equal(await page.locator('#sc-huc-pick').getAttribute('aria-pressed'),'true');
  await map.click({position:marker});
  const picked={lat:Number(await page.locator('#sc-huc-lat').inputValue()),lon:Number(await page.locator('#sc-huc-lon').inputValue())};
  assert(Math.abs(picked.lat-18.020091)<0.12 && Math.abs(picked.lon-101.956387)<0.12,JSON.stringify({picked,marker}));
  await page.locator('[data-basin="4061075640"]').waitFor();
  assert.equal(await page.locator('#sc-basin-country').inputValue(),'');
  assert.equal(await page.locator('#sc-huc-pick').getAttribute('aria-pressed'),'false');
  assert.equal(local.q.areaSource.fields.SUB_AREA,16107.5);
  assert.equal(local.q.areaSource.fields.UP_AREA,307488.1);
  await page.locator('[data-hazard-group="flood"]').click();
  const brief=(await readDownload(page,'Download screening brief (HTML)')).toString();
  assert(brief.includes('307488.1')&&brief.includes('16107.5')&&brief.includes('unit outlet'));
  const csv=await readDownload(page,'Download screening results (CSV)');
  const fields=execFileSync('python',['-c','import csv,io,sys,json; rows=list(csv.DictReader(io.TextIOWrapper(sys.stdin.buffer,encoding="utf-8-sig",newline=""))); print(json.dumps(rows[0]))'],{input:csv,encoding:'utf8'});
  const first=JSON.parse(fields);
  assert.equal(first['Boundary geometry SHA-256'],local.q.areaSource.geometrySha256);
  assert.equal(first['Provider upstream area at unit outlet (km²)'],'307488.1');
  assert.equal(first['Provider local area (km²)'],'16107.5');
  assert.equal(first['Source citation and acknowledgments'],atlasCredit);
  const full=JSON.parse(await readDownload(page,'Export screening evidence (JSON)'));
  assert.equal(full.query.areaSource.citation,atlasCredit);
  assert.equal(full.query.areaSource.geometrySha256,digest(full.query.geometry));
  await openTools(page);
  await page.getByRole('button',{name:'Create project link'}).click();
  const shared=await page.getByRole('textbox',{name:'Project link'}).inputValue();
  assert(shared.includes('climate-inventory-basin-link')&&shared.length<850);
  const restored=await browser.newPage();
  if(url.startsWith('file:'))await restored.context().setOffline(true);
  await restored.goto(shared);
  await restored.getByText('Shared global basin edition and geometry verified.').waitFor();
  assert.equal(await restored.locator('#sc-basin-level').inputValue(),'l6');
  const back=JSON.parse(await readDownload(restored,'Download project file'));
  assert.equal(digest(back.query.geometry),digest(local.q.geometry));
  assert.equal(back.query.areaSource.citation,atlasCredit);
  await restored.close();
  await page.locator('#sc-basin-level').selectOption('l5');
  await page.locator('[data-basin="4051073830"]').waitFor();
  assert.equal(await page.locator('[data-basin]').count(),1);
  const catalog=page.locator('.sc-catalog');
  if(!await catalog.evaluate(el=>el.open))await catalog.locator('summary').click();
  await page.locator('.sc-record .sc-provider-label').first().waitFor();
  const identifiers=page.locator('.sc-area-selection details').filter({has:page.getByText('Basin identifiers, areas and preparation',{exact:true})});
  await identifiers.locator('summary').click();
  const checksum=identifiers.getByText(local.q.areaSource.geometrySha256,{exact:true});
  assert.equal(await checksum.textContent(),local.q.areaSource.geometrySha256);
  for(const width of [320,375,390,768,851,1015,1280]){
    await page.setViewportSize({width,height:850});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow at '+width);
    assert(await identifiers.locator('dl').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Basin provenance overflows its column at '+width);
    assert(await checksum.evaluate(el=>{
      const range=document.createRange();range.selectNodeContents(el);
      const column=el.getBoundingClientRect();
      return Array.from(range.getClientRects()).every(rect=>rect.left>=column.left-1&&rect.right<=column.right+1);
    }),'Basin checksum is clipped at '+width);
    assert(await page.locator('.sc-record .sc-provider-label').evaluateAll(labels=>labels.every(el=>
      el.getBoundingClientRect().right<=el.closest('button').getBoundingClientRect().right+1 && el.scrollWidth<=el.clientWidth+1)),'Provider overflows card at '+width);
  }
  await page.locator('#sc-area-method').selectOption('huc');
  assert(await page.getByLabel('WBD boundary detail').isVisible());
  assert.equal(await page.locator('#sc-basin-level').isVisible(),false);
  assert.deepEqual(errors,[]);
  await page.close();
  await checkReviewCases(browser);
  await checkContinentalScreening(browser);
  const large=await browser.newPage();
  if(url.startsWith('file:'))await large.context().setOffline(true);
  await large.goto(url);
  const benchmarks=await large.evaluate(async()=>{
    const out=[],data=InventoryApp.data;
    for(const [layer,id] of [['mrb','3203'],['mrb','1229'],['mrb','2106'],['mrb','2108'],['mrb','4123'],['mrb','2117'],['l5','6050021870'],['l6','2060033900']]){
      const start=performance.now(),area=await SiteGlobalBasins.load(layer,id),loaded=performance.now();
      const rows=SiteScreening.evaluateAll(data.products,data.screening.rules,{mode:'area',geometry:area.geometry,bufferKm:0,start:'2020-07-01',end:'2020-07-31'});
      out.push({layer,id,name:area.name,loadMs:Math.round(loaded-start),screenMs:Math.round(performance.now()-loaded),records:rows.length,inputErrors:rows.filter(row=>row.label==='Check inputs').length});
    }
    return out;
  });
  const catalogCount=require('../data/catalog.json').products.length;
  assert(benchmarks.every(b=>b.records===catalogCount&&b.inputErrors===0));
  console.log('Large basin checks',JSON.stringify(benchmarks));
  await large.close();
  if(!url.startsWith('file:')){
    const unavailable=await browser.newPage();
    await unavailable.route('**/basins/v1/*.js',route=>route.abort());
    await unavailable.goto(url);
    await openTools(unavailable);
    await unavailable.locator('#sc-project-file').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:local.bytes});
    await unavailable.getByText(/Project opened\. Screening refreshed/).waitFor();
    assert.match(await unavailable.locator('.sc-area-selection').textContent(),/BasinATLAS local sub-basin reported by the project/);
    const fallback=JSON.parse(await readDownload(unavailable,'Download project file'));
    assert.equal(fallback.query.areaSource.verified,false);
    assert.equal(digest(fallback.query.geometry),digest(local.q.geometry));
    await unavailable.unroute('**/basins/v1/*.js');
    await unavailable.locator('#sc-project-file').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:local.bytes});
    await unavailable.waitForFunction(()=>document.querySelector('.sc-area-selection')?.textContent.includes('Verified against packaged source edition'));
    // A valid polygon from the wrong feature must fail before replacing the draft.
    const chunks=/\/basins\/v1\/mrb-\d+\.js$/;
    await unavailable.route(chunks,async route=>{
      const original=await route.fetch(),text=await original.text(),comma=text.indexOf(',');
      const block=JSON.parse(text.trimEnd().slice(comma+1,-2));
      if(Object.hasOwn(block,'2421'))block['2421']=block[Object.keys(block).find(id=>id!=='2421')];
      await route.fulfill({response:original,headers:{...original.headers(),'cache-control':'no-store'},body:text.slice(0,comma+1)+JSON.stringify(block)+');'});
    });
    await unavailable.locator('#sc-area-method').selectOption('mrb');
    await unavailable.locator('#sc-area-text').fill('Mekong');
    await unavailable.locator('#sc-area-text').press('Enter');
    await unavailable.locator('[data-basin="2421"]').click();
    await unavailable.getByText(/selected basin geometry does not match its release checksum/).waitFor();
    assert((await unavailable.locator('.sc-area-name').innerText()).includes('4061075640'));
    await unavailable.unroute(chunks);
    await unavailable.locator('[data-basin="2421"]').click();
    await unavailable.getByText('Boundary accepted. Check site to apply it.').waitFor();
    await unavailable.close();
  }
}
(async()=>{
  const browser=engine==='firefox'?await firefox.launch():await chromium.launch(engine==='chromium'?{}:{channel:engine});
  try{await check(browser);console.log(engine,browser.version(),'passed global basin selection, handoff, restoration and responsive layout');}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
