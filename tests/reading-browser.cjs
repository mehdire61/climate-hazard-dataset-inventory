// Reflow, accessible guidance, draft input and record fidelity. No live provider requests.
'use strict';
const assert=require('node:assert/strict');
const {chromium,firefox,webkit}=require('playwright-core');
const [base,engine='chromium']=process.argv.slice(2);
const origin=new URL(base).origin;
const {products}=require('../data/catalog.json');
const {measurements,rainGuide}=require('../src/shortlist.js');
async function checkPage(page){
  const problems=await page.evaluate(()=>{
    const issues=[],seen=new Set();
    if(document.documentElement.scrollWidth>innerWidth)issues.push('horizontal overflow');
    for(const {id} of document.querySelectorAll('[id]')){
      if(seen.has(id))issues.push('duplicate id '+id);
      seen.add(id);
    }
    for(const el of document.querySelectorAll('#sc-overview [aria-describedby], #sc-overview [aria-labelledby], #sc-overview [for]')){
      for(const key of ['aria-labelledby','aria-describedby','for']){
        for(const id of (el.getAttribute(key)||'').split(/\s+/))if(id&&!seen.has(id))issues.push('missing '+id);
      }
    }
    return issues;
  });
  assert.deepEqual(problems,[]);
}
async function review(browser,width){
  const page=await browser.newPage({viewport:{width,height:840},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const goto=hash=>page.goto(new URL('#'+hash,base).href);
  const btn=name=>page.getByRole('button',{name,exact:true});
  const first=page.locator('#sc-measurement');
  const notes=page.locator('.sc-measure-guide details');
  try{
    await goto('site-check');
    await page.locator('#sc-run').click();
    await page.locator('[data-hazard-group="precipitation"].sc-hazard-tile').click();
    await first.selectOption('daily-rain');
    assert.equal(await first.getAttribute('aria-describedby'),'sc-measure-note');
    assert.match(await page.locator('#sc-measure-note').innerText(),/double-count/);
    assert.equal(await notes.evaluate(el=>el.open),false);
    if(width<=390){
      const top=await page.locator('#sc-overview').evaluate(el=>{
        el.scrollIntoView({block:'start',behavior:'instant'});
        return el.getBoundingClientRect().top;
      });
      assert.ok(top>=-1 && top<=24,engine+' · mobile shortlist has an unexpected header offset of '+top);
    }
    const recordIds=()=>page.locator('#sc-matrix-results [data-overview-product]:visible').evaluateAll(rows=>rows.map(r=>r.dataset.overviewProduct));
    const ids=await recordIds();assert.equal(ids.length,3);
    await page.locator('#sc-overview').evaluate(el=>el.scrollIntoView({block:'start'}));
    if(width===1366){
      const last=await page.locator('#sc-matrix-results').boundingBox();
      assert.ok(last.y+last.height<=840,'All three recommendations should fit in the reference viewport.');
    }
    await notes.locator('summary').focus();await page.keyboard.press('Enter');
    const guide=rainGuide('precipitation','daily-rain');
    assert.deepEqual(await notes.locator('dt').allTextContents(),guide.notes.map(([key])=>key));
    assert.deepEqual(await notes.locator('dd').allTextContents(),guide.notes.map(([,value])=>value));
    await checkPage(page);
    await page.locator('#sc-matrix-results [data-overview-product]:visible').first().click();
    assert.ok(await notes.evaluate(el=>el.open));
    assert.deepEqual(await recordIds(),ids);
    const why=page.locator('#sc-detail [data-reading="coverage"]');
    const note=page.locator('#sc-keep-note');
    await why.locator('summary').first().click();
    await note.fill('Review the ending hour.');
    await btn('Zoom to project').click();
    assert.equal(await note.inputValue(),'Review the ending hour.');
    assert.ok(await why.evaluate(el=>el.open));
    await btn('Back to dataset results ↑').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-overview');
    await page.locator('#sc-matrix-results [data-overview-product]:visible').nth(1).click();
    assert.equal(await note.inputValue(),'');
    assert.equal(await why.evaluate(el=>el.open),false);
    await first.selectOption('subdaily-rain');
    assert.equal(await notes.evaluate(el=>el.open),false);
    await btn('Edit site or dates').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-lat');
    for(const [id,value,fixed] of [['sc-lat','91','38.9'],['sc-lon','181','-77.04'],['sc-radius','-1','100'],['sc-end','','2020-07-03']]){
      const field=page.locator('#'+id);
      await field.fill(value);await page.locator('#sc-run').click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),id);
      assert.equal(await field.getAttribute('aria-invalid'),'true');
      assert.equal(await field.getAttribute('aria-errormessage'),'sc-project-errors');
      assert.ok(await page.locator('#sc-project-errors').isVisible());
      await field.fill(fixed);
      assert.equal(await field.getAttribute('aria-invalid'),null);
      assert.equal(await page.locator('#sc-project-errors').isVisible(),false);
    }
    await page.locator('#sc-end').fill('2020-06-01');
    await page.locator('#sc-run').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-project-errors');
    for(const key of ['start','end']){
      await btn('Edit '+key+' date').click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-'+key);
      assert.equal(await page.locator('#sc-'+key).getAttribute('aria-invalid'),'true');
    }
    await page.locator('#sc-end').fill('2020-07-03');
    assert.equal(await btn('Edit start date').isVisible(),false);
    await page.locator('#sc-run').click();
    for(const [hazard,options] of Object.entries(measurements)){
      await page.locator('[data-hazard-group="'+hazard+'"].sc-hazard-tile').click();
      for(const [id] of options){
        await first.selectOption(id);
        assert.ok((await page.locator('#sc-measure-note').textContent()).trim());
        const expected=rainGuide(hazard,id);
        if(expected)assert.deepEqual(await notes.locator('dd').allTextContents(),expected.notes.map(([,v])=>v));
        await checkPage(page);
      }
    }
    await page.locator('#sc-start').fill('1997-01-01');
    await page.locator('#sc-run').click();
    await page.locator('[data-hazard-group="snow"].sc-hazard-tile').click();
    for (const [id,count,missing] of [['nohrsc_snodas_daily_swe',34,'2003-10-30'],['ims_snow_ice',46,'1997-02-16']]){
      await page.locator('#sc-dataset-picker').selectOption(id);
      await btn('Open dataset').click();
      const periods=page.locator('#sc-detail .sc-project-periods');
      assert.equal(await periods.evaluate(el=>el.open),false);
      assert.doesNotMatch(await page.locator('#sc-detail .sc-coverage').innerText(),/Documented date overlap:/);
      await periods.locator('summary').click();
      assert.equal(await periods.locator('li').count(),count);
      assert.ok((await periods.locator('li').allTextContents()).includes(missing));
      await checkPage(page);
    }
    const gridNotes=page.locator('#sc-detail [data-reading="notices"]');
    assert.match(await gridNotes.locator('summary').innerText(),/Grid availability/);
    await gridNotes.locator('summary').click();
    assert.match(await gridNotes.innerText(),/2004-11-13/);
    await page.locator('.sc-example').nth(1).click();
    await page.locator('#sc-coops-datum').selectOption('MLLW');
    const live=page.locator('.visually-hidden[aria-live="polite"]');
    assert.match((await live.allTextContents()).join(' '),/Datum explicitly chosen.*MLLW/);
    await page.locator('#sc-coops-product').selectOption('hourly_height');
    assert.match(await page.locator('#sc-preview-needed').innerText(),/Verified hourly heights.*MLLW/);
    assert.doesNotMatch((await live.allTextContents()).join(' '),/six-minute intervals/);
    await goto('inventory');await page.locator('#results .product-card').first().waitFor();
    const records=await page.locator('#results .product-card').evaluateAll(cards=>cards.map(c=>[
      c.dataset.id,c.querySelector('.quantity').textContent,...Array.from(c.querySelectorAll('.support-grid dd'),el=>el.textContent)]));
    const byId=new Map(products.map(p=>[p.product_id,p]));
    assert.equal(records.length,byId.size);
    for(const [id,...fields] of records){
      const p=byId.get(id);assert.deepEqual(fields,[p.variable,p.geographic_coverage,p.temporal_coverage]);
    }
    if(width<=390){
      await btn('View 72 results').click();
      assert.ok(await page.evaluate(()=>document.activeElement===document.querySelector('#results h3')));
      await btn('Search datasets').click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'search');
    }
    const search=page.locator('#search');
    await search.fill('no-result-for-this-test-012345');
    await search.press('Enter');
    assert.ok(await page.evaluate(()=>document.activeElement===document.querySelector('#no-results h3')));
    await search.fill('gfed4_1s_legacy');
    assert.equal(await page.locator('#jump-results').textContent(),'View 1 result');
    await search.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.closest('.product-card')?.dataset.id),'gfed4_1s_legacy');
    await checkPage(page);
    await search.fill('');
    await goto('inventory?record=ghcn_daily');
    const dialog=page.getByRole('dialog');await dialog.waitFor();
    assert.ok((await dialog.locator('.measure-units').textContent()).includes(byId.get('ghcn_daily').units));
    await checkPage(page);
    if(width===320){
      await goto('inventory?record=grace_jpl_mascon_cri_rl063_v04');
      await page.locator('#record-dialog[data-record-id="grace_jpl_mascon_cri_rl063_v04"]').waitFor();
      // At 400% zoom a long heading can fill most of a laptop viewport.
      for(const height of [180,840]){
        await page.setViewportSize({width,height});
        await dialog.locator('.dialog-close').focus();
        for(const key of ['Tab','Tab','Tab','Tab','Shift+Tab','Shift+Tab','Shift+Tab']){
          await page.keyboard.press(key);
          const focused=await page.evaluate(async()=>{
            // WebKit applies native keyboard scrolling at paint. Hit-test the painted focus target.
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const el=document.activeElement,box=el.getBoundingClientRect();
            const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
            return {label:el.innerText.slice(0,50),visible:!!el.closest('#record-dialog')&&el.contains(hit)};
          });
          assert.ok(focused.visible,engine+' '+height+'px · hidden focus on '+focused.label);
        }
      }
    }
    await goto('inventory?compare=ghcn_daily,usgs_streamflow');
    const compare=page.locator('#compare-periods');await compare.waitFor();
    assert.equal(await compare.locator('.period-track').count(),0);
    assert.match(await compare.innerText(),/Choose a station in each dataset/);
    const inputs=page.locator('#compare-lineage details');
    assert.equal(await inputs.evaluate(el=>el.open),false);
    await inputs.locator('summary').click();
    assert.match(await inputs.innerText(),/ghcn_daily \/ usgs_streamflow/);
    await checkPage(page);
    await goto('about');await page.locator('#about').waitFor();await checkPage(page);
    const shared={schema:'climate-inventory-project/1',hazard:'precipitation',measurement:'daily-rain',
      query:{mode:'point',lat:38.9,lon:-77.04,radiusKm:100,start:'2020-07-01',end:'2020-07-03'}};
    await page.goto('about:blank'); // First open a shared link cold, then change projects in the same tab.
    for(const [mode,id,target] of [['automatic','stage_iv','sc-overview'],['explicit','ghcn_daily','sc-detail']]){
      await goto('site-check?project='+encodeURIComponent(JSON.stringify({...shared,selectedId:id,selectionMode:mode})));
      const region=page.locator('#'+target+':focus');
      await region.waitFor({timeout:5000});
      const y=(await region.boundingBox()).y;
      assert.ok(width<=390 ? y>=-1 && y<=24 : y>=72 && y<=110,'Project link scrolled to '+y);
      const heading=page.locator('#'+await region.getAttribute('aria-labelledby'));
      assert.ok(await heading.isVisible());
      const marker=await heading.evaluate(el=>getComputedStyle(el,'::before').borderInlineStartWidth);
      assert.ok(parseFloat(marker)>=3 || await region.evaluate(el=>parseFloat(getComputedStyle(el).outlineWidth)>=3),'Missing focus marker');
      assert.equal(await first.inputValue(),'daily-rain');
      assert.equal(await page.locator('#sc-detail h2').innerText(),byId.get(id).product_name);
      assert.equal(await page.locator('#sc-detail').getAttribute('aria-labelledby'),'sc-detail-title');
      assert.equal(await page.locator('#sc-start').inputValue(),shared.query.start);
      await checkPage(page);
    }
    await btn('Edit site or dates').click();
    const jump=btn('View results');
    assert.ok(await jump.isVisible());
    await jump.click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-overview');
    await page.locator('.sc-project-tools > summary').click();
    const file=page.locator('#sc-project-file');
    await file.evaluate(input=>input.addEventListener('change',()=>{
      input.files[0].text=async()=>{throw new DOMException('Read failed','NotReadableError');};
    },{capture:true,once:true}));
    await file.setInputFiles({name:'unreadable.json',mimeType:'application/json',buffer:Buffer.from('{}')});
    const message=page.locator('.sc-project-message');
    assert.match(await message.innerText(),/Select a local copy.*current project is unchanged/);
    assert.equal(await file.inputValue(),'');
    assert.equal(await page.locator('#sc-detail-title').innerText(),byId.get('ghcn_daily').product_name);
    assert.equal(await page.locator('#sc-start').inputValue(),shared.query.start);
    await page.locator('#sc-lat').fill('39');
    assert.ok(await jump.isHidden());
    assert.deepEqual(errors,[]);
    console.log(engine,width+'px · 26 measurement choices, 72 cards, notes and validation passed');
  }finally{await page.close();}
}
(async()=>{
 const browser=await ({chromium,firefox,webkit})[engine].launch();
 try{for(const width of [1366,390,320])await review(browser,width);}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
