const assert=require('node:assert/strict');
const guide=require('../data/cases/guide.json');

// Serve the shell once, then work entirely offline. A case preview must leave the live site alone.
module.exports=async function guidedCases(browser,base,download){
  const context=await browser.newContext({viewport:{width:375,height:850},reducedMotion:'reduce'});
  try{
    const page=await context.newPage(),errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==new URL(base).origin)external.push(r.url());});
    const button=name=>page.getByRole('button',{name,exact:true});
    const study=id=>page.locator('[data-case-id="'+id+'"]');
    await page.goto(new URL('#site-check?case=battery',base).href);
    await page.locator('#sc-cases[open]').waitFor();
    await context.setOffline(true);
    assert.equal(await study('battery').getAttribute('aria-pressed'),'true');
    async function cancelCase(){
      await study('ahr').click();
      assert.equal(new URL(page.url()).hash,'#site-check?case=ahr');
      page.once('dialog',dialog=>dialog.dismiss());
      await button('Open case project').click();
      await page.getByText('Current project retained.',{exact:true}).waitFor();
      assert.equal(await page.locator('.sc-kept-item').count(),0);
    }
    // Checking a site clears draft warnings. Keep protecting the user's inputs even before they keep a result.
    const run=page.locator('#sc-run'),start=page.locator('#sc-start');
    await start.fill('2020-07-02');
    await run.click();
    await cancelCase();
    assert.equal(await start.inputValue(),'2020-07-02');
    const draft=page.locator('#sc-lat');
    await draft.fill('45.25');
    await cancelCase();
    assert.equal(await draft.inputValue(),'45.25');
    await run.click();
    await run.click();
    await cancelCase();
    assert.equal(await draft.inputValue(),'45.25');
    await page.locator('#sc-mode').selectOption('area');
    await page.locator('#sc-area-method').selectOption('rectangle');
    await button('Use rectangle').click();
    await run.click();
    await page.locator('#sc-run:not([aria-busy])').waitFor();
    await page.locator('.sc-project-tools > summary').click();
    const currentQuery=async()=>JSON.parse(await download(page,'Download project file')).query;
    const area=await currentQuery();
    assert.equal(area.mode,'area');
    await cancelCase();
    assert.deepEqual(await currentQuery(),area);
    page.once('dialog',dialog=>dialog.accept());
    for(const item of guide){
      const expected=require('../data/cases/'+item.id+'.json');
      await study(item.id).click();
      assert.equal(new URL(page.url()).hash,'#site-check?case='+item.id);
      const cursor=page.getByRole('slider',{name:'Inspect '+item.title+' plot by date'+(item.id==='battery'?' and time':''),exact:true}),data=page.locator('.sc-plot-readout');
      assert.equal(await cursor.getAttribute('max'),String(({ahr:7,battery:480,houston:7,salina:30,nairobi:5})[item.id]-1));
      await cursor.press('Home');
      if(item.id==='houston')assert.match(await data.textContent(),/25 Aug.*missing/);
      if(item.id==='battery'){
        const url=new URL(await page.getByRole('link',{name:/NOAA high\/low data/}).getAttribute('href'));
        assert.equal(url.searchParams.get('product'),'high_low');
        assert.equal(url.searchParams.get('station'),'8518750');
        assert.equal(url.searchParams.get('datum'),'MLLW');
        assert.match(await page.locator('.sc-plot-note').innerText(),/4\.280 m.*01:12 UTC.*4\.284 m.*01:24 UTC/);
      }
      if(item.id==='salina')assert.match(await data.textContent(),/1 Jun.*−1.173/);
      await cursor.press('End');
      if(item.id==='salina')assert.match(await data.textContent(),/30 Jun.*−2.014/);
      if(item.id==='nairobi')assert.match(await data.textContent(),/5 Jun.*0.004/);
      const csv=(await download(page,'Download plot CSV')).trim().split(/\r?\n/);
      assert.equal(csv.length,Number(await cursor.getAttribute('max'))+2);
      assert(csv[1].includes(expected.query.start)&&csv.at(-1).includes(expected.query.end));
      await page.getByText('How to reproduce this plot',{exact:true}).click();
      assert((await page.locator('.sc-case-how li').count())>=3);
      await page.getByText('Show interpretation',{exact:true}).click();
      assert((await page.locator('.sc-case-answer').innerText()).includes(item.answer));
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const raw=JSON.parse(await download(page,'Download case JSON'));
      assert.deepEqual(raw,expected);
      await button('Open case project').click();
      await page.locator('.sc-case-review strong').filter({hasText:item.title}).waitFor();
      assert.equal(await page.locator('.sc-kept-item').count(),expected.keptResults.length);
      const top=await page.locator('.sc-case-review').boundingBox();
      assert(top.y>=0&&top.y<425,'Case guidance must be visible after opening');
      if(item.id==='ahr'){
        await page.locator('.sc-kept-item summary').click();
        assert.match(await page.locator('.sc-kept-item').innerText(),/file links listed/i);
      }
      if(item.id==='battery'){
        for(const detail of await page.locator('.sc-kept-item').all()){
          await detail.locator('summary').click();
          assert.match(await detail.innerText(),/NTDE 1983–2001/);
          assert.equal(await detail.getByRole('link',{name:'NOAA station datums'}).getAttribute('href'),item.datumReference.source);
          await detail.locator('summary').click();
        }
      }
      assert.equal(await page.locator('#sc-cases').evaluate(e=>e.open),false);
      const saved=JSON.parse(await download(page,'Save reopenable project'));
      if(item.id==='houston'){
        const {areaSource,...rest}=saved.query,{areaSource:original,...target}=expected.query;
        assert.deepEqual(rest,target);
        assert.equal(areaSource.id,original.id);
        assert.equal(areaSource.reportedGeometrySha256,original.geometrySha256);
        assert.equal(areaSource.footprintVerified,true);
      }else assert.deepEqual(saved.query,expected.query);
      assert.deepEqual(saved.keptResults,expected.keptResults);
      assert.equal(saved.selectedId,expected.selectedId);
      assert.equal(saved.speiWindow,expected.speiWindow);
      assert.equal(saved.measurement,expected.measurement);
      const evidence=JSON.parse(await download(page,'Export screening evidence (JSON)'));
      assert.deepEqual(evidence.keptResults,expected.keptResults);
      assert.equal(evidence.observationPreview,null);
      assert.equal(evidence.speiWindow,expected.speiWindow);
      if(item.id==='salina'){
        await page.locator('[data-hazard-group="flood"]').click();
        await button('View current screening').click();
        assert.match(await page.locator('#sc-overview:focus .sc-overview-heading').innerText(),/Flood & coast/);
        assert.match(await page.locator('.sc-case-review').innerText(),/Salina/);
      }
      await button('Back to case studies').click();
      assert.equal(await study(item.id).getAttribute('aria-pressed'),'true');
    }
    await button('Remove kept result 1').click();
    await study('ahr').click();
    page.once('dialog',dialog=>dialog.dismiss());
    await button('Open case project').click();
    await page.getByText('Current project retained.',{exact:true}).waitFor();
    assert.equal(await page.locator('.sc-kept-item').count(),1);
    assert.match(await page.locator('.sc-kept-item').innerText(),/CHIRPS/);
    assert.equal(JSON.parse(await download(page,'Download case JSON')).keptResults.length,1);
    await study('nairobi').click();
    assert.equal(JSON.parse(await download(page,'Download case JSON')).keptResults.length,2);
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
  }finally{await context.close();}
};
