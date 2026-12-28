const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');

module.exports = async function checkReviewWorkflows(context,address,downloadBytes) {
  const page=await context.newPage();
  const openRecord=id=>page.goto(new URL('#inventory?record='+id,address).href);
  async function atSite(id) {
    await openRecord(id);
    await page.getByRole('button',{name:'Check this record at a site'}).click();
    await page.waitForFunction(()=>document.activeElement.id==='sc-detail');
  }
  async function openProject(hazard,selectedId,lat,lon,start,end) {
    const project={schema:'climate-inventory-project/1',hazard,selectedId,query:{mode:'point',lat,lon,radiusKm:50,start,end}};
    await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(project)),address).href);
    await page.waitForFunction(date=>document.querySelector('#sc-start')?.value===date,start);
  }
  const screeningExport=name=>downloadBytes(page,page.getByRole('button',{name,exact:true})).then(bytes=>bytes.toString());
  try {
    await page.setViewportSize({width:1180,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto(new URL('#inventory',address).href);
    await page.locator('#group').selectOption('flood');
    await page.locator('#search').fill('OpenET');
    assert.equal(await page.locator('#results .product-card').count(),0);
    const broaden=page.getByRole('button',{name:'Search all hazards for “OpenET”'});
    await broaden.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#group').inputValue(),'');
    assert.equal(await page.locator('#search').inputValue(),'OpenET');
    assert.equal(await page.locator('#search').evaluate(e=>e===document.activeElement),true);
    assert.deepEqual(await page.locator('#results .product-card').evaluateAll(cards=>cards.map(c=>c.dataset.id)),['openet_ensemble_monthly_v2']);
    for(const [term,id] of [['IDF','noaa_atlas14_precip_frequency'],['heat','era5_t2m'],['reservoir','c3s_lake_water_level'],['ET','gleam_v4_2a_actual_evaporation']]) {
      await page.locator('#search').fill(term);
      const matches=await page.locator('#results .product-card').evaluateAll(cards=>cards.map(card=>card.dataset.id));
      assert.ok(matches.includes(id),term);
      if(term==='ET')assert.deepEqual(matches.sort(),['gleam_v4_2a_actual_evaporation','modis_mod16a2gf_actual_et','openet_ensemble_monthly_v2']);
    }
    for(const search of ['NetCDF','NAVD88','NAVD 88','usgs_groundwater_discrete_levels']) {
      await page.locator('#search').fill(search);
      assert.ok(await page.locator('#results .product-card').count(),search);
    }
    for(const [term,ids] of [
      ['rainfall',['lhasa_model','chirps_v2_daily','ghcn_daily','prism_conus_daily_ppt']],
      ['rain gauge',['ghcn_daily','gpcc_monthly_v2025']],['water table',['usgs_groundwater_discrete_levels']],
      ['weather radar',['mrms_radaronly_qpe','mrms_multisensor_qpe','mrms_mesh','stage_iv']]
    ]) {
      await page.locator('#search').fill(term);
      const matches=await page.locator('#results .product-card').evaluateAll(cards=>cards.map(card=>card.dataset.id));
      for(const id of ids)assert.ok(matches.includes(id),term+' / '+id);
      if(term==='rain gauge')assert.ok(!matches.includes('swot_riversp_d'));
    }
    await page.locator('#search').fill('');
    for(const direction of [1,-1]) {
      await page.locator('#sort').selectOption('temporal:'+direction);
      const dates=await page.locator('#results .product-card').evaluateAll(cards=>{
        const rules=window.InventoryApp.data.screening.rules;
        return cards.map(card=>rules[card.dataset.id].time.intervals.map(i=>i.start).filter(Boolean).sort()[0]||'');
      });
      const known=dates.filter(Boolean);
      assert.deepEqual(dates.slice(0,known.length),direction===1?[...known].sort():[...known].sort().reverse());
      assert.equal(dates.at(-1),'');
    }
    await openRecord('mrms_mesh');
    assert.equal(await page.getByRole('dialog').getByText('NOAA_NODD_OPEN_DATA',{exact:true}).count(),1);
    await page.goto(new URL('#inventory?compare=era5_single_level_water_balance,era5_land_water_balance',address).href);
    assert.deepEqual(await page.getByRole('row',{name:/Terms ID/}).locator('td').allTextContents(),['CC-BY-4.0','CC-BY-4.0']);
    assert.equal(await page.locator('#compare-periods .period-line.policy').count(),2);
    assert.ok(await page.locator('#compare-periods .period-shared .period-line').count()>0);
    await page.goto(new URL('#inventory?compare=prism_conus_daily_ppt,daymet_v4r1_daily_prcp,gridmet_daily_precipitation,nldas2_hourly_forcing_precip',address).href);
    assert.match(await page.locator('#compare-periods [data-product="daymet_v4r1_daily_prcp"] > p').innerText(),/1950–1979 covers Puerto Rico only/);
    assert.ok(await page.locator('#compare-periods .period-shared .period-line').count()>0);
    const searches={cmr:0,stac:0};
    await page.route('https://cmr.earthdata.nasa.gov/search/granules.json?**',route=>{
      searches.cmr++;
      const collection=new URL(route.request().url()).searchParams.get('collection_concept_id');
      return route.fulfill({headers:{'CMR-Hits':'1','Access-Control-Expose-Headers':'CMR-Hits'},json:{feed:{entry:[{
        id:'G1-GES_DISC',collection_concept_id:collection,title:'Review granule',time_start:'2020-07-01T00:00:00Z',
        time_end:'2020-07-01T00:30:00Z',links:[{rel:'http://esipfed.org/ns/fedsearch/1.1/data#',href:'https://example.org/review-granule.hdf'}]
      }]}}});
    });
    await page.route('https://stac.eodc.eu/**',route=>{
      searches.stac++;
      return route.fulfill({json:{type:'FeatureCollection',numberMatched:1,links:[],features:[{id:'review-scene',
        collection:'GFM',properties:{datetime:'2020-07-01T01:00:00Z'},bbox:[-78,38,-76,40],assets:{
          ensemble_flood_extent:{href:'https://data.eodc.eu/review-extent.tif',roles:['data']},
          exclusion_mask:{href:'https://data.eodc.eu/review-mask.tif',roles:['data']}
        }}]}});
    });
    const ids=['gpm_imerg_final_v07b','cems_gfm'];
    for(const id of ids) {
      await atSite(id);
      assert.ok((await page.locator('#sc-detail').boundingBox()).y<900);
      await page.locator('#sc-prepare-access').click();
      await page.locator('.sc-file-list a').first().waitFor({state:'attached'});
    }
    const counts={...searches};
    for(const [index,id] of ids.entries()) {
      await atSite(id);
      assert.match(await page.locator('#sc-prepare-access').innerText(),/Start a new file search/);
      assert.ok(await page.locator('.sc-file-list a').count()>index);
    }
    assert.deepEqual(searches,counts);
    await page.locator('#sc-start').fill('2019-01-01');
    await page.locator('#sc-end').fill('2019-01-03');
    await page.locator('#sc-run').click();
    await atSite(ids[0]);
    assert.equal(await page.locator('.sc-file-list').count(),0);
    const l4='smap_l4_surface_rootzone_moisture';
    for(const [lat,lon,start,end,selected] of [
      [46.87,-113.99,'2019-07-01','2019-07-05',l4],
      [48.84,2.34,'2022-08-10','2022-08-20','esa_cci_sm_combined_v09_2'],
      [48.84,2.34,'2020-06-01','2020-06-05',l4]
    ]) {
      await openProject('drought',selected,lat,lon,start,end);
      const csv=await screeningExport('Download screening results (CSV)');
      const html=await screeningExport('Download screening brief (HTML)');
      const row=csv.split(/\r?\n/).find(line=>line.includes(l4));
      assert.ok(row);
      const note=/land-model estimates without contemporaneous SMAP/;
      assert.equal(note.test(row),!start.startsWith('2020'));
      assert.equal(note.test(html),!start.startsWith('2020'));
      if(selected!==l4) {
        const finding=await page.evaluate(markup=>[...new DOMParser().parseFromString(markup,'text/html').querySelectorAll('tr')].find(tr=>tr.textContent.includes('SMAP L4'))?.textContent,html);
        assert.match(finding,note);
      }
    }
    for(const [grid,version,date,expectedFile] of [
      ['4km','1.2','2004-01-15',null],['4km','1.2','2004-02-25','ims2004056_00UTC_4km_v1.2.asc.gz'],
      ['1km','1.3','2014-12-01',null],['1km','1.3','2014-12-03','ims2014337_00UTC_1km_v1.3.asc.gz']
    ]){
      await openProject('snow','ims_snow_ice',46.87,-113.99,date,date);
      await page.locator('#sc-access-option-grid').selectOption(grid);
      await page.locator('#sc-access-option-minorVersion').selectOption(version);
      await page.locator('#sc-prepare-access').click();
      if(expectedFile){
        const script=await screeningExport('Download Python script');
        const dryRun=execFileSync('python',['-B','-X','utf8','-'],{input:script,encoding:'utf8'});
        assert.ok(dryRun.includes('/'+grid+'/'+date.slice(0,4)+'/'+expectedFile));
      }else{
        assert.match(await page.locator('#sc-detail .sc-error').innerText(),/ASCII files/);
        assert.equal(await page.getByRole('button',{name:'Download Python script',exact:true}).count(),0);
      }
    }
    await openProject('snow','ims_snow_ice',46.87,-113.99,'2017-11-03','2017-11-06');
    await page.locator('#sc-access-option-grid').selectOption('4km');
    await page.locator('#sc-access-option-minorVersion').selectOption('by-date');
    await page.locator('#sc-prepare-access').click();
    const skipped=page.locator('#sc-detail .sc-request-gaps');
    assert.match(await skipped.locator('summary').innerText(),/2 dates skipped/);
    await skipped.locator('summary').click();
    assert.deepEqual(await skipped.locator('li strong').allTextContents(),['2017-11-04','2017-11-05']);
    const imsScript=await screeningExport('Download Python script');
    const dryRun=execFileSync('python',['-B','-X','utf8','-'],{input:imsScript,encoding:'utf8'});
    assert.match(dryRun,/ims2017307_00UTC_4km_v1\.3/);
    assert.match(dryRun,/ims2017310_00UTC_4km_v1\.3/);
    assert.doesNotMatch(dryRun,/ims201730[89]_00UTC/);
    await page.getByRole('button',{name:'CO-OPS water level',exact:true}).click();
    const preview=page.locator('.sc-sample');
    const rowDisclosure=preview.locator('details').filter({has:page.locator('summary').filter({hasText:/^Inspect .* returned rows and flags$/})});
    assert.match(await rowDisclosure.locator(':scope > p').textContent(),/six-minute.*verified.*preliminary/i);
    await preview.locator('#sc-coops-product').waitFor();
    await preview.locator('#sc-coops-datum').waitFor();
    await preview.locator('#sc-coops-datum').selectOption('MLLW');
    for(const product of ['water_level','hourly_height']) {
      if(product==='hourly_height')await page.locator('#sc-coops-product').selectOption(product);
      assert.equal(await preview.count(),0);
      const datum=await page.locator('#sc-coops-datum').inputValue();
      if(product==='water_level')assert.equal(datum,'MLLW');
      const html=await screeningExport('Download screening brief (HTML)');
      assert.ok(html.includes('Current selection · '+(product==='water_level'?'Six-minute water levels':'Verified hourly heights')+' · datum '+datum));
      assert.match(html,/Earlier saved preview · 8518750 · 2012-10-29 to 2012-10-30 · Six-minute water levels · datum MSL/);
      assert.doesNotMatch(html,/No observation preview retrieved for this station/);
      const csv=await screeningExport('Download screening results (CSV)');
      assert.match(csv,/Observations returned · 2 days · 8518750 · Six-minute water levels · datum MSL/);
    }
    const hourlyURL='https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?**';
    await page.route(hourlyURL,route=>{
      const request=new URL(route.request().url());
      assert.equal(request.searchParams.get('product'),'hourly_height');
      return route.fulfill({json:{metadata:{id:'8518750'},data:[{t:'2012-10-29 12:00',v:'1.25',s:'0.02',f:'1,0'}]}});
    });
    await page.locator('#sc-coops-retrieve').click();
    await preview.locator('.sc-data-table').waitFor({state:'attached'});
    const flags=preview.locator('details').filter({has:page.locator('summary').filter({hasText:'Inspect 1 returned row and flags'})});
    await flags.locator('summary').click();
    assert.match(await flags.innerText(),/first position.*inferred.*second.*expected height limit/s);
    assert.match(await flags.innerText(),/Data flags: 1,0/);
    assert.doesNotMatch(await flags.innerText(),/preliminary/i);
    await page.unroute(hourlyURL);
    await page.getByRole('button',{name:'CO-OPS water level',exact:true}).click();
    assert.equal(await preview.locator('#sc-coops-product').inputValue(),'water_level');
    assert.equal(await preview.locator('#sc-coops-datum').inputValue(),'MSL');
    await page.setViewportSize({width:390,height:844});
    for(const name of ['View results','Download screening brief (HTML)']) assert.ok((await page.getByRole('button',{name,exact:true}).boundingBox()).height>=44);
    await page.locator('#sc-lat').fill('51.5');
    await page.locator('#sc-lon').fill('-0.12');
    await page.locator('#sc-run').click();
    await page.getByRole('button',{name:/Severe thunderstorms/i}).first().click();
    const brief=await downloadBytes(page,page.getByRole('button',{name:'Download screening brief (HTML)'}));
    assert.match(brief.toString(),/colspan="2">No starting-point datasets identified/);
  } finally {await page.close();}
};
