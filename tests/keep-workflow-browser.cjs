// Exercise selection changes with the bundled example and isolated provider responses.
const assert=require('node:assert/strict');
const battery=require('../data/examples.json').examples.find(e=>e.id==='battery-sandy');

module.exports=async function keepWorkflow(browser,base,downloadBytes){
  const ctx=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'});
  try{
    const page=await ctx.newPage(),errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    await ctx.route(/^https?:/,route=>{
      const url=new URL(route.request().url());
      if(url.origin===new URL(base).origin)return route.continue();
      if(url.hostname!=='api.tidesandcurrents.noaa.gov'||!url.pathname.endsWith('/datagetter'))return route.abort();
      const {station,product,datum}=Object.fromEntries(url.searchParams);
      requests.push([station,product,datum]);
      const data=product==='hourly_height'?[{t:'2012-10-29 00:00',v:'1.25',f:'1,1'}]:
        [{t:'2012-10-29 00:00',v:'1.5',q:'p',f:'1,1,1,1'},{t:'2012-10-29 00:06',v:'1.7',q:'p',f:'12,0,0,0'},
          {t:'2012-10-29 00:12',v:'1.3',f:'1,0,0,0'}];
      return route.fulfill({json:{metadata:{id:station},data}});
    });
    const loc=s=>page.locator(s),btn=name=>page.getByRole('button',{name,exact:true});
    const datum=loc('#sc-coops-datum'),product=loc('#sc-coops-product'),save=loc('#sc-keep-result');
    const count=n=>page.getByRole('heading',{name:'Kept results ('+n+')',exact:true}).waitFor();
    const keep=async n=>{await save.click();await count(n);};
    const report=async()=>JSON.parse(await downloadBytes(page,btn('Export screening evidence (JSON)')));
    const open=async()=>{
      await page.goto('about:blank');
      await page.goto(new URL('#site-check',base).href);
    };
    await open();
    await btn('CO-OPS water level').click();
    assert.equal(await loc('.sc-sample #sc-keep-result').innerText(),'Keep observation preview');
    assert.match(await loc('.sc-sample .sc-data-table').textContent(),/Data flags: 1,0,0,0 \(inferred water level\)/);
    await keep(1);
    await datum.selectOption('MLLW');
    assert.equal(await loc('.sc-sample').count(),0);
    assert.ok(await save.isDisabled());
    assert.match(await loc('#sc-preview-needed').innerText(),/No preview loaded.*8518750.*MLLW/);
    await loc('#sc-keep-directory').click();await count(2);
    await btn('Go to retrieval').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-coops-retrieve');
    await loc('#sc-coops-retrieve').click();
    const rows=loc('.sc-sample .sc-data-table tbody tr');
    assert.match(await rows.first().textContent(),/1,1,1,1.*1 one-second sample outside the 3-sigma band.*flat.*rate of change.*expected height/);
    assert.match(await rows.nth(1).textContent(),/12 one-second samples/);
    assert.doesNotMatch(await rows.nth(2).textContent(),/inferred|3-sigma/);
    await keep(3);
    const items=(await report()).keptResults;
    assert.deepEqual(items.map(i=>i.kind),['Saved observation example','Station directory','Station observations']);
    assert.equal(Object.fromEntries(items[0].facts).Datum,'MSL');
    assert.equal(Object.fromEntries(items[1].facts)['Requested datum'],'MLLW');
    assert(!items[1].observations);
    assert.equal(items[2].observations.window.datum,'MLLW');
    assert.equal(items[2].observations.flags[0].dataFlags,'1,1,1,1');
    await loc('#sc-compare-now').click();
    await loc('#sc-result-a').selectOption('0');
    await loc('#sc-comparison input[type=range]').press('Home');
    assert.match(await loc('#sc-comparison .kc-flags').textContent(),/1,1,1,1.*3-sigma/);
    await loc('#sc-compare-kept').click();
    await product.selectOption('hourly_height');
    assert.ok(await save.isDisabled());assert.equal(await datum.inputValue(),'MLLW');
    await loc('#sc-coops-retrieve').click();
    assert.match(await rows.first().textContent(),/1,1.*inferred water level.*expected height limit exceeded/);
    assert.deepEqual(requests,[['8518750','water_level','MLLW'],['8518750','hourly_height','MLLW']]);

    // Switching product used to choose the top-ranked station, losing the requested datum.
    await btn('CO-OPS water level').click();
    await page.evaluate(station=>{
      const stations=[station,...['8518751','8518752'].map((id,i)=>{
        const other=structuredClone(station);
        Object.assign(other,{id,name:'Test gauge '+id,lat:station.lat+.01*(i+1),distanceKm:i+2});
        other.coopsAvailability.stationId=id;
        if(i===1)other.coopsAvailability.hourlyPeriods=[];
        return other;
      })];
      SiteProviders.discover=async()=>({stations,complete:true,requests:[],notes:[]});
      SiteProviders.checkCoopsStations=async a=>({stations:a,completed:a.length,total:a.length,complete:true});
    },battery.station);
    await loc('.sc-candidate-drawer > summary').click();await btn('Start a fresh station lookup').click();
    for(const id of ['8518751','8518752']){
      await product.selectOption('water_level');
      await loc('.sc-station-row').filter({hasText:id}).click();
      await datum.selectOption('MLLW');await product.selectOption('hourly_height');
      assert.equal(await loc('.sc-selected-station > strong').first().textContent(),'Test gauge '+id);
      assert.equal(await datum.inputValue(),'MLLW');
      assert.equal(await loc('#sc-coops-retrieve').count(),id==='8518751'?1:0);
    }

    await open();
    const doc={schema:'climate-inventory-project/1',hazard:'precipitation',selectedId:'mrms_multisensor_qpe',
      query:{mode:'point',lat:29.776,lon:-95.397,radiusKm:25,start:'2022-01-01',end:'2022-01-03'}};
    await loc('#sc-project-file').setInputFiles({name:'mrms.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
    const field=loc('#sc-access-option-mrmsField'),selected=[];
    for(const pass of [1,2]){
      const key='CONUS/MultiSensor_QPE_01H_Pass'+pass+'_00.00/';
      await field.selectOption(key);selected.push(key);await keep(pass);
    }
    await loc('#sc-prepare-access').click();await keep(3);
    const mrms=(await report()).keptResults;
    assert.deepEqual(mrms.map(i=>i.kind),['Catalog screening','Catalog screening','Prepared request']);
    const facts=mrms.map(i=>Object.fromEntries(i.facts));
    assert.deepEqual(facts.map(f=>JSON.parse(f['Access options']).mrmsField),[...selected,selected[1]]);
    for(const f of facts.slice(0,2))assert.equal(f['Request preparation'],'Request not prepared');

    await open();await btn('GHCN-Daily').click();
    await page.evaluate(()=>{
      const station=InventoryApp.data.examples.examples.find(e=>e.productId==='ghcn_daily').station;
      SiteProviders.discover=async()=>({stations:[station],requests:[],complete:true});
    });
    await page.route('**/access/services/data/v1?*',route=>route.fulfill({json:[{
      STATION:'USW00013743',DATE:'2020-07-01',PRCP:0,PRCP_ATTRIBUTES:'H,,X',MDPR:6,DAPR:2,MDPR_ATTRIBUTES:',X,N'
    }]}));
    await loc('.sc-candidate-drawer > summary').click();await btn('Start a fresh station lookup').click();
    await btn('Retrieve 3-day preview').click();await btn('Daily precipitation').click();
    assert.match(await rows.first().textContent(),/Measurement flag: H.*unquantified precipitation.*MDPR total flags: QC flag: X/);

    await open();await btn('CO-OPS water level').click();
    await page.evaluate(()=>Object.defineProperty(window.crypto,'subtle',{value:undefined}));
    await keep(1);
    assert.match(await loc('#sc-keep-status').textContent(),/Summary only.*SHA-256.*HTTPS.*localhost/);
    const [summary]=(await report()).keptResults;
    assert(!summary.observations&&!summary.observationsSha256);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
};
