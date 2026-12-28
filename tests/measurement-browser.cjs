// node tests/measurement-browser.cjs <inventory URL> [chrome|msedge|firefox] [search]
const assert=require('node:assert/strict'),{chromium,firefox}=require('playwright-core');
const [url,engine='chrome',stage]=process.argv.slice(2);
async function read(page,label){
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:label,exact:true}).click()]);
  const chunks=[];for await(const chunk of await file.createReadStream())chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}
const groupFirst={flood:'usgs_streamflow',snow:'modis_snow_mod10a1',drought:'usgs_streamflow',precipitation:'ghcn_daily'};
(async()=>{
  const browser=engine==='firefox'?await firefox.launch():await chromium.launch(engine==='chromium'?{}:{channel:engine});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844}}),errors=[];
    context.on('weberror',e=>errors.push(e.error().message));
    const cases=[
      ['Houston','flood','annual-peak',29.7756,-95.3967,'2017-08-24','2017-08-31',['usgs_streamflow']],
      ['Ahr','flood','design-depth',50.544,7.112,'2021-07-14','2021-07-18',['jrc_glofas_rp100_depth']],
      ['Brundage','snow','measured-swe',45.08,-116.13,'2024-04-01','2024-04-03',['nrcs_snotel_daily_swe']],
      ['Brundage cover','snow','snow-cover',45.08,-116.13,'2024-04-01','2024-04-03',['modis_snow_mod10a1','ims_snow_ice']],
      ['Buffalo snowfall','snow','daily-snowfall',42.94,-78.73,'2022-11-17','2022-11-20',['ghcn_daily']],
      ['Patagonia','snow','measured-swe',-50.34,-72.26,'2021-07-01','2021-07-07',[]],
      ['Patagonia cover','snow','snow-cover',-50.34,-72.26,'2021-07-01','2021-07-07',['modis_snow_mod10a1']],
      ['Nebraska','drought','groundwater',40.81,-96.68,'2020-07-01','2020-07-31',['usgs_groundwater_discrete_levels']],
      ['Germany','drought','groundwater',50.544,7.112,'2021-07-14','2021-07-18',[]],
      ['Potomac flow','drought','daily-flow',38.95,-77.12,'2020-07-01','2020-07-31',['usgs_streamflow']],
      ['California actual ET','drought','actual-et',36.74,-119.78,'2020-07-01','2020-07-31',['gleam_v4_2a_actual_evaporation','openet_ensemble_monthly_v2','modis_mod16a2gf_actual_et']],
      ['Nile storage','drought','storage-anomaly',30.04,31.24,'2020-07-01','2020-07-31',['grace_jpl_mascon_cri_rl063_v04']],
      ['Atlantic storage','drought','storage-anomaly',20,-45,'2020-07-01','2020-07-31',['grace_jpl_mascon_cri_rl063_v04']],
      ['Guam','flood','design-rain',13.46,144.78,'2020-07-01','2020-07-31',[]],
      ['Seattle','precipitation','design-rain',47.61,-122.33,'2020-07-01','2020-07-31',[]],
      ['Toronto','precipitation','design-rain',43.65,-79.38,'2020-07-01','2020-07-31',[]],
      ['Maryland SPEI','drought','spei',39,-77,'2022-07-01','2022-07-31',['spei_gd_v2']],
      ['Nile outage','drought','root-zone',30.0,31.2,'2019-07-01','2019-07-05',['smap_l4_surface_rootzone_moisture']],
      ['Historical Atlantic rainfall','precipitation','subdaily-rain',30,-45,'1960-07-01','1960-07-03',['era5_single_level_water_balance']],
      ['Historical Pacific rainfall','precipitation','subdaily-rain',2,-145,'1999-01-01','1999-01-03',['trmm_3b42_v7','gpm_imerg_final_v07b','era5_single_level_water_balance']]
    ];
    for(const [name,hazard,choice,lat,lon,start,end,expected] of cases){
      // Each project exercises real downloads in its own tab. Chromium limits bursts per frame.
      const page=await context.newPage();
      const q={mode:'point',lat,lon,radiusKm:25,start,end};
      const state={schema:'climate-inventory-project/1',query:q,hazard,selectedId:groupFirst[hazard],selectionMode:'automatic'};
      await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(state)),url).href);
      await page.waitForFunction(([lat,start,hazard])=>+document.querySelector('#sc-lat').value===lat&&document.querySelector('#sc-start').value===start&&document.querySelector('[data-hazard-group="'+hazard+'"]').getAttribute('aria-pressed')==='true',[lat,start,hazard]);
      await page.getByLabel('What do you need to measure?').selectOption(choice);
      if(choice==='spei')await page.locator('#sc-access-option-window').selectOption('90');
      const full=JSON.parse(await read(page,'Export screening evidence (JSON)'));
      assert.equal(full.measurement.id,choice,name);assert.deepEqual(full.query,q,name);
      if(choice==='annual-peak'){
        const peak=new URL(await page.getByRole('link',{name:/Check USGS peak records in search rectangle/}).getAttribute('href'));
        assert.equal(peak.pathname,'/ogcapi/v1/collections/peaks/items');
        assert.equal(peak.searchParams.get('parameter_code'),'00060');
        assert(!peak.searchParams.has('statistic_id')&&!peak.searchParams.has('time'));
        const [w,s,e,n]=peak.searchParams.get('bbox').split(',').map(Number);
        assert(w<q.lon&&q.lon<e&&s<q.lat&&q.lat<n);
        const caution=Object.fromEntries(full.measurement.selectedFacts)['Peak record'];
        assert.match(caution,/can miss gauges with annual peaks/);
        assert((await read(page,'Download screening brief (HTML)')).includes(caution));
      }
      for(const id of expected)assert(full.shortlist.includes(id),name+' misses '+id+' in '+full.shortlist);
      if(!expected.length){assert.equal(full.shortlist.length,0,name);assert.equal(full.selectedProductId,null);assert.equal(full.observationPreview,null);assert(await page.locator('.sc-matrix-empty').isVisible());}
      if(name==='Ahr'){
        assert.equal(full.shortlist[0],'jrc_glofas_rp100_depth');
        await page.locator('#sc-keep-result').click();
        const saved=JSON.parse(await read(page,'Save reopenable project'));
        assert.match(Object.fromEntries(saved.keptResults[0].facts)['Remaining check'],/scenario, return period/);
      }
      if(['daily-flow','actual-et','storage-anomaly','spei'].includes(choice)){
        assert(full.measurement.selectedFacts.length>=2,name);
        const brief=await read(page,'Download screening brief (HTML)');
        for(const [,value] of full.measurement.selectedFacts)assert(brief.includes(value),name+' missing '+value);
        if(choice==='spei'){
          assert(full.measurement.selectedFacts.some(([,v])=>v==='90-day accumulation'));
          await page.locator('#sc-keep-result').click();
          const project=JSON.parse(await read(page,'Save reopenable project'));
          assert.equal(project.speiWindow,'90');
          assert.equal(Object.fromEntries(project.keptResults[0].facts)['SPEI accumulation window'],'90-day accumulation');
          await page.reload();
          assert.equal(await page.locator('#sc-access-option-window').inputValue(),'90');
        }
      }
      if(name==='Patagonia cover')assert(!full.shortlist.includes('ims_snow_ice'));
      if(name==='Atlantic storage')assert.match(full.measurement.guidance,/land mask.*Ocean mass/);
      if(choice==='design-rain'){
        const message=await page.locator('.sc-matrix-empty').innerText();
        if(name==='Guam')assert.match(message,/Volume 5.*PFDS.*NOAA Atlas 14/);
        if(name==='Seattle')assert.match(message,/Washington and Oregon.*Atlas 2/);
        if(name==='Toronto')assert.match(message,/No direct candidate/);
      }
      if(name==='Nile outage')assert(full.records.find(r=>r.productId===expected[0]).temporalQualifications.some(t=>/SMAP/.test(t)));
      if(name==='Ahr'||name==='Patagonia'){
        const brief=await read(page,'Download screening brief (HTML)'),csv=await read(page,'Download screening results (CSV)');
        assert(brief.includes(full.measurement.label)&&csv.includes(full.measurement.label));
        if(name==='Patagonia')assert(!brief.includes('<h2>Selected dataset</h2>'));
        assert(decodeURIComponent(new URL(page.url()).hash).includes('"measurement":"'+choice+'"'));
      }
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' mobile overflow');
      console.log(name+' · '+choice+' · '+(full.shortlist.join(', ')||'no direct candidate'));
      await page.close();
    }
    for(const hazard of ['precipitation','drought']){
      const page=await context.newPage();
      const query={mode:'point',lat:38.89,lon:-77.03,radiusKm:25,start:'2021-07-01',end:'2021-07-03'};
      const state={schema:'climate-inventory-project/1',query,hazard,selectedId:'mrms_multisensor_qpe',measurement:'daily-rain'};
      await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(state)),url).href);
      const field=page.locator('#sc-access-option-mrmsField');
      assert.match(await field.inputValue(),/_24H_Pass1/);
      const passHelp=page.locator('#sc-access-option-mrmsField-detail');
      assert.equal(await field.getAttribute('aria-describedby'),await passHelp.getAttribute('id'));
      assert.match(await passHelp.innerText(),/MultiSensor_QPE_24H_Pass1_00.00.*earlier.*more gauge reports/);
      await field.selectOption('CONUS/MultiSensor_QPE_24H_Pass2_00.00/');
      assert.match(await passHelp.innerText(),/MultiSensor_QPE_24H_Pass2_00.00/);
      await page.locator('#sc-prepare-access').click();
      assert.match(await field.inputValue(),/_24H_Pass2/);
      await page.locator('#sc-dataset-picker').selectOption('mrms_radaronly_qpe');
      await page.getByRole('button',{name:'Open dataset',exact:true}).click();
      assert.match(await field.inputValue(),/RadarOnly_QPE_24H/);
      assert.equal(await passHelp.count(),0);
      await page.close();
    }
    for(const hazard of ['drought','']){
      const page=await context.newPage();
      const query={mode:'point',lat:38.875,lon:-77.125,radiusKm:10,start:'2021-12-31',end:'2022-01-02'};
      const state={schema:'climate-inventory-project/1',query,hazard,selectedId:'spei_gd_v2'};
      await page.goto(new URL('#site-check?project='+encodeURIComponent(JSON.stringify(state)),url).href);
      const window=page.locator('#sc-access-option-window');
      await page.locator('#sc-prepare-access').click();
      assert.match(await page.locator('#sc-detail').innerText(),/Choose a value for “SPEI accumulation window”/);
      await window.selectOption('90');
      await page.locator('#sc-prepare-access').click();
      const steps=await read(page,'Save these steps');
      for(const years of ['2012_2021','2022_2025']) assert(steps.includes('https://zenodo.org/api/records/24197933/files/SPEI_90Day_'+years+'.zip/content'));
      assert(!steps.includes('SPEI_30Day'));
      await page.locator('#sc-keep-result').click();
      const saved=await read(page,'Save reopenable project'), project=JSON.parse(saved);
      assert.equal(project.speiWindow,'90');
      assert.equal(project.measurement,undefined);
      assert.equal(Object.fromEntries(project.keptResults[0].facts)['SPEI accumulation window'],'90-day accumulation');
      await page.locator('.sc-project-tools summary').click();
      await page.getByRole('button',{name:'Create project link'}).click();
      const share=page.getByRole('textbox',{name:'Project link'});
      await share.waitFor();
      const reopened=await context.newPage();
      await reopened.goto(await share.inputValue());
      assert.equal(await reopened.locator('#sc-access-option-window').inputValue(),'90');
      await reopened.locator('#sc-access-option-window').selectOption('5');
      await reopened.locator('#sc-project-file').setInputFiles({name:'inventory-project.json',mimeType:'application/json',buffer:Buffer.from(saved)});
      await reopened.waitForFunction(()=>document.querySelector('#sc-access-option-window')?.value==='90');
      await reopened.close();await page.close();
    }
    if(stage==='search'){
      const page=await context.newPage();
      await page.goto(new URL('#inventory',url).href);
      const search=page.locator('#search');
      async function ids(term){await search.fill(term);return page.locator('#results .product-card').evaluateAll(nodes=>nodes.map(n=>n.dataset.id));}
      const natural=await ids('snow cover');for(const id of ['ims_snow_ice','modis_snow_mod10a1'])assert(natural.includes(id),id);
      for(const input of ['snow-cover','snow‑cover','snowcover','SNOW COVER'])assert.deepEqual(await ids(input),natural,input);
      assert((await ids('IMS')).includes('ims_snow_ice'));assert((await ids('rain gauge')).includes('ghcn_daily'));
      assert((await ids('groundwater')).includes('usgs_groundwater_discrete_levels'));console.log('Snow-cover aliases · '+natural.join(', '));
      for(const id of ['era5_single_level_water_balance','era5_land_water_balance'])assert((await ids('reanalysis')).includes(id));
      const gauges=await ids('streamgauge');
      assert.deepEqual([...gauges].sort(),['grdc_discharge','gsim_indices','usgs_streamflow']);assert.deepEqual(await ids('streamgage'),gauges);
      assert.deepEqual(await ids('USGS stream gauge'),['usgs_streamflow']);
      assert.deepEqual((await ids('surge')).sort(),['gesla3','gesla41','noaa_coops_water_level']);
      assert.deepEqual(await ids('surge'),await ids('storm surge'));
      const extreme=await ids('extreme precipitation');
      assert.deepEqual(await ids('extreme rainfall'),extreme);
      for(const id of ['hadex3','noaa_atlas14_precip_frequency','noaa_atlas15_montana_v1_pilot','stage_iv','mrms_multisensor_qpe','gpm_imerg_final_v07b','ghcn_daily'])assert(extreme.includes(id));
      const pack=await ids('snowpack');
      for(const id of ['nrcs_snotel_daily_swe','nohrsc_snodas_daily_swe','era5_single_level_water_balance','era5_land_water_balance'])assert(pack.includes(id));
      assert(!pack.includes('ims_snow_ice'));assert(!pack.includes('modis_snow_mod10a1'));
      const lakes=await ids('lakes');assert(lakes.includes('c3s_lake_water_level'));assert(lakes.includes('swot_raster_d'));assert(!lakes.includes('swot_riversp_d'));
    }
    assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
