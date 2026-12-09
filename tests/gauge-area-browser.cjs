const assert=require('node:assert/strict');

module.exports=async function checkGaugeAreas(browser,base,downloadBytes){
  const page=await browser.newPage();
  const gauges=[
    ['USGS-01646500','Potomac',-77.13,38.95,11560],
    ['USGS-01648000','Rock Creek',-77.05,38.98,62.2],
    ['USGS-01649500','Area unavailable',-77.08,38.96,null]
  ];
  const extent=[-77.22,38.85,-76.98,39.01],hole=[-77.16,38.90,-77.14,38.92],island=[-77.32,38.88,-77.30,38.90];
  const ring=([w,s,e,n])=>[[w,s],[e,s],[e,n],[w,n],[w,s]];
  const geometry={type:'MultiPolygon',coordinates:[[ring(extent),ring(hole).reverse()],[ring(island)]]};
  const rad=Math.PI/180;
  const mi2=([w,s,e,n])=>(6371008.8/1609.344)**2*(e-w)*rad*(Math.sin(n*rad)-Math.sin(s*rad));
  const expected=new Intl.NumberFormat('en-US',{maximumSignificantDigits:5}).format(mi2(extent)-mi2(hole)+mi2(island))+' mi²';
  try{
    await page.route('https://api.waterdata.usgs.gov/ogcapi/v1/collections/**',route=>{
      const series=route.request().url().includes('time-series-metadata');
      const features=gauges.map(([id,name,lon,lat,area])=>({type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},
        properties:series?{monitoring_location_id:id,parameter_code:'00060',statistic_id:'00003',begin:'2000-01-01',end:'2025-12-31'}:
          {id,monitoring_location_name:name,site_type:'ST',drainage_area:area,contributing_drainage_area:1}}));
      return route.fulfill({json:{type:'FeatureCollection',features,numberMatched:features.length,numberReturned:features.length,links:[]}});
    });
    for(const location of [{mode:'point',lat:38.96,lon:-77.09,radiusKm:30},{mode:'area',geometry,areaName:'Multipart basin with hole',bufferKm:20}]){
      const project={schema:'climate-inventory-project/1',query:{...location,start:'2020-07-01',end:'2020-07-03'},hazard:'drought',measurement:'daily-flow',selectedId:'usgs_streamflow'};
      await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(project)),base).href);
      await page.getByRole('button',{name:'Find station candidates',exact:true}).click();
      for(const [id,,,,area] of gauges){
        const card=page.locator('[data-station="'+id+'"]');
        await card.waitFor();
        const text=await card.innerText();
        assert(text.includes('Gauge drainage area (USGS) · '+(area===null?'Unavailable':area.toLocaleString('en-US')+' mi²')),text);
        assert.equal(text.includes('Project polygon area (unbuffered)'),location.mode==='area');
        if(location.mode==='area')assert(text.includes(expected),text);
      }
      if(location.mode==='area'){
        await page.locator('[data-station="USGS-01648000"]').click();
        await page.locator('#sc-keep-result').click();
        const saved=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Save reopenable project'})));
        const facts=Object.fromEntries(saved.keptResults[0].facts);
        assert.equal(facts['Gauge drainage area (USGS)'],'62.2 mi²');
        assert.equal(facts['Project polygon area (unbuffered)'],expected);
      }
    }
  }finally{await page.close();}
};
