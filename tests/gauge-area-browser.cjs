const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

module.exports=async function checkGaugeAreas(browser,base,downloadBytes){
  const page=await browser.newPage();
  // Synthetic pairs distinguish missing, different and zero contributing areas.
  const gauges=[
    ['USGS-01646500','Potomac',-77.13,38.95,11560,null],
    ['USGS-01648000','Rock Creek',-77.05,38.98,62.2,47.4],
    ['USGS-01649500','Area unavailable',-77.08,38.96,null,0]
  ];
  // Exceed the 50-location metadata budget while retaining all series candidates.
  const candidates=gauges.concat(Array.from({length:48},(_,i)=>['USGS-'+(90000000+i),'Test gauge '+i,-77.19,38.89,23.4,1]));
  const extent=[-77.22,38.85,-76.98,39.01],hole=[-77.16,38.90,-77.14,38.92],island=[-77.32,38.88,-77.30,38.90];
  const ring=([w,s,e,n])=>[[w,s],[e,s],[e,n],[w,n],[w,s]];
  const geometry={type:'MultiPolygon',coordinates:[[ring(extent),ring(hole).reverse()],[ring(island)]]};
  const rad=Math.PI/180;
  const mi2=([w,s,e,n])=>(6371008.8/1609.344)**2*(e-w)*rad*(Math.sin(n*rad)-Math.sin(s*rad));
  const expected=new Intl.NumberFormat('en-US',{maximumSignificantDigits:5}).format(mi2(extent)-mi2(hole)+mi2(island))+' mi²';
  const metric=new Intl.NumberFormat('en-US',{maximumSignificantDigits:3}).format((mi2(extent)-mi2(hole)+mi2(island))*1.609344**2)+' km²';
  try{
    await page.route('https://api.waterdata.usgs.gov/ogcapi/v1/collections/**',route=>{
      const url=new URL(route.request().url()),series=url.pathname.includes('time-series-metadata');
      const requested=series?candidates:candidates.filter(([id])=>url.searchParams.get('filter').includes(id));
      const features=requested.map(([id,name,lon,lat,area,contributing])=>({type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},
        properties:series?{monitoring_location_id:id,parameter_code:'00060',statistic_id:'00003',begin:'2000-01-01',end:'2025-12-31'}:
          {id,monitoring_location_name:name,site_type:'ST',drainage_area:area,contributing_drainage_area:contributing,time_zone_abbreviation:'EST'}}));
      return route.fulfill({json:{type:'FeatureCollection',features,numberMatched:features.length,numberReturned:features.length,links:[]}});
    });
    for(const location of [{mode:'point',lat:38.96,lon:-77.09,radiusKm:30},{mode:'area',geometry,areaName:'Multipart basin with hole',bufferKm:20}]){
      const project={schema:'climate-inventory-project/1',query:{...location,start:'2020-07-01',end:'2020-07-03'},hazard:'drought',measurement:'daily-flow',selectedId:'usgs_streamflow'};
      await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(project)),base).href);
      await page.getByRole('button',{name:'Find station candidates',exact:true}).click();
      for(const [id,,,,area,contributing] of gauges){
        const card=page.locator('[data-station="'+id+'"]');
        await card.waitFor();
        const text=await card.innerText();
        assert(text.includes('Gauge drainage area (USGS) · '+(area===null?'Unavailable':area.toLocaleString('en-US')+' mi²')),text);
        assert(text.includes('Contributing area (USGS) · '+(contributing===null?'Unavailable':contributing+' mi²')),text);
        assert.equal(text.includes('Project polygon area (unbuffered)'),location.mode==='area');
        assert.equal(text.includes('Gauge drainage area / unbuffered polygon area'),location.mode==='area'&&area!==null);
        assert(text.includes('USGS station time zone · EST'));
        if(location.mode==='area')assert(text.includes(expected+' ('+metric+')'),text);
      }
      const selected=page.locator('.sc-selected-station dl');
      await page.locator('[data-station="USGS-01649500"]').click();
      assert((await selected.innerText()).includes('Unavailable'));
      assert((await selected.innerText()).includes('0 mi² (0 km²)'));
      assert.equal((await selected.innerText()).includes(expected),location.mode==='area');
      if(location.mode==='area'){
        await page.locator('[data-station="USGS-01648000"]').click();
        for(const display of ['62.2 mi² (161 km²)','47.4 mi² (123 km²)',expected+' ('+metric+')']){
          assert((await selected.innerText()).includes(display));
        }
        const csv=await downloadBytes(page,page.getByRole('button',{name:'Download station list (CSV)'}));
        const parser='import csv,io,json,sys; print(json.dumps(list(csv.reader(io.TextIOWrapper(sys.stdin.buffer,encoding="utf-8-sig",newline="")))))';
        const [header,...rows]=JSON.parse(execFileSync('python',['-c',parser],{input:csv}));
        assert.equal(header[13],'Drainage area (mi²)');
        assert.equal(header[30],'Inventory build');
        assert.equal(header[31],'Contributing drainage area (mi²)');
        const {stations}=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Export all 51 stations (JSON)'}))).candidateSearch;
        for(const [id,,,,area,contributing] of gauges){
          const row=rows.find(r=>r[0]===id), station=stations.find(s=>s.id===id);
          assert.deepEqual([row[13],row[31]],[String(area??''),String(contributing??'')]);
          assert.deepEqual([station.drainageArea,station.contributingDrainageArea],[area,contributing]);
        }
        await page.locator('#sc-keep-result').click();
        const saved=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Save reopenable project'})));
        const facts=Object.fromEntries(saved.keptResults[0].facts);
        assert.equal(facts['Gauge drainage area (USGS)'],'62.2 mi²');
        assert.equal(facts['Project polygon area (unbuffered)'],expected);
        assert.equal(facts['Contributing area (USGS)'],'47.4 mi²');
        const ratio=62.2/(mi2(extent)-mi2(hole)+mi2(island));
        assert.equal(facts['Gauge drainage area / unbuffered polygon area'],ratio.toLocaleString('en-US',{maximumSignificantDigits:4})+'×');
        assert.match(facts['Area ratio limitation'],/cannot establish watershed overlap or scale discharge/);
        assert(saved.keptResults[0].sources.some(url=>url.includes('/monitoring-locations/items/'+facts['Station ID']+'?f=json')));
        assert.equal(facts['USGS station time zone'],'EST');
        await page.locator('#sc-station-next').click();
        await page.locator('#sc-station-next').click();
        const last=page.locator('[data-station="USGS-90000047"]');
        await last.click();
        assert.match(await last.innerText(),/Gauge drainage area \(USGS\) · Not loaded yet/);
        assert.match(await last.innerText(),/Contributing area \(USGS\) · Not loaded yet/);
        assert((await selected.innerText()).includes('Not loaded yet'));
        assert((await selected.innerText()).includes(expected));
        await page.locator('#sc-station-search').fill('USGS-90000047');
        assert.match(await page.locator('#sc-station-page-status').innerText(),/^1 match ·/);
        await page.locator('#sc-station-details').click();
        await last.getByText(/23\.4 mi²/).waitFor();
        assert((await selected.innerText()).includes('23.4 mi² (60.6 km²)'));
        assert((await selected.innerText()).includes('1 mi² (2.59 km²)'));
        const brief=(await downloadBytes(page,page.getByRole('button',{name:'Download screening brief (HTML)'}))).toString();
        assert(brief.includes('1 mi² (2.59 km²)'));
        await page.reload();
        await page.locator('#sc-project-file').setInputFiles({name:'gauge.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
        await page.getByRole('heading',{name:'Kept results (1)'}).waitFor();
        await page.locator('.sc-kept-item summary').click();
        const displayed=await page.locator('.sc-kept-item').innerText();
        for(const text of ['62.2 mi² (161 km²)','47.4 mi² (123 km²)',expected+' ('+metric+')'])assert(displayed.includes(text),text);
        const reopened=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Save reopenable project'})));
        assert.deepEqual(reopened.keptResults,saved.keptResults);
      }
    }
  }finally{await page.close();}
};
