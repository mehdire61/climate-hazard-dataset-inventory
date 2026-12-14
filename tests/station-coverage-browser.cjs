// Synthetic, non-Houston metadata exercises the complete directory UI without live services.
const assert=require('node:assert/strict');
module.exports=async function checkStationCoverage(browser,base,download){
  const page=await browser.newPage({viewport:{width:375,height:800},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const open=async(selectedId,hazard,location,measurement='')=>{
    await page.goto('about:blank');
    const query={start:'2020-07-01',end:'2020-07-03',...location};
    const project={schema:'climate-inventory-project/1',query,hazard,measurement,selectedId};
    await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(project)),base).href);
    await page.locator('#sc-run').waitFor();
  };
  const stats=page.locator('.sc-station-totals strong');
  const lookup=async()=>{
    await button('Find station candidates').click();
    await page.locator('.sc-loading').waitFor({state:'hidden'});
    await stats.waitFor();return stats.textContent();
  };
  const point={mode:'point',lat:38.90,lon:-77.04,radiusKm:5};
  const area={mode:'area',areaName:'Synthetic polygon',bufferKm:0,
    geometry:{type:'Polygon',coordinates:[[[-77.09,38.88],[-77,38.88],[-77,38.93],[-77.09,38.93],[-77.09,38.88]]]}};
  let pageNumber=0,weatherError=false;
  try{
    await page.route('**/ogcapi/v1/collections/**',route=>{
      const url=new URL(route.request().url()),series=url.pathname.includes('time-series-metadata');
      const n=Number(url.searchParams.get('cursor')||0);
      if(series)pageNumber=n;
      const gauges=[['USGS-90010001',38.90],['USGS-90010002',38.91],['USGS-90010003',38.94]];
      const features=gauges.filter(([id],i)=>series?(n===0||i===1):url.searchParams.get('filter').includes(id)).map(([id,lat])=>({
        geometry:{type:'Point',coordinates:[-77.04,lat]},properties:series?{monitoring_location_id:id,parameter_code:'00060',
          statistic_id:'00003',id:id+'-'+n,begin:'1996-01-01',end:n===5||lat===38.94?'2020-07-02':'2009-12-31'}:{id,monitoring_location_name:'Test '+id}
      }));
      url.searchParams.set('cursor',n+1);
      const links=series&&n<5?[{rel:'next',href:url.href}]:[];
      return route.fulfill({json:{type:'FeatureCollection',features,links}});
    });
    await open('usgs_streamflow','drought',area,'daily-flow');
    assert.match(await lookup(),/Partial search · 2 stations inside your boundary · Record coverage unresolved/);
    assert.equal(pageNumber,4);
    await button('Continue search').click();
    await page.locator('.sc-loading').waitFor({state:'hidden'});
    assert.equal(pageNumber,5);
    assert.equal(await stats.textContent(),'2 stations inside your boundary · 1 station with overlapping daily discharge dates.');
    assert.equal(await page.locator('.sc-station-row').count(),2);
    assert.equal(await page.locator('.sc-station-row').first().getAttribute('data-station'),'USGS-90010002');
    await page.locator('[data-station="USGS-90010001"]').click();
    assert(await button('No overlapping preview window').isDisabled());
    assert.equal(await page.locator('#sc-station-project-data').count(),0);
    await page.locator('#sc-station-search').fill('90010001');
    const {candidateSearch:c}=JSON.parse(await download(page,button('Export all 2 stations (JSON)')));
    assert.equal(c.metadataScreening.matching,1);assert.equal(c.metadataScreening.outsidePeriod,1);
    assert.equal(c.stations.length,2);assert.equal(c.stations.find(s=>s.id==='USGS-90010002').seriesMetadata.length,6);
    assert.equal(c.stations.find(s=>s.id==='USGS-90010001').periodCheck.state,'outside_period');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);

    await page.route('**/access/services/search/v1/data?*',route=>{
      if(weatherError)return route.fulfill({status:503,body:'Service unavailable'});
      const results=['PRCP','PRCP','TMAX'].map((id,i)=>({id:'record-'+i,location:{coordinates:[-77.04,38.9]},
        stations:[{id:'USW9000000'+i,name:'Test station '+i,dataTypes:[{id,startDate:'1980-01-01',endDate:i===2?'2023-06-30':'2005-12-31'}]}]}));
      return route.fulfill({json:{count:results.length,results}});
    });
    await open('ghcn_daily','precipitation',point,'daily-rain');
    assert.equal(await lookup(),'3 stations within your search radius · 0 matching precipitation records for your dates.');
    assert.equal(await page.locator('.sc-station-row').count(),3);
    assert.equal(await button('Compare reporting at up to 3 stations').count(),0);
    const report=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    assert.equal(report.availability.ghcn_daily.level,-1);
    assert.deepEqual([report.candidateSearch.metadataScreening.outsidePeriod,report.candidateSearch.metadataScreening.unlisted],[2,1]);
    weatherError=true;
    await button('Start a fresh station lookup').click();
    await page.locator('#sc-detail .sc-error').waitFor();
    assert.match(await stats.textContent(),/unresolved/);
    assert.doesNotMatch(await stats.textContent(),/0 matching/);
    assert.doesNotMatch(await page.locator('[data-overview-product="ghcn_daily"]').innerText(),/0 matching/);
    const failed=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    assert.equal(failed.availability.ghcn_daily.level,0);
    assert.equal(failed.candidateSearch.metadataScreening.complete,false);

    await page.unroute('**/access/services/search/v1/data?*');
    await page.route('**/access/services/search/v1/data?*',route=>{
      const results=['2020-01-01','2020-11-01','2020-11-01'].map((startDate,i)=>({
        id:'element-'+i,location:{coordinates:[-77.04,38.9]},stations:[{id:'USW9000000'+i,name:'Location '+i,dataTypes:[
          {id:'TMAX',startDate:'2010-01-01',endDate:'2020-12-31'},{id:'PRCP',startDate,endDate:'2020-12-31'}]}]}));
      return route.fulfill({json:{count:results.length,results}});
    });
    await open('ghcn_daily','precipitation',{...point,start:'2020-01-01',end:'2020-12-31'},'daily-rain');
    assert.match(await lookup(),/3 stations with overlapping precipitation dates/);
    assert.equal(await button('Compare reporting at up to 3 stations').count(),0);
    await page.locator('[data-station="USW90000001"]').click();
    assert.match(await page.locator('.sc-selected-station').innerText(),/Preview · 2020-11-01/);

    await open('nrcs_snotel_daily_swe','snow',{mode:'point',lat:45.04315,lon:-116.13253,radiusKm:1,start:'1983-04-01',end:'1983-04-02'});
    await page.locator('#sc-access-option-stationTriplet').waitFor();
    assert.match(await page.locator('#sc-detail').innerText(),/1 station within your search radius · 0 station operating periods/);
    assert.match(await page.locator('#sc-detail').innerText(),/370:ID:SNTL/);
    assert(await page.locator('#sc-prepare-access').isDisabled());
    const snow=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    assert.equal(snow.candidateSearch.metadataScreening.outsidePeriod,1);
    await open('grdc_discharge','flood',point);
    const csv='station_no;station_name;station_latitude;station_longitude;d_start;d_end\n007;Test;38.9;-77.04;1981;2004\n008;Test B;38.91;-77.03;1940;1970';
    await page.locator('#sc-grdc-file').setInputFiles({name:'test.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    await page.locator('.sc-grdc-station').first().waitFor();
    assert.match(await page.locator('#sc-detail').innerText(),/2 stations within your search radius · 0 matching discharge records for your years/);
    const river=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    assert.equal(river.candidateSearch.metadataScreening.outsidePeriod,2);
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
};
