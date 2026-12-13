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
    const draft=page.locator('#sc-lat');
    await draft.fill('45.25');
    await study('ahr').click();
    assert.equal(new URL(page.url()).hash,'#site-check?case=ahr');
    page.once('dialog',dialog=>dialog.dismiss());
    await button('Open case project').click();
    await page.getByText('Current project retained.',{exact:true}).waitFor();
    assert.equal(await draft.inputValue(),'45.25');
    page.once('dialog',dialog=>dialog.accept());
    for(const item of guide){
      const expected=require('../data/cases/'+item.id+'.json');
      await study(item.id).click();
      await page.getByText('Show interpretation',{exact:true}).click();
      assert((await page.locator('.sc-case-answer').innerText()).includes(item.answer));
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const raw=JSON.parse(await download(page,'Download case JSON'));
      assert.deepEqual(raw,expected);
      await button('Open case project').click();
      await page.locator('.sc-case-review').waitFor();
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
      assert.deepEqual(saved.query,expected.query);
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
