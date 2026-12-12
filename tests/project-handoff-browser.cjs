// Offline handoff through the Site Check kept-results panel and actual download controls.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');

const productIds = ['daymet_v4r1_daily_prcp', 'ghcn_daily'];
const stationArchive = 'https://doi.org/10.3334/ORNLDAAC/2132';
const sourceSite = 'https://mehdire61.github.io/climate-hazard-dataset-inventory/';
const ccBy = 'https://creativecommons.org/licenses/by/4.0/';
const credit = 'Mehdi Rezaeianzadeh, Climate-Hazard Dataset Inventory';
const oldText = 'The earlier review recorded station-input overlap for this pair.';
const query = {mode:'point', lat:39.2, lon:-76.7, radiusKm:25, start:'2020-07-01', end:'2020-07-07'};
const project = {schema:'climate-inventory-project/1', query, hazard:'precipitation', selectedId:productIds[0]};

async function download(page, label) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name:label, exact:true}).click()
  ]);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function openProject(page, doc) {
  await page.locator('#sc-project-file').setInputFiles({
    name:'kept-project.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(doc))
  });
  await page.getByRole('heading', {name:'Kept results (' + doc.keptResults.length + ')', exact:true}).waitFor();
}

async function screeningRows(page) {
  const csv = await download(page, 'Download screening results (CSV)');
  return JSON.parse(execFileSync('python', ['-c', [
    'import csv, io, json, sys',
    'rows=csv.DictReader(io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8-sig", newline=""))',
    'print(json.dumps(list(rows)))'
  ].join('\n')], {input:csv, maxBuffer:8*1024*1024}));
}

function assertCredit(reuse) {
  assert.equal(reuse.credit, credit);
  assert.equal(reuse.source, sourceSite);
  assert.equal(reuse.originalCode.license, 'MIT');
  assert.equal(reuse.originalCatalogProse.license, 'CC BY 4.0');
  assert.equal(reuse.originalCatalogProse.url, ccBy);
  assert.match(reuse.originalCatalogProse.conditions, /indicate any changes/i);
  assert.match(reuse.thirdParty, /Provider observations.*retain their respective source terms/);
}

function checkPair(record, kept) {
  assert.match(record.text, /Daymet V4 R1 precipitation.*GHCN-Daily/);
  assert.deepEqual(new Map(record.products.map(x => [x.productId, x.edition])), new Map(kept.map(x => [x.productId, x.edition])));
  assert.match(record.variable, /precipitation/);
  assert.match(record.period, /production year/);
  assert.match(record.basis, /station inputs/);
  assert(record.sources.includes(stationArchive));
}

async function checkBrief(page, html) {
  const brief = await page.evaluate(markup => {
    const doc = new DOMParser().parseFromString(markup, 'text/html');
    const section = doc.querySelector('section.sc-kept-lineage');
    return {
      text: doc.body.textContent,
      links: Array.from(doc.querySelectorAll('a[href]'), a => [a.textContent, a.getAttribute('href')]),
      methodSource: !!section?.querySelector('details[open] a[href="https://doi.org/10.3334/ORNLDAAC/2132"]'),
      warnings: section?.textContent
    };
  }, html);
  assert(brief.links.some(([label, href]) => label===credit && href===sourceSite));
  assert(brief.links.some(([label, href]) => label==='CC BY 4.0' && href===ccBy));
  assert.match(brief.text, /Provider observations.*retain their respective source terms/);
  assert(brief.methodSource, 'The printed relationship should include its open method evidence and source URL');
  return brief.warnings;
}

module.exports = async function checkProjectHandoff(browser, base) {
  const errors = [];
  async function offline(check, initial=project, withPeer=false) {
    const context = await browser.newContext({serviceWorkers:'block'});
    try {
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      const fragment = '#site-check?project=' + encodeURIComponent(JSON.stringify(initial));
      await page.goto(new URL(fragment, base).href);
      await page.waitForFunction(start => document.querySelector('#sc-start')?.value===start, initial.query.start);
      const peer=withPeer?await context.newPage():null;
      if(peer)await peer.goto(new URL('#site-check',base).href);
      // WebKit 2336's offline emulator also blocks reading local File objects.
      // Block every HTTP(S) request there so the browser can still open the user's disk file.
      if (browser.browserType().name()==='webkit') {
        await context.route(/^https?:\/\//i, route => route.abort('internetdisconnected'));
      } else {
        await context.setOffline(true);
      }
      return await check(page,peer);
    } finally {
      await context.close();
    }
  }

  await offline(async page=>{
    const incoming={...project,query:{mode:'area',areaName:'Test reach',bufferKm:0,start:query.start,end:query.end,
      geometry:{type:'Polygon',coordinates:[[[-77,39],[-76,39],[-76,40],[-77,40],[-77,39]]]}}};
    const openArea=()=>page.locator('#sc-project-file').setInputFiles({
      name:'area.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(incoming))
    });
    await page.locator('#sc-keep-result').click();
    await page.getByRole('heading',{name:'Kept results (1)',exact:true}).waitFor();
    await page.evaluate(()=>{
      window.areaChecks=0;
      const run=document.querySelector('#sc-run');
      new MutationObserver(()=>{if(run.hasAttribute('aria-busy'))window.areaChecks++;})
        .observe(run,{attributes:true,attributeFilter:['aria-busy']});
    });
    page.once('dialog',d=>d.dismiss());
    await openArea();
    await page.waitForFunction(()=>document.querySelector('.sc-project-message').textContent.includes('retained'));
    assert.equal(await page.evaluate(()=>window.areaChecks),0,'Cancel before screening the incoming footprint');
    assert.match(await page.locator('#sc-kept-results').innerText(),/Unsaved/);
    assert.equal(await page.locator('#sc-mode').inputValue(),'point');
    page.once('dialog',d=>d.accept());
    await openArea();
    await page.waitForFunction(()=>document.querySelector('#sc-mode').value==='area');
    assert.equal(await page.evaluate(()=>window.areaChecks),1);
    assert(await page.locator('#sc-kept-results').isHidden());
  });

  const fresh = await offline(async page => {
    await page.locator('#sc-keep-note').fill('Retain the Daymet screening scope.');
    await page.locator('#sc-keep-result').click();
    await page.getByRole('heading', {name:'Kept results (1)', exact:true}).waitFor();
    await page.locator('#sc-dataset-picker').selectOption(productIds[1]);
    await page.getByRole('button', {name:'Open dataset', exact:true}).click();
    await page.locator('#sc-keep-note').fill('Retain the GHCN screening scope.');
    await page.locator('#sc-keep-result').click();
    await page.getByRole('heading', {name:'Kept results (2)', exact:true}).waitFor();
    const guidance = page.locator('#sc-kept-results .sc-kept-lineage');
    await guidance.getByText('Evidence for this relationship', {exact:true}).click();
    assert.equal(await guidance.locator('a[href="' + stationArchive + '"]').count(), 1);

    const saved = JSON.parse(await download(page, 'Save reopenable project'));
    assertCredit(saved.reuse);
    assert.deepEqual(saved.keptResults.map(x => x.productId), productIds);
    assert.equal(Object.fromEntries(saved.keptResults[0].facts)['Earlier catalog inspection'], undefined);
    const [record] = saved.sharedInputEvidence.snapshots[0].records;
    checkPair(record, saved.keptResults);
    assert.deepEqual(saved.sharedInputs, [record.text]);
    const projectURL=page.url();
    for(const hash of ['#inventory','#about','#top','#site-check']){
      await page.locator('header a[href="'+hash+'"]').click();
      await page.waitForURL(url=>url.hash===hash);
      await page.goBack();
      await page.waitForURL(projectURL);
      await page.locator('#site-check-view').waitFor();
      assert.equal(await page.locator('.sc-kept-item').count(),2);
    }
    const screening = JSON.parse(await download(page, 'Export screening evidence (JSON)'));
    assertCredit(screening.reuse);
    assert.deepEqual(screening.sharedInputEvidence, saved.sharedInputEvidence);
    assert.deepEqual(screening.keptResults, saved.keptResults);
    assert.equal(screening.observationPreview, null);
    assert.match(await checkBrief(page, await download(page, 'Download screening brief (HTML)')), /Daymet V4 R1 precipitation/);

    const keptRows = (await screeningRows(page)).filter(row => row['Kept historical results (JSON)']);
    assert.deepEqual(keptRows.map(r => r['Product ID']).sort(), [...productIds].sort());
    for (const row of keptRows) {
      assert.equal(row['Relationships among kept products'], record.text);
      checkPair(JSON.parse(row['Saved and current relationship evidence (JSON)']).current[0], saved.keptResults);
      for (const value of [credit, ccBy, sourceSite]) assert(row['Original catalog prose attribution'].includes(value));
    }
    return saved;
  });

  const legacy = {...project, keptResults:fresh.keptResults.map(item => ({...item, build:'v0.3'}))};
  for (const stored of [[oldText], fresh.sharedInputs, [], undefined]) {
    await offline(async page => {
      await openProject(page, {...legacy, ...(stored===undefined?{}:{sharedInputs:stored})});
      const guidance = page.locator('#sc-kept-results .sc-kept-lineage');
      await guidance.getByRole('heading', {name:'As recorded in the project'}).waitFor();
      await guidance.getByRole('heading', {name:'Current guidance for the kept selection'}).waitFor();
      const expected = stored===undefined?'The saved project did not record shared-input guidance.'
        : stored.length?stored[0]:'No relationship was recorded for this selection. Independence has not been assessed.';
      const historical = guidance.getByRole('heading', {name:'As recorded in the project'});
      assert.equal(await historical.evaluate(heading => heading.nextElementSibling.textContent), expected);
      const saved = JSON.parse(await download(page, 'Save reopenable project'));
      assert.deepEqual(saved.sharedInputs, stored);
      assert.deepEqual(saved.sharedInputEvidence.snapshots[0].records, stored?.map(text => ({text}))??null);
      checkPair(saved.sharedInputEvidence.currentAtExport[0], fresh.keptResults);
      if (!stored?.length) return;
      const screening = JSON.parse(await download(page, 'Export screening evidence (JSON)'));
      assert.deepEqual(screening.sharedInputEvidence, saved.sharedInputEvidence);
      const report = await checkBrief(page, await download(page, 'Download screening brief (HTML)'));
      assert(report.includes(stored[0]));
      assert.match(report, /Daymet V4 R1 precipitation/);
    });
  }

  const changed = await offline(async page => {
    await openProject(page, {...legacy, sharedInputs:[oldText]});
    await page.getByRole('button', {name:'Remove kept result 2'}).click();
    await page.getByRole('heading', {name:'Kept results (1)', exact:true}).waitFor();
    const guidance = page.locator('#sc-kept-results .sc-kept-lineage');
    await guidance.getByRole('heading', {name:'Guidance saved for that selection'}).waitFor();
    assert.match(await guidance.innerText(), /Earlier selection.*ghcn_daily/);
    const saved = JSON.parse(await download(page, 'Save reopenable project'));
    assert.deepEqual(saved.sharedInputs, []);
    assert.deepEqual(saved.sharedInputEvidence.snapshots[0].selection.map(s => s.productId), [productIds[0]]);
    assert.deepEqual(saved.sharedInputEvidence.snapshots[1].records, [{text:oldText}]);
    assert.deepEqual(saved.sharedInputEvidence.snapshots[1].selection.map(s => s.productId).sort(), [...productIds].sort());
    return saved;
  });
  await offline(async page => {
    await openProject(page, changed);
    const saved = JSON.parse(await download(page, 'Save reopenable project'));
    assert.deepEqual(saved.sharedInputEvidence, changed.sharedInputEvidence);
    assert.equal(await page.locator('#sc-kept-results .sc-kept-lineage').getByText(oldText, {exact:true}).count(), 1);
  });

  const gleamId = 'gleam_v4_2a_actual_evaporation';
  const gleam = require('../data/access.json').profiles[gleamId];
  const gleamProject = {...project, hazard:'drought', measurement:'actual-et', selectedId:gleamId,
    query:{mode:'point', lat:38.95, lon:-77.05, radiusKm:0, start:'1980-01-01', end:'1980-12-31'}};
  async function checkGleamBrief(page, historical) {
    const html = await download(page, 'Download screening brief (HTML)');
    const brief = await page.evaluate(({html, label, source}) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const current = [...doc.querySelectorAll('p')].find(p => p.textContent.startsWith('Current catalog guidance · earlier inspection'));
      const kept = doc.querySelector('details.sc-kept-item[open]');
      const section = kept?.textContent.includes(label) ? kept : current;
      return {mentions:doc.body.textContent.split(label).length - 1, current:!!current?.textContent.includes(label),
        historical:!!kept?.textContent.includes(label), cited:!!section && [...section.querySelectorAll('a')].some(a => a.getAttribute('href')===source)};
    }, {html, label:gleam.verification.label, source:gleam.providerUrl});
    assert.deepEqual(brief, {mentions:1, current:!historical, historical, cited:true});
  }
  const gleamSaved = await offline(async page => {
    await checkGleamBrief(page, false);
    await page.locator('#sc-keep-result').click();
    await page.getByRole('heading', {name:'Kept results (1)', exact:true}).waitFor();
    const saved = JSON.parse(await download(page, 'Save reopenable project'));
    const [item] = saved.keptResults, fields = Object.fromEntries(item.facts);
    assert.equal(item.kind, 'Catalog screening');
    assert.equal(fields['Project inspection level'], 'Point and catalog screening');
    assert.equal(fields['Earlier catalog inspection'], 'Provider sample checked');
    assert.equal(fields['Sample inspected'], gleam.verification.label);
    assert.match(fields['Sample inspected'], /762\.392 mm\/year/);
    assert.equal(fields['Sample inspection date'], gleam.verification.checkedAt);
    assert.equal(fields['Catalog inspection source'], gleam.providerUrl);
    assert(item.sources.includes(gleam.providerUrl));
    const exported = JSON.parse(await download(page, 'Export screening evidence (JSON)'));
    assert.deepEqual(exported.keptResults, saved.keptResults);
    assert.equal(exported.observationPreview, null);
    await checkGleamBrief(page, true);
    return saved;
  }, gleamProject);
  await offline(async page => {
    await openProject(page, gleamSaved);
    const kept = page.locator('#sc-kept-results .sc-kept-item');
    await kept.locator('summary').click();
    await kept.getByText(gleam.verification.label, {exact:true}).waitFor();
    assert.deepEqual(JSON.parse(await download(page, 'Save reopenable project')).keptResults, gleamSaved.keptResults);
    await checkGleamBrief(page, true);
    await page.locator('[data-hazard-group="snow"]').click();
    await page.getByLabel('What do you need to measure?').selectOption('measured-swe');
    const rows = await screeningRows(page);
    const historicalRow = rows.find(row => row['Product ID']===gleamId);
    assert.match(historicalRow['Screening outcome'], /Kept in an earlier scope/);
    assert.equal(historicalRow['Requested measurement'], '');
    assert.equal(historicalRow['Measurement details (JSON)'], '');
    assert.deepEqual(JSON.parse(historicalRow['Kept historical results (JSON)']), gleamSaved.keptResults);
    const screenedRows = rows.filter(row => row['Hazard group']);
    assert(screenedRows.length>0);
    assert(screenedRows.every(row => row['Requested measurement']==='Station-measured snow water equivalent'));
    const brief = await download(page, 'Download screening brief (HTML)');
    assert(brief.includes('all '+screenedRows.length+' screened datasets and 1 additional row for previously kept results'));
  }, gleamProject);
  await offline(async page => {
    const historical = {...gleamSaved.keptResults[0], build:'v0.3'};
    historical.facts = historical.facts.filter(([key]) =>
      !['Earlier catalog inspection','Sample inspected','Sample inspection date','Catalog inspection source'].includes(key));
    await openProject(page, {...gleamProject, keptResults:[historical]});
    assert.deepEqual(JSON.parse(await download(page, 'Save reopenable project')).keptResults, [historical]);
    await checkGleamBrief(page, false);
  }, gleamProject);
  const salina={schema:project.schema,query:{...query,lat:38.83,lon:-97.61,start:'2012-06-01',end:'2012-06-30'},
    hazard:'drought',measurement:'spei',selectedId:'spei_gd_v2',selectionMode:'automatic'};
  await offline(async (page,peer)=>{
    for(const tab of [page,peer]){
      await tab.locator('.sc-project-tools summary').click();
      assert.equal(await tab.locator('#sc-remember-projects').isChecked(),false);
    }
    await page.locator('#sc-remember-projects').check();
    const windowDays=page.locator('#sc-access-option-window');
    for(const days of ['5','30','90','180','360'])await windowDays.selectOption(days);
    const recent=peer.getByRole('combobox',{name:'Recent projects'});
    await recent.locator('option').filter({hasText:'360 days'}).waitFor({state:'attached'});
    const labels=(await recent.locator('option').allTextContents()).slice(1);
    assert.equal(labels.length,5);
    assert.equal(new Set(labels).size,5);
    await peer.getByRole('button',{name:'Clear recent projects'}).click();
    await page.locator('#sc-remember-projects:not(:checked)').waitFor();
    await windowDays.selectOption('90');
    assert.equal(await page.locator('select[aria-label="Recent projects"] option').count(),1);
    assert.equal(await peer.locator('#sc-remember-projects').isChecked(),false);
  },salina,true);
  for(const hazard of ['drought','']){
    await offline(async page=>{
      for(const days of ['90','5']){
        await page.locator('#sc-access-option-window').selectOption(days);
        const screen=JSON.parse(await download(page,'Export screening evidence (JSON)'));
        assert.equal(screen.measurement,undefined);
        assert.equal(screen.speiWindow,days);
      }
    },{...project,query:salina.query,hazard,selectedId:salina.selectedId});
  }
  async function compareExport(page,scope,description,shown){
    const heading=await page.locator('.sc-overview-heading span').innerText();
    assert(heading.includes(scope)&&heading.includes(description),heading);
    const screen=JSON.parse(await download(page,'Export screening evidence (JSON)'));
    const csv=await screeningRows(page);
    assert.deepEqual(csv.filter(row=>row['Hazard group']).map(row=>row['Product ID']),screen.records.map(r=>r.productId));
    assert.deepEqual(csv.filter(row=>row['Shortlist rank']).sort((a,b)=>a['Shortlist rank']-b['Shortlist rank']).map(row=>row['Product ID']),screen.shortlist);
    assert.equal(screen.shortlist.length,shown);
    const brief=await download(page,'Download screening brief (HTML)');
    const table=await page.evaluate(markup=>{
      const table=new DOMParser().parseFromString(markup,'text/html').querySelector('table:has(caption)');
      return {caption:table?.caption.textContent,rows:table?.querySelectorAll('tbody tr td a').length};
    },brief);
    assert.equal(table.rows,shown);
    assert(table.caption.includes(description)&&table.caption.includes('all '+screen.records.length+' screened datasets'),table.caption);
    return screen;
  }
  await offline(async page=>{
    const heading=page.locator('.sc-overview-heading span');
    const spei='1 eligible starting point for “Meteorological drought index (SPEI)”';
    await compareExport(page,'27 datasets screened in Drought & storage',spei,1);
    await page.locator('#sc-dataset-picker').selectOption('usdm_weekly_drought');
    await page.getByRole('button',{name:'Open dataset',exact:true}).click();
    assert.equal(await page.locator('#sc-matrix-results [data-overview-product]:visible').count(),2);
    assert((await heading.innerText()).includes(spei+' · 1 additional dataset shown for comparison'));
    await page.locator('.sc-matrix-toggle').click();
    assert.match(await heading.innerText(),/Showing all 27 datasets screened/);
    assert.equal(await page.locator('#sc-matrix-results [data-overview-product]:visible').count(),27);
    await page.getByLabel('What do you need to measure?').selectOption('daily-rain');
    const crossGroup='31 datasets screened (27 in Drought & storage and 4 additional for the requested measurement)';
    const rain=await compareExport(page,crossGroup,'3 of 11 eligible starting points for “Daily precipitation” (13 cataloged for this measurement)',3);
    assert.equal(await page.locator('.sc-catalog summary').first().textContent(),'Browse or filter 31 sources');
    assert.equal(await page.locator('.sc-record-list [data-product]').count(),rain.records.length);
    const drought=require('../data/hazard_groups.json').find(group=>group.id==='drought').products;
    const extra=rain.records.filter(row=>!drought.includes(row.productId)).map(row=>row.productId).sort();
    assert.deepEqual(extra,['ghcn_daily','gpm_imerg_final_v07b','mrms_multisensor_qpe','mrms_radaronly_qpe']);
    // NLDAS extends back to 1979. Both MRMS products begin after the June 2012 project.
    const rainDates=Object.fromEntries(rain.records.map(row=>[row.productId,row.status]));
    assert.equal(rainDates.nldas2_hourly_forcing_precip,'possible');
    assert.equal(rainDates.mrms_radaronly_qpe,'excluded');
    assert.equal(rainDates.mrms_multisensor_qpe,'excluded');
    await page.locator('[data-hazard-group="precipitation"]').click();
    await page.getByLabel('What do you need to measure?').selectOption('daily-rain');
    const precip=await compareExport(page,'21 datasets screened in Precipitation','3 of 12 eligible starting points for “Daily precipitation” (14 cataloged for this measurement)',3);
    assert(precip.records.some(row=>row.productId==='stage_iv'&&row.status==='possible'));
  },salina);
  const seattle={...salina,hazard:'precipitation',measurement:'design-rain',selectedId:'noaa_atlas14_precip_frequency',
    query:{...salina.query,lat:47.6062,lon:-122.3321}};
  await offline(async page=>{
    assert.match(await page.locator('.sc-matrix-empty').innerText(),/“Design rainfall \(IDF\)”/);
    await compareExport(page,'21 datasets screened in Precipitation','0 eligible starting points for “Design rainfall (IDF)” (2 cataloged for this measurement)',0);
  },seattle);
  assert.deepEqual(errors, []);
};
