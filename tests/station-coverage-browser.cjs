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
    await page.route('**/access/services/search/v1/data?*',route=>route.fulfill({json:{count:0,results:[]}}));
    let fileRequests=0;
    const fileRow=['USW90000001',' 38.9000',' -77.0400','   3.0','DC','TEST SITE'.padEnd(30),'   ','   ','     '].join(' ');
    await page.route('**/ghcnd-stations.txt',route=>{
      fileRequests++;
      return fileRequests===1?route.fulfill({status:503,body:'Unavailable'}):route.fulfill({contentType:'text/plain',body:fileRow+'\n'});
    });
    const recover=page.locator('#sc-ghcn-locations');
    for(const location of [area,point]){
      await open('ghcn_daily','precipitation',location,'daily-rain');
      assert.match(await lookup(),/NOAA returned no station records.*coverage remains unresolved/i);
      assert.doesNotMatch(await page.locator('#sc-detail').innerText(),/Provider search complete|No listed station in the search area|Continue when another page/);
      const empty=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
      const c=empty.candidateSearch;
      assert.equal(c.complete,false);assert.equal(c.incomplete,true);
      assert.equal(c.providerSearchComplete,true);assert.equal(c.paginationComplete,true);assert.equal(c.continuation,null);
      assert.equal(c.metadataScreening.emptyDirectory,true);assert.equal(c.searchedRecordsTotal,0);
      assert.equal(empty.availability.ghcn_daily.level,0);
      assert.equal(fileRequests,0);assert.ok(await recover.isVisible());
    }
    const idInput=page.locator('#sc-ghcn-id'),links=page.locator('.sc-field:has(#sc-ghcn-id) a');
    await idInput.fill('US1MDMG0078&token=value');assert.equal(await links.count(),0);
    await idInput.fill('US1MDMG0078');assert.equal(await links.count(),2);
    const known=new URL(await links.first().getAttribute('href'));
    assert.equal(known.origin,'https://www.ncei.noaa.gov');
    assert.equal(known.searchParams.get('stations'),'US1MDMG0078');
    assert.equal(known.searchParams.get('startDate'),'2020-07-01');assert.equal(known.searchParams.get('endDate'),'2020-07-03');
    assert.match(await links.last().getAttribute('href'),/\/all\/US1MDMG0078\.dly$/);
    await page.locator('#sc-keep-result').click();
    const kept=JSON.parse(await download(page,button('Save reopenable project'))).keptResults[0];
    assert.match(Object.fromEntries(kept.facts).Directory,/Coverage unresolved/);
    const html=String(await download(page,button('Download screening brief (HTML)')));
    assert.match(html,/NOAA returned no station records/);assert.match(html,/ghcnd-stations\.txt/);
    assert.doesNotMatch(html,/Completed search|No listed stations to check/);
    assert.match(String(await download(page,button('Download screening results (CSV)'))),/NOAA returned no station records/);
    assert.equal(fileRequests,0);
    await recover.click();
    await page.locator('#sc-detail .sc-error').waitFor();
    assert.match(await stats.textContent(),/coverage remains unresolved/i);
    await recover.click();
    await page.locator('[data-station="USW90000001"]').waitFor();
    assert.equal(fileRequests,2);
    assert.match(await stats.textContent(),/NOAA station file · 1 station.*locations only/i);
    assert.equal(await recover.count(),0);
    const recovered=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    assert.equal(recovered.availability.ghcn_daily.level,0);
    const location=recovered.candidateSearch;
    assert.equal(location.metadataScreening.locationsOnly,true);assert.equal(location.complete,false);
    assert.equal(location.stations[0].periodCheck.state,'unresolved');
    assert.deepEqual(location.stations[0].variables,[]);
    assert.equal(location.requests.length,2);
    assert.match(location.requests[0].url,/search\/v1/);assert.match(location.requests[1].url,/ghcnd-stations\.txt/);
    assert.match(String(await download(page,button('Download station list (CSV)'))),/Locations only · Dates unresolved/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.unroute('**/ghcnd-stations.txt');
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

    // One clipped request, one trace, one reply with a different element.
    let retry=false;
    await page.route('**/access/services/data/v1?*',route=>{
      const params=new URL(route.request().url()).searchParams,STATION=params.get('stations'),DATE=params.get('startDate');
      if(retry && STATION.endsWith('0'))return route.fulfill({status:503,body:'Service unavailable'});
      if(retry && STATION.endsWith('1'))return route.fulfill({json:[]});
      const reading=STATION.endsWith('0')?{PRCP:1}:STATION.endsWith('1')?{PRCP:0,PRCP_ATTRIBUTES:'T,,N'}:{TMAX:5};
      return route.fulfill({json:[{STATION,DATE,...reading}]});
    });
    await open('ghcn_daily','precipitation',{...point,start:'2020-10-30',end:'2020-11-03'},'daily-rain');
    await lookup();
    const compare=button('Compare reporting at up to 3 stations');
    const row=i=>page.locator('[data-station="USW9000000'+i+'"]');
    await compare.click();await page.locator('.sc-loading').waitFor({state:'hidden'});
    assert.match(await row(0).innerText(),/1 day with quantified values · 2020-10-30 to 2020-11-03/);
    assert.match(await row(1).innerText(),/0 days with quantified values · 2020-11-01 to 2020-11-03/);
    assert.match(await row(2).innerText(),/Reporting unresolved/);
    retry=true;
    await compare.click();await page.locator('.sc-loading').waitFor({state:'hidden'});
    for(const i of [0,1,2]){
      assert.match(await row(i).innerText(),/Reporting unresolved/);
      assert.doesNotMatch(await row(i).innerText(),/with quantified values/);
    }
    const afterRetry=JSON.parse(await download(page,button('Export all 3 stations (JSON)')));
    for(const station of afterRetry.candidateSearch.stations){
      const checked=station.checkedReporting.precipitation;
      assert.equal(checked.count,null);
      assert.equal(checked.reason,['HTTP_503','NO_DATA','NO_SCOPED_REPORTS'][Number(station.id.at(-1))]);
    }
    await page.unroute('**/access/services/data/v1?*');

    // A delayed background reply must not overwrite the more recent manual directory.
    for(const empty of [false,true]){
      await open('ghcn_daily','precipitation',point,'daily-rain');
      await page.evaluate(empty=>{
        SiteAccess.discover=async()=>({files:[],complete:true,requests:[]});
        SiteProviders.discover=async(id,query,options)=>{
          const background=options.pageBudget===1;
          if(background&&id==='ghcn_daily')await new Promise(resolve=>{window.finishCheck=resolve;});
          const stations=background===empty?[{id:'USW90000001',name:'Local',lat:38.9,lon:-77.04,distanceKm:0,
            variables:[{key:'PRCP',start:query.start,end:query.end}]}]:[];
          return {stations,complete:true,searchedRecordsTotal:stations.length,requests:[],notes:[]};
        };
      },empty);
      await page.locator('#sc-check-availability').click();
      await page.waitForFunction(()=>!!window.finishCheck);
      await lookup();
      await page.evaluate(()=>window.finishCheck());
      await page.waitForFunction(()=>document.querySelector('#sc-check-availability')?.textContent==='Check local availability');
      const screen=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
      assert.equal(screen.availability.ghcn_daily.level,empty?0:2);
      assert.deepEqual(screen.availability.ghcn_daily.coverage,screen.candidateSearch.metadataScreening);
    }

    await open('nrcs_snotel_daily_swe','snow',{mode:'point',lat:45.04315,lon:-116.13253,radiusKm:1,start:'1983-04-01',end:'1983-04-02'});
    await page.locator('#sc-access-option-stationTriplet').waitFor();
    assert.match(await page.locator('#sc-detail').innerText(),/1 station within your search radius · 0 station operating periods/);
    assert.match(await page.locator('#sc-detail').innerText(),/370:ID:SNTL/);
    assert(await page.locator('#sc-prepare-access').isDisabled());
    const snow=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    assert.equal(snow.candidateSearch.metadataScreening.outsidePeriod,1);
    // Real NRCS metadata. WTEQ readings exist at Bevans Cabin before its listed operating period.
    await open('nrcs_snotel_daily_swe','snow',{mode:'point',lat:40.46182,lon:-112.25233,radiusKm:1,start:'2012-09-28',end:'2012-09-30'},'measured-swe');
    const stationSelect=page.locator('#sc-access-option-stationTriplet');
    await stationSelect.selectOption('1214:UT:SNTL');
    assert(await page.locator('#sc-prepare-access').isEnabled());
    assert.match(await page.locator('#sc-detail').innerText(),/Station dates and daily WTEQ dates disagree for 1 site/);
    const conflict=JSON.parse(await download(page,button('Export screening evidence (JSON)')));
    const dates=conflict.candidateSearch.metadataScreening;
    assert.deepEqual([dates.matching,dates.unresolved,dates.outsidePeriod],[0,1,0]);
    assert.equal(dates.wteqConflicts[0].wteqPeriod.start,'2012-05-09');
    assert.equal(dates.wteqConflicts[0].start,'2012-10-01');
    assert.match(dates.wteqSource.sourceUrl,/returnStationElements=true/);
    assert(conflict.shortlist.includes('nrcs_snotel_daily_swe'));
    assert.match(String(await download(page,button('Download screening brief (HTML)'))),/daily WTEQ dates disagree/);
    await page.locator('#sc-prepare-access').click();
    assert.match(await page.locator('#sc-detail').innerText(),/Coverage remains unresolved/);
    const steps=String(await download(page,button('Save these steps')));
    assert.match(steps,/Coverage remains unresolved/);
    assert.match(steps,/station operating dates \(2012-10-01 to open\).*daily WTEQ period \(2012-05-09 to open\)/);
    assert.match(steps,/returnStationElements=true/);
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
