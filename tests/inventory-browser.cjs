// Usage: node tests/inventory-browser.cjs <running inventory URL> [chromium|chrome|msedge|firefox]
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {gunzipSync} = require('node:zlib');
const {chromium, firefox} = require('playwright-core');
const {products} = require('../data/catalog.json');
const groups = require('../data/hazard_groups.json');
const discovery = require('../data/discovery.json');
const {examples} = require('../data/examples.json');
const checkLegacyObservationCharts = require('./legacy-observations.cjs');

const address = new URL(process.argv[2]);
const browserName = process.argv[3] || 'chromium';
const snowId = 'nrcs_snotel_daily_swe';
const snowName = products.find(p => p.product_id === snowId).product_name;
const snowFragment = '#inventory?record=' + snowId;
const recordURL = new URL(snowFragment, address).href;
const cards = page => page.locator('#results .product-card').evaluateAll(rows => rows.map(row => row.dataset.id));

async function downloadBytes(page, button) {
  const ready = page.waitForEvent('download');
  await button.click();
  const download = await ready;
  const bytes = [];
  for await (const chunk of await download.createReadStream()) bytes.push(chunk);
  return Buffer.concat(bytes);
}

async function exportedRows(page) {
  const bytes = await downloadBytes(page, page.getByRole('button', {name: /Download .* as CSV/}));
  const parser = 'import csv, io, json, sys; print(json.dumps(list(csv.DictReader(io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8-sig", newline="")))))';
  return JSON.parse(execFileSync('python', ['-c', parser], {input: bytes}));
}

async function checkFilters(page) {
  const commercial = page.getByLabel('Commercial use', {exact: true});
  const provider = page.getByLabel('Provider', {exact: true});
  const group = page.getByLabel('Hazard group', {exact: true});
  await page.getByRole('region', {name: 'The inventory', exact: true}).waitFor();
  assert.equal((await cards(page)).length, products.length);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByLabel('Sort records').selectOption({label:'Product Z–A'});
  const statuses = [...new Set(products.map(p => p.commercial_use_status))];
  for (const status of statuses) {
    const expected = products.filter(p => p.commercial_use_status === status);
    await commercial.selectOption(status);
    const visible = await cards(page);
    assert.deepEqual([...visible].sort(), expected.map(p => p.product_id).sort());
    assert.ok((await commercial.locator('option:checked').innerText()).endsWith('(' + expected.length + ')'));
    const rows = await exportedRows(page);
    assert.deepEqual(rows.map(row => row.product_id), visible);
    for (const row of rows) {
      const source = expected.find(p => p.product_id === row.product_id);
      assert.equal(row.commercial_use_status, status);
      assert.equal(row.redistribution_status, source.redistribution_status);
      assert.equal(row.terms_id, source.license_id);
      assert.equal(row.record_fragment, '#inventory?record=' + row.product_id);
    }
  }
  await commercial.selectOption('');
  await group.selectOption('snow');
  const snow = products.filter(p => groups.find(g => g.id === 'snow').products.includes(p.product_id));
  const options = await page.evaluate(() => Array.from(document.querySelector('#provider').options, option => option.value));
  assert.deepEqual(options.filter(Boolean).sort(), [...new Set(snow.map(p => p.provider))].sort());
  await provider.selectOption('USDA NRCS');
  await commercial.selectOption('PERMITTED_WITH_CONDITIONS');
  assert.deepEqual(await cards(page), [snowId]);
  const snowTile=page.locator('#tiles [data-id="snow"]');
  await page.locator('#search').fill('SWE');
  await snowTile.press('Enter');
  assert.equal(await group.inputValue(),'');assert.equal(await snowTile.getAttribute('aria-pressed'),'false');
  assert.equal(await provider.inputValue(),'USDA NRCS');assert.equal(await commercial.inputValue(),'PERMITTED_WITH_CONDITIONS');
  assert.equal(await page.locator('#search').inputValue(),'SWE');assert.equal(await page.locator('#sort').inputValue(),'product:-1');
  assert(await snowTile.evaluate(el=>document.activeElement===el));
  await snowTile.press('Space');
  assert.equal(await group.inputValue(),'snow');assert.equal(await snowTile.getAttribute('aria-pressed'),'true');
  await page.locator('#search').fill('');
  await group.selectOption('temperature');
  assert.equal(await provider.inputValue(), '');
  await page.getByRole('searchbox').fill('no such meteorological product');
  assert.equal((await cards(page)).length, 0);
  assert.equal(await page.locator('#download').isDisabled(), true);
  await page.locator('#clear-empty').click();
  assert.equal((await cards(page)).length, products.length);
}

async function checkSharedInventory(browser) {
  const page = await browser.newPage({viewport:{width:320,height:812}});
  const fresh = await browser.newPage();
  try {
    await page.goto(new URL('#inventory?group=temperature',address).href);
    const titleClearsNavigation = await page.locator('.topbar').evaluate(header => {
      const title = document.createRange();
      title.selectNodeContents(header.querySelector('.brand strong'));
      const nav = header.querySelector('nav').getBoundingClientRect();
      const lines = [...title.getClientRects()];
      return lines.length > 0 && lines.every(line => line.right <= nav.left || line.bottom <= nav.top || line.top >= nav.bottom);
    });
    assert.ok(titleClearsNavigation,'The narrow-screen navigation must leave the site title readable');
    const temperature = groups.find(g => g.id === 'temperature').products;
    assert.deepEqual((await cards(page)).sort(),[...temperature].sort());
    await page.getByLabel('Sort records').selectOption('product:-1');
    const order = await cards(page);
    assert.ok(order.length > 1);
    if (browserName !== 'firefox') {
      await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:address.origin});
      await page.getByRole('button',{name:'Copy filtered view'}).click();
      await page.locator('#view-status').filter({hasText:/view link copied/i}).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()),page.url());
    }
    // An independent browser context also exercises the manual-copy fallback.
    await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
    const manual = page.getByRole('textbox',{name:'Filtered view URL to copy'});
    await page.getByRole('button',{name:'Copy filtered view'}).click();
    await fresh.goto(await manual.inputValue());
    assert.deepEqual(await cards(fresh),order);
    assert.deepEqual((await exportedRows(fresh)).map(r => r.product_id),order);
    const shared = fresh.url();
    await fresh.locator('#results .card-open').first().click();
    await fresh.getByRole('dialog').getByRole('button',{name:'Close record details'}).click();
    await fresh.waitForURL(shared);
    assert.deepEqual(await cards(fresh),order);
    await fresh.goForward();
    await fresh.getByRole('dialog').waitFor();
    await fresh.goBack();
    await fresh.waitForURL(shared);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);

    await page.locator('#group').selectOption('drought');
    await page.locator('#provider').selectOption('Ghent University / GLEAM');
    await page.locator('#commercial').selectOption('UNKNOWN');
    await page.locator('#search').fill('actual evapotranspiration');
    await page.getByRole('button',{name:'Copy filtered view'}).click();
    await fresh.goto(await manual.inputValue());
    await fresh.reload();
    assert.deepEqual(await cards(fresh),['gleam_v4_2a_actual_evaporation']);
    for (const id of ['group','provider','commercial','search','sort']) {
      assert.equal(await fresh.locator('#'+id).inputValue(),await page.locator('#'+id).inputValue());
    }
    const emptySearch = 'snow + heat? & 50%';
    await page.locator('#search').fill(emptySearch);
    await page.waitForURL(url => new URLSearchParams(url.hash.slice('#inventory?'.length)).get('q') === emptySearch);
    await fresh.goto(page.url());
    await fresh.locator('#no-results').waitFor();
    assert.equal(await fresh.locator('#search').inputValue(),emptySearch);
    assert.deepEqual(await cards(fresh),[]);
    assert.equal(await fresh.locator('#download').isDisabled(),true);
    await fresh.goto(new URL('#inventory?group=retired&sort=missing',address).href);
    await fresh.locator('#view-status').filter({hasText:/Unavailable selections/}).waitFor();
    assert.equal((await cards(fresh)).length,products.length);
    assert.equal(await fresh.locator('#sort').inputValue(),'relevance:1');
    await fresh.goto(new URL('#site-check',address).href);
    await fresh.locator('.sc-hazard-tile[data-hazard-group="snow"]').click();
    for (const selector of ['.nav a[href^="#inventory"]','.hero-actions a[href^="#inventory"]']) {
      assert.equal(await fresh.locator(selector).getAttribute('href'),'#inventory');
    }
    await fresh.locator('.nav').getByRole('link',{name:'Inventory',exact:true}).click();
    await fresh.locator('#inventory-view').waitFor({state:'visible'});
    assert.equal((await cards(fresh)).length,products.length);
    await fresh.locator('#search').fill('SPEI');
    assert.ok((await cards(fresh)).includes('spei_gd_v2'));
    await fresh.locator('.nav').getByRole('link',{name:'Site check',exact:true}).click();
    await fresh.locator('#site-check-view').waitFor({state:'visible'});
    assert.equal(await fresh.locator('.sc-hazard-tile[data-hazard-group="snow"]').getAttribute('aria-pressed'),'true');
    await fresh.locator('.nav').getByRole('link',{name:'Inventory',exact:true}).click();
    await fresh.locator('#inventory-view').waitFor({state:'visible'});
    await fresh.locator('#search').fill('ERA5');
    const matches=await cards(fresh);
    const direct=matches.filter(id=>id.startsWith('era5_'));
    assert.equal(direct.length,6);
    assert.deepEqual(matches.slice(0,direct.length),direct);
    assert.ok(matches.includes('chirps_v3_daily_rnl'));
    assert.deepEqual((await exportedRows(fresh)).map(row=>row.product_id),matches);
    await fresh.locator('#sort').selectOption('product:1');
    await fresh.reload();
    assert.equal(await fresh.locator('#sort').inputValue(),'product:1');
    assert.equal((await cards(fresh))[0],'chirps_v3_daily_rnl');
  } finally {
    await fresh.close();
    await page.close();
  }
}

async function checkPublishedWorkflows(context) {
  const baseline = require('./fixtures/inventory-v02.json');
  const priorIds = new Set(baseline.productIds);
  const page = await context.newPage();
  try {
    await page.goto(new URL('#inventory',address).href);
    const originalRows = ids => ids.filter(id=>priorIds.has(id));
    assert.deepEqual(originalRows(await cards(page)),baseline.productIds);
    for (const sample of baseline.cases) {
      await page.locator('#clear').click();
      await page.locator('#group').selectOption(sample.group);
      if (sample.provider) await page.locator('#provider').selectOption(sample.provider);
      await page.locator('#search').fill(sample.query);
      await page.locator('#sort').selectOption(sample.sort);
      const visible = await cards(page);
      // GHCN-Daily joined Snow & ice for its station snowfall reports in v0.3.
      const expected=sample.group==='snow' && !sample.query && !sample.provider && sample.sort==='product:-1'
        ? [...sample.ids,'ghcn_daily'] : sample.ids;
      assert.deepEqual(originalRows(visible),expected,sample.group+' legacy results');
      assert.deepEqual((await exportedRows(page)).map(r=>r.product_id),visible,sample.group+' CSV');
      await page.reload();
      assert.deepEqual(await cards(page),visible,sample.group+' reopened view');
    }
    await page.goto(new URL('#site-check',address).href);
    await page.locator('.sc-project-tools summary').click();
    await page.locator('#sc-project-file').setInputFiles({name:'published-v02.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(baseline.project))});
    await page.locator('.sc-project-message').filter({hasText:/Project opened/}).waitFor();
    await page.locator('#sc-lat').fill('37');
    await page.locator('#sc-project-file').setInputFiles({name:'published-v02.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(baseline.project))});
    await page.waitForFunction(lat=>Number(document.querySelector('#sc-lat').value)===lat,baseline.project.query.lat);
    const saved=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Download project file'})));
    for (const key of ['schema','query','selectedId','hazard']) assert.deepEqual(saved[key],baseline.project[key],key);
    assert.equal(saved.inventoryBuild.id,await page.evaluate(()=>window.InventoryApp.data.meta.build_id));
  } finally {await page.close();}
}

async function checkDiscoveryFilters(browser) {
  const page = await browser.newPage({viewport:{width:375,height:812}});
  const fresh = await browser.newPage();
  try {
    await page.goto(new URL('#inventory',address).href);
    await page.getByText('More filters',{exact:true}).click();
    for (const [key,facet] of Object.entries(discovery.facets)) {
      const select = page.getByLabel(facet.label,{exact:true});
      for (const code of Object.keys(facet.options)) {
        await select.selectOption(code);
        const expected = products.filter(p=>discovery.records[p.product_id][key].includes(code)).map(p=>p.product_id);
        assert.deepEqual((await cards(page)).sort(),expected.sort(),key+'='+code);
        assert.ok((await select.locator('option:checked').innerText()).endsWith('('+expected.length+')'));
        assert.ok((await select.locator('option').first().innerText()).endsWith('('+products.length+')'));
      }
      await select.selectOption('');
    }
    const choices={origin:'model',lifecycle:'maintained',spatial:'grid-1-10km',frequency:'daily',geography:'conus'};
    const expectedRows=['gridmet_daily_precipitation','prism_conus_daily_ppt','nohrsc_snodas_daily_swe'];
    for(const [key,code] of Object.entries(choices)) await page.locator('#'+key).selectOption(code);
    assert.deepEqual(await cards(page),expectedRows);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
    await page.getByRole('button',{name:'Copy filtered view'}).click();
    const shared=await page.getByRole('textbox',{name:'Filtered view URL to copy'}).inputValue();
    await fresh.goto(shared);
    assert.deepEqual(await cards(fresh),expectedRows);
    assert.equal(await fresh.locator('#more-filters').evaluate(el=>el.open),true);
    const matchingRows=await exportedRows(fresh);
    assert.equal(matchingRows.length,expectedRows.length);
    for(const [key,code] of Object.entries(choices)) {
      assert.equal(await fresh.locator('#'+key).inputValue(),code);
      for(const row of matchingRows) assert.ok(row['filter_'+key].split(' | ').includes(discovery.facets[key].options[code]));
    }
    await fresh.locator('#results [data-id="nohrsc_snodas_daily_swe"] .card-open').click();
    await fresh.getByText('Version, access and data dependencies',{exact:true}).click();
    await fresh.getByRole('heading',{name:'Inventory classifications'}).waitFor();
    await fresh.getByRole('button',{name:'Close record details'}).click();
    await fresh.waitForURL(shared);
    assert.deepEqual(await cards(fresh),expectedRows);
    await fresh.goto(new URL('#inventory?lifecycle=stream-ended',address).href);
    assert.deepEqual((await cards(fresh)).sort(),['gfed4_1s_legacy','modis_active_fire_standard','viirs_375_active_fire']);
    await fresh.goto(new URL('#inventory?lifecycle=maintained',address).href);
    const current=await cards(fresh);
    assert.ok(current.includes('modis_active_fire_standard'));
    assert.ok(!current.includes('modis_snow_mod10a1'));
    await fresh.goto(new URL('#inventory?origin=model&frequency=return-period&geography=conus',address).href);
    await fresh.locator('#no-results').waitFor();
    assert.equal(await fresh.locator('#download').isDisabled(),true);
    await fresh.locator('#clear-empty').click();
    assert.equal((await cards(fresh)).length,products.length);
    await fresh.goto(new URL('#inventory?lifecycle=ended&origin=obsolete',address).href);
    await fresh.locator('#view-status').filter({hasText:/Unavailable selections.*origin/}).waitFor();
    assert.deepEqual((await cards(fresh)).sort(),['gpm_imerg_final_v07b','isd_global_hourly','modis_snow_mod10a1','trmm_3b42_v7']);
  } finally { await fresh.close(); await page.close(); }
}

async function checkRecord(page, context) {
  const dialog = page.getByRole('dialog');
  const snowLink = page.getByRole('link', {name: 'View details for ' + snowName});
  await snowLink.click();
  assert.equal(page.url(), recordURL);
  await dialog.getByRole('heading', {name: snowName, exact:true}).waitFor();
  if (browserName !== 'firefox') {
    await context.grantPermissions(['clipboard-read','clipboard-write'], {origin: address.origin});
    await dialog.getByRole('button', {name:'Copy record link'}).click();
    await dialog.getByRole('status').filter({hasText:'link copied'}).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), recordURL);
  }
  await page.goBack();
  await dialog.waitFor({state:'hidden'});
  await page.goForward();
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await snowLink.evaluate(link => link === document.activeElement), true);

  const direct = await context.newPage();
  try {
    const incoming = new URL(recordURL);
    incoming.searchParams.set('utm_source','review');
    await direct.goto(incoming.href);
    await direct.getByRole('dialog').getByRole('heading', {name:snowName, exact:true}).waitFor();
    await direct.reload();
    const reopened = direct.getByRole('dialog');
    await reopened.waitFor();
    await direct.evaluate(() => Object.defineProperty(navigator, 'clipboard', {value:undefined, configurable:true}));
    await reopened.getByRole('button', {name:'Copy record link'}).click();
    const field = reopened.getByRole('textbox', {name:'Record URL to copy'});
    assert.equal(await field.inputValue(), recordURL);
    assert.equal(await field.evaluate(e => e.selectionEnd - e.selectionStart), recordURL.length);
    await reopened.getByRole('button', {name:'Close record details'}).click();
    await reopened.waitFor({state:'hidden'});
    assert.equal(new URL(direct.url()).hash, '#inventory');
    await direct.goto(new URL('#inventory?record=unknown_record_id',address).href);
    await direct.locator('#unknown-record').waitFor();
    assert.equal(await reopened.isVisible(), false);
    await direct.goto(new URL('#inventory?record=gleam_v4_2a_actual_evaporation',address).href);
    await reopened.getByRole('heading',{name:'GLEAM v4.2a · actual evapotranspiration',exact:true}).waitFor();
    assert.ok(await reopened.locator('a[href="https://zenodo.org/records/14724263"]').count());
    assert.match(await reopened.textContent(),/approval for commercial use/);
  } finally {
    await direct.close();
  }
  await snowLink.click();
  await dialog.getByRole('button', {name:'Check this record at a site'}).click();
  await page.locator('#sc-detail').getByRole('heading', {name:snowName, exact:true}).waitFor();
}

async function checkProjectReturn(page) {
  await page.getByRole('button', {name:'USGS streamflow', exact:true}).click();
  const example = page.getByRole('region', {name:'Retrieved data preview'});
  await example.waitFor();
  const original = await example.innerText();
  await page.locator('.sc-project-tools summary').click();
  await page.getByRole('button', {name:'Create project link'}).click();
  await page.waitForURL(url => url.hash.startsWith('#site-check?project='));
  const projectURL = page.url();
  await page.getByRole('button', {name:'View full inventory record'}).click();
  await page.getByRole('dialog').waitFor();
  assert.equal(new URL(page.url()).hash, '#inventory?record=usgs_streamflow');
  await page.getByRole('button', {name:'Close record details'}).click();
  await page.waitForURL(projectURL);
  await example.waitFor();
  assert.equal(await example.innerText(), original);
}

async function checkOffline(browser) {
  const context = await browser.newContext({offline:true});
  try {
    const page = await context.newPage();
    const entry = require('node:url').pathToFileURL(require('node:path').resolve(__dirname, '../index.html'));
    await page.goto(new URL(snowFragment,entry).href);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('heading', {name:snowName, exact:true}).waitFor();
    assert.equal(await dialog.locator('.swe-inspected strong').innerText(),'609 mm');
    await dialog.getByRole('button', {name:'Close record details'}).click();
    await page.getByLabel('Hazard group', {exact:true}).selectOption('snow');
    await page.getByRole('link', {name:'View details for ' + snowName}).click();
    await dialog.waitFor();
    assert.equal(page.url(), new URL(snowFragment,entry).href);
    const filtered = await context.newPage();
    await filtered.goto(new URL('#inventory?group=snow',entry).href);
    assert.deepEqual((await cards(filtered)).sort(),[...groups.find(g => g.id === 'snow').products].sort());
    await page.goto(new URL('#site-check',entry).href);
    await page.getByRole('button',{name:'CO-OPS water level',exact:true}).click();
    const utcNote=page.locator('#sc-coops-date-note');
    assert(await utcNote.isVisible());
    assert.match(await utcNote.innerText(),/previous UTC date.*next UTC date/i);
    for(const field of ['#sc-start','#sc-end']){
      assert.match(await page.locator(field).getAttribute('aria-describedby'),/\bsc-coops-date-note\b/);
    }
    await page.locator('#sc-keep-result').click();
    await page.getByRole('heading',{name:'Kept results (1)'}).waitFor();
    await page.locator('.sc-project-tools summary').click();
    const project=await downloadBytes(page,page.getByRole('button',{name:'Download project file'}));
    const screeningFile=await downloadBytes(page,page.getByRole('button',{name:'Export screening evidence (JSON)'}));
    await filtered.goto(new URL('#site-check',entry).href);
    await filtered.locator('.sc-project-tools summary').click();
    await filtered.locator('#sc-project-file').setInputFiles({name:'site-screen.json',mimeType:'application/json',buffer:screeningFile});
    await filtered.locator('.sc-project-message').filter({hasText:/inventory-project\.json.*screening evidence/i}).waitFor();
    await filtered.locator('#sc-project-file').setInputFiles({name:'battery.json',mimeType:'application/json',buffer:project});
    const kept=filtered.locator('#sc-kept-results');
    await kept.locator('summary').filter({hasText:/8518750.*MSL/}).click();
    assert.match(await kept.innerText(),/3\.501/);
    assert.match(await kept.innerText(),/verified six-minute/);
    assert.doesNotMatch(await kept.innerText(),/Presumed zero/);
    const saved=JSON.parse(await downloadBytes(filtered,filtered.getByRole('button',{name:'Export screening evidence (JSON)'})));
    assert.deepEqual(saved.keptResults,JSON.parse(project).keptResults);
    const legacy=JSON.parse(project),era=products.find(p=>p.product_id==='era5_land_water_balance');
    delete legacy.sharedInputEvidence; // v0.3 project files carried the plain sharedInputs list.
    const screening={...legacy.keptResults[0],kind:'Catalog screening',productId:era.product_id,productName:era.product_name,edition:era.version,facts:[['Screening','Check date and area']]};
    delete screening.observations;delete screening.observationsSha256; // v0.3 catalog results never carried station readings.
    legacy.keptResults=[screening,{...screening,edition:'Different edition'}];
    await filtered.locator('#sc-project-file').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))});
    await kept.getByRole('heading',{name:'Kept results (2)'}).waitFor();
    const keptCards=kept.locator('.sc-kept-item');
    await keptCards.first().locator('summary').click();
    assert.ok((await keptCards.first().innerText()).includes(era.units));
    assert.equal(await keptCards.first().getByText('Current catalog details for this edition').count(),1);
    assert.equal(await keptCards.last().getByText('Current catalog details for this edition').count(),0);
  } finally {
    await context.close();
  }
}

async function checkObservationGap(page) {
  const saved = examples.find(example => example.productId === 'ghcn_daily');
  // Remove the middle day from a preserved NOAA response to create a known gap.
  const rows = JSON.parse(saved.result.rawText).filter(row => row.DATE !== '2020-07-02');
  const raw = JSON.stringify(rows);
  await page.route('https://www.ncei.noaa.gov/access/services/data/v1?*', route =>
    route.fulfill({contentType:'application/json', body:raw}));
  await page.getByRole('button', {name:'GHCN-Daily', exact:true}).click();
  await page.getByText('Change station', {exact:true}).click();
  await page.getByRole('button', {name:'Retrieve 3-day preview', exact:true}).click();
  const preview = page.getByRole('region', {name:'Retrieved data preview'});
  await preview.getByText('Live provider response', {exact:true}).waitFor();
  await preview.getByRole('button', {name:'Daily maximum temperature', exact:true}).click();
  const chart = preview.locator('.sc-chart');
  const gap = chart.locator('[data-missing="absent timestamp"]');
  assert.match(await gap.locator('title').textContent(), /2020-07-02/);
  assert.equal(await chart.locator('[data-observation-line]').count(), 0);
  const marks = chart.locator('[data-observation]');
  assert.equal(await marks.count(), rows.length);
  for (const [index, row] of rows.entries()) {
    assert.equal(await marks.nth(index).getAttribute('data-time'), row.DATE);
  }
  await preview.getByRole('button', {name:'Daily precipitation', exact:true}).click();
  assert.equal(await chart.getAttribute('data-chart-kind'), 'bars');
  assert.match(await chart.locator('.sc-chart-completeness').innerText(), /2 of 3 days/);
  assert.equal(await chart.locator('[data-zero="true"]').getAttribute('data-time'), '2020-07-03');
  assert.match(await gap.locator('title').textContent(), /2020-07-02/);
  const bytes = await downloadBytes(page, preview.getByRole('button', {name:'Download original JSON'}));
  assert.deepEqual(bytes, Buffer.from(raw));
}

async function checkHucDirectory(context) {
  const page = await context.newPage();
  const units = [['06030006','Bear'],['03140104','Blackwater'],['03160103','Buttahatchee'],
    ['03150202','Cahaba'],['03130012','Chipola'],['03140305','Escambia'],['03170008','Escatawpa'],
    ['03150204','Lower Alabama'],['03150203','Middle Alabama']];
  const requests = [], geometryRequests = [];
  const alabama = "states LIKE '%AL%'", prefixSearch = "huc8 LIKE '03%' AND " + alabama;
  const geometryFor = id => {
    const west = id === '03150204' ? -87.7 : -87.1;
    return require('../src/geometry.js').rectangle(west,32,west+.1,32.1);
  };
  let failNext = true;
  let releaseFirstPage;
  const firstPage=new Promise(resolve=>{releaseFirstPage=resolve;});
  try {
    await page.route('https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query?*', async route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('returnGeometry') === 'true') {
        const [huc8,name] = units.find(([id]) => q.get('where') === "huc8='" + id + "'");
        geometryRequests.push(huc8);
        return route.fulfill({json:{type:'FeatureCollection',features:[{type:'Feature',properties:{huc8,name,states:'AL'},geometry:geometryFor(huc8)}]}});
      }
      requests.push(q);
      if(requests.length===1)await firstPage;
      const offset = Number(q.get('resultOffset')), limit = Number(q.get('resultRecordCount'));
      if (offset && failNext) {failNext = false; return route.fulfill({status:503,body:'Service unavailable'});}
      const matches = q.get('where') === alabama ? units : q.get('where') === prefixSearch ? units.filter(([id]) => id.startsWith('03')) : [];
      const features = matches.slice(offset,offset+limit).map(([huc8,name]) => ({attributes:{huc8,name,states:'AL'}}));
      return route.fulfill({json:{features,exceededTransferLimit:matches.length>offset+limit}});
    });
    await page.goto(new URL('#site-check',address).href);
    await page.locator('#sc-mode').selectOption('area');
    await page.getByLabel('Hydrologic unit level').selectOption('huc8');
    await page.locator('#sc-area-state').selectOption({label:'Alabama'});
    await page.getByRole('button',{name:'Find boundaries'}).click();
    await page.getByRole('button',{name:'Find boundaries'}).click();
    releaseFirstPage();
    const list = page.getByRole('list',{name:'Hydrologic unit results'});
    await list.getByRole('button',{name:/Cahaba.*03150202/}).waitFor();
    const first = list.getByRole('button').first(), next = page.getByRole('button',{name:'Next page of hydrologic units'});
    assert.equal(await list.getByRole('button').count(),6);
    await first.focus(); await first.press('Tab');
    assert.match(await page.locator(':focus').innerText(), /Blackwater/);
    await next.press('Enter');
    await page.getByText(/Boundary provider returned HTTP 503/).waitFor();
    assert.match(await first.innerText(),/Bear/);
    await next.press('Enter');
    await list.getByRole('button',{name:/Escatawpa.*03170008/}).waitFor();
    assert.equal(await next.isDisabled(),true);
    assert.match(await page.locator(':focus').innerText(),/Escatawpa/);
    await page.getByRole('button',{name:'Previous page of hydrologic units'}).click();
    await list.getByRole('button',{name:/Bear.*06030006/}).waitFor();
    assert.equal(requests.filter(q=>q.get('resultOffset')==='0').length,1,'Duplicates and returning to a HUC page reuse its listing');
    await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+11*60*1000;});
    await page.getByRole('button',{name:'Find boundaries'}).click();
    await list.getByRole('button',{name:/Bear.*06030006/}).waitFor();
    assert.equal(requests.filter(q=>q.get('resultOffset')==='0').length,2,'An expired listing is requested again');
    const text = page.getByLabel('Hydrologic unit name or code'), level = page.getByLabel('Hydrologic unit level');
    await text.fill('03'); await text.press('Enter');
    await list.getByRole('button',{name:/Blackwater/}).waitFor();
    await next.click();
    const pageCodes = ['03150204','03150203'];
    await list.locator('[data-huc="03150204"]').waitFor();
    const listingCount = requests.length;
    for (const id of pageCodes) {
      await list.locator('[data-huc="'+id+'"]').click();
      await page.getByText('Boundary accepted. Check site to apply it.',{exact:true}).waitFor();
      await page.locator('#sc-run').click();
      await page.getByText('Boundary applied to this site check.',{exact:true}).waitFor();
      assert(await list.isVisible(),'Check site must keep the current HUC search results available for another selection');
      assert.deepEqual(await list.getByRole('button').evaluateAll(rows => rows.map(row=>row.dataset.huc)),pageCodes);
      assert.equal(await list.locator('[aria-current="true"]').getAttribute('data-huc'),id);
      assert.equal(await page.locator('.sc-huc-pager span').innerText(),'Page 2');
      assert.equal(await text.inputValue(),'03');
      assert.equal(await level.inputValue(),'huc8');
      assert.equal(await page.locator('#sc-area-state option:checked').innerText(),'Alabama');
      const menu = page.locator('.sc-project-tools');
      if (!await menu.evaluate(el=>el.open)) await menu.locator('summary').click();
      const {query} = JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Download project file'})));
      assert.equal(query.areaSource.id,id);
      assert.deepEqual(query.geometry,geometryFor(id),'The applied project must contain the selected basin polygon');
      const listing = new URL(query.areaSource.searchRequests[0].url).searchParams;
      assert.equal(listing.get('where'),prefixSearch);
      assert.equal(listing.get('resultOffset'),'6');
    }
    assert.equal(requests.length,listingCount,'Applying either HUC reuses the displayed page');
    assert.deepEqual(geometryRequests,pageCodes,'Each chosen boundary was loaded once');
    await page.locator('#sc-area-state').selectOption({label:'Maryland'});
    assert.equal(await list.count(),0);
    await page.getByLabel('Hydrologic unit name or code').press('Enter');
    await page.getByText(/HUC8 · Maryland.*USGS returned no matches/).waitFor();
    await text.fill('03150202'); await page.locator('#sc-area-state').selectOption({label:'Alabama'});
    assert.equal(await text.inputValue(),'');
    await text.fill('0315'); await level.selectOption('huc10');
    assert.equal(await text.inputValue(),'0315');
    await text.fill('0315020209'); await level.selectOption('huc8');
    assert.equal(await text.inputValue(),'');
    assert.ok(requests.every(q => q.get('returnGeometry') === 'false'));
  } finally {await page.close();}
}

async function checkPlaceSearchRecovery(context) {
  const page=await context.newPage();
  try {
    let availableLayers=0;
    await page.route('**/tigerWMS_ACS2026/MapServer/*/query?*',route=>{
      if (!availableLayers || (availableLayers===1 && route.request().url().includes('/28/'))) return route.fulfill({status:503,body:'Service unavailable'});
      const features=route.request().url().includes('/28/') ? [{attributes:{GEOID:'2360545',NAME:'Portland city',STATE:'23'}}] : [];
      return route.fulfill({json:{features}});
    });
    await page.goto(new URL('#site-check',address).href);
    await page.locator('#sc-mode').selectOption('area');
    await page.locator('#sc-area-method').selectOption('named');
    await page.locator('#sc-area-kind').selectOption('place');
    await page.locator('#sc-area-state').selectOption('23');
    await page.locator('#sc-area-text').fill('Portland');
    const find=page.getByRole('button',{name:'Find boundaries'});
    await find.click();await page.getByText(/Both place layers failed/).waitFor();
    availableLayers=1;
    await find.click();await page.getByText(/No matches confirmed/).waitFor();
    await page.getByText('Boundary search scope',{exact:true}).click();
    await page.getByText(/The incorporated-place search was incomplete/).waitFor();
    availableLayers=2;
    await find.click();await page.locator('#sc-area-match').waitFor();
    assert.match(await page.locator('#sc-area-match').textContent(),/Portland city, Maine/);
  } finally {await page.close();}
}

async function checkHydrologicUnit(context) {
  const raw = gunzipSync(readFileSync(join(__dirname,'fixtures/wbd/pimmit-huc12-screening.geojson.gz')));
  const attrs = JSON.parse(raw).features[0].properties;
  const points = [];
  let failFullRequest;
  const firstFullResponse = new Promise(resolve => {failFullRequest = resolve;});
  let fullRequests = 0;
  let screeningRequests = 0;
  const page = await context.newPage();
  try {
    await page.route('https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/6/query?*', async route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has('geometry')) {
        points.push(params.get('geometry'));
        const features = points.at(-1)==='0,0' ? [] : [{attributes:attrs},{attributes:{...attrs,huc12:'020700100104',name:'Adjacent unit'}}];
        return route.fulfill({json:{features}});
      }
      if (params.get('where')?.startsWith('UPPER(name)')) return route.fulfill({status:503,body:'Service unavailable'});
      if (params.get('f')==='geojson' && params.get('where')?.includes('020700100104')) {
        const adjacent = {type:'Feature',properties:{...attrs,huc12:'020700100104',name:'Adjacent unit'},
          geometry:{type:'Polygon',coordinates:[[[0,0],[2,0],[2,2],[1,2],[1,3],[1,2],[0,2],[0,0]]]}};
        return route.fulfill({json:{type:'FeatureCollection',features:[adjacent]}});
      }
      if (params.get('f') === 'geojson' && !params.has('maxAllowableOffset') && ++fullRequests === 1) {
        await firstFullResponse;
        return route.fulfill({status:503,body:'Service unavailable'});
      }
      if(params.get('f')==='geojson' && params.has('maxAllowableOffset'))screeningRequests++;
      const body = params.get('f') === 'geojson' ? raw : JSON.stringify({features:[{attributes:attrs}]});
      return route.fulfill({contentType:'application/json',body});
    });
    await page.goto(new URL('#site-check',address).href);
    await page.locator('#sc-mode').selectOption('area');
    assert.equal(await page.getByLabel('Choose area source').inputValue(),'huc');
    assert.equal(await page.getByLabel('Hydrologic unit level').inputValue(),'huc12');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    await page.getByLabel('Hydrologic unit name or code').fill('Pimmit Run');
    await page.getByRole('button',{name:'Find boundaries',exact:true}).click();
    await page.getByText(/Try the complete HUC code or choose a location on the map/).waitFor();
    await page.getByLabel('Hydrologic unit name or code').fill(attrs.huc12);
    await page.getByRole('button',{name:'Find boundaries',exact:true}).click();
    await page.getByRole('button',{name:/Pimmit Run-Potomac River.*020700100103.*DC, MD, VA/}).click();
    await page.getByText('Boundary accepted. Check site to apply it.',{exact:true}).waitFor();
    assert.match(await page.locator('#sc-check-guidance').textContent(),/Ready to check HUC12.*Pimmit/);
    const sourceLink=page.locator('.sc-area-selection').getByRole('link',{name:'Boundary source ↗'});
    assert(await sourceLink.evaluate(el=>el.previousElementSibling?.tagName==='A' && parseFloat(getComputedStyle(el).marginInlineStart)>0));
    await page.locator('#sc-run').click();
    await page.getByText('Boundary applied to this site check.',{exact:true}).waitFor();
    const detail = page.getByLabel('WBD boundary detail');
    const accepted = page.getByText('Boundary accepted. Check site to apply it.',{exact:true});
    await detail.selectOption('full');
    await page.getByText('Loading and validating the selected boundary…',{exact:true}).waitFor();
    const run=page.locator('#sc-run');
    assert(await run.isEnabled());await run.click();
    assert(await run.isDisabled());assert.match(await page.locator('#sc-check-guidance').textContent(),/will run when/);
    failFullRequest();
    await page.getByText(/Boundary not loaded.*selected boundary is still HUC12.*USGS screening geometry/).waitFor();
    assert.match(await page.locator('#sc-check-guidance').textContent(),/Check did not run/);
    assert(await run.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }),'Keep the outcome visible where the user requested the check');
    assert.equal(await detail.inputValue(),'screening');
    assert.equal(await page.locator('#sc-run').isEnabled(),true);
    await detail.selectOption('full');
    await accepted.waitFor();
    await page.locator('#sc-run').click();
    await page.locator('.sc-project-tools summary').click();
    const full = JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Download project file'})));
    assert.equal(full.query.areaSource.maxAllowableOffsetDegrees,0);
    assert.equal(full.query.areaSource.id,attrs.huc12);
    await page.locator('.sc-project-tools summary').click();
    await detail.selectOption('screening');
    await accepted.waitFor();
    assert.equal(fullRequests,2,'Retry a failed full-detail request');
    assert.equal(screeningRequests,1,'Full detail and screening keep distinct verified polygons');
    await page.locator('#sc-run').click();
    await page.locator('#sc-huc-location summary').click();
    assert.equal(await page.locator('#sc-huc-lat').inputValue(),'');
    await page.locator('#sc-huc-find').click();
    await page.getByText(/Enter latitude from/).waitFor();
    assert.deepEqual(points,[]);
    await page.locator('#sc-huc-pick').click();
    await page.locator('#sc-project-map').press('Escape');
    assert.equal(await page.locator('#sc-huc-pick').getAttribute('aria-pressed'),'false');
    await page.locator('#sc-huc-pick').click();
    await page.locator('#sc-project-map').click({position:{x:130,y:106}});
    await page.getByText(/HUC12 at .*2 matches/).waitFor();
    const coordinate = async axis => Number(await page.locator('#sc-huc-'+axis).inputValue());
    assert.equal(points.at(-1),[await coordinate('lon'),await coordinate('lat')].join(','));
    assert.notEqual(points.at(-1),'-77.04,38.9');
    assert.equal(await page.getByRole('button',{name:/Adjacent unit/}).getAttribute('aria-current'),null);
    assert.equal(await page.locator('#sc-mode').inputValue(),'area');
    // Finishing an earlier area check must preserve a newer lookup pin.
    await page.locator('#sc-run:not([aria-busy])').waitFor({state:'attached'});
    assert.equal(await page.locator('.sc-huc-pin').count(),1);
    await page.getByRole('button',{name:/Adjacent unit/}).click();
    await page.getByText(/Boundary not loaded.*Try Full USGS geometry for this unit/).waitFor();
    assert.match(await page.locator('.sc-area-name').innerText(),/Pimmit/);
    await page.locator('#sc-huc-lat').fill('0');
    await page.locator('#sc-huc-lon').fill('0');
    await page.locator('#sc-huc-lon').press('Enter');
    await page.getByText(/HUC12 at 0°, 0°.*USGS returned no matches/).waitFor();
    assert.equal(points.at(-1),'0,0');
    assert.equal(await page.getByRole('list',{name:'Hydrologic unit results'}).count(),0);
    assert.match(await page.locator('.sc-area-name').innerText(),/Pimmit/);
    assert.equal(await page.locator('#sc-check-guidance').textContent(),'');
    await page.getByRole('button',{name:'All datasets',exact:true}).click();
    await page.locator('.sc-project-tools summary').click();
    await page.getByRole('button',{name:'Create project link'}).click();
    await page.locator('.sc-project-message').filter({hasText:/project file/i}).waitFor();
    const sharedHuc=new URL(page.url()).hash;
    assert.ok(sharedHuc.includes('climate-inventory-huc-link') && sharedHuc.length<1200);
    await page.reload();
    await page.getByText('Shared USGS boundary retrieved and verified.',{exact:true}).waitFor();
    const projectBytes = await downloadBytes(page,page.getByRole('button',{name:'Download project file'}));
    const project = JSON.parse(projectBytes);
    assert.equal(project.query.areaSource.id,attrs.huc12);
    assert.equal(project.query.areaSource.maxAllowableOffsetDegrees,0.00001);
    const csvButton = page.getByRole('button',{name:'Download screening results (CSV)'});
    const csv = (await downloadBytes(page,csvButton)).toString('utf8');
    assert.ok(csv.includes('HUC code') && csv.includes(attrs.huc12) && csv.includes(project.query.areaSource.geometrySha256));
    const records=JSON.parse(execFileSync('python',['-c','import sys,io,csv,json;print(json.dumps(list(csv.DictReader(io.TextIOWrapper(sys.stdin.buffer,encoding="utf-8-sig",newline="")))))'],{input:csv}));
    for(const row of records){
      const p=products.find(p=>p.product_id===row['Product ID']);
      assert.deepEqual([row.vertical_reference,row.terms_id,row.commercial_use_status,row.redistribution_status],
        [p.vertical_reference||'',p.license_id,p.commercial_use_status,p.redistribution_status]);
    }
    const level = page.getByLabel('Hydrologic unit level');
    const unitCode = page.getByLabel('Hydrologic unit name or code');
    const restoredRegion = {...project,query:{...project.query,areaName:'Saved region',areaSource:{kind:'huc4',id:'0207',maxAllowableOffsetDegrees:0.003}}};
    await page.getByLabel('Choose area source').selectOption('upload');
    await page.locator('#sc-project-file').setInputFiles({name:'region.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(restoredRegion))});
    await page.locator('.sc-area-selection').getByText(/Saved project reports HUC4 0207/).waitFor();
    assert.match(await page.locator('.sc-area-selection').innerText(),/does not match its recorded checksum/);
    assert.equal(await level.inputValue(),'huc4');
    assert.equal(await unitCode.inputValue(),'0207');
    assert.match(await detail.locator('option:checked').textContent(),/0\.003°/);
    await page.locator('#sc-project-file').setInputFiles({name:'reopen.json',mimeType:'application/json',buffer:projectBytes});
    await page.locator('.sc-area-selection').getByText(/match an independently verified USGS WBD geometry/i).waitFor();
    const reopened = JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Download project file'})));
    assert.deepEqual(reopened.query.geometry,project.query.geometry);
    assert.equal(reopened.query.areaSource.hucKind,'huc12');
    assert.equal(reopened.query.areaSource.kind,'project-link');
    assert.equal(reopened.query.areaSource.footprintVerified,true);
    assert.equal(await level.inputValue(),'huc12');
    assert.equal(await unitCode.inputValue(),attrs.huc12);
    assert.equal(await page.locator('#sc-huc-lat').inputValue(),'');
    await checkDetailedProjectDownload(context,project);
    await page.locator('#sc-mode').selectOption('point');
    await page.locator('#sc-lat').fill('45.04315');
    await page.locator('#sc-lon').fill('-116.13253');
    await page.locator('#sc-mode').selectOption('area');
    assert.equal(await page.locator('#sc-huc-location').evaluate(el=>el.open),true);
    assert.equal(await coordinate('lat'),45.04315);
    assert.equal(await coordinate('lon'),-116.13253);
    assert.equal(points.at(-1),'0,0');
    await page.locator('#sc-huc-find').click();
    await page.getByText(/HUC12 at 45.04315°, -116.13253°.*2 matches/).waitFor();
    assert.equal(points.at(-1),'-116.13253,45.04315');
  } finally {
    await page.close();
  }
}

async function checkDetailedProjectDownload(context,project) {
  const vertices=99000;
  const ring=Array.from({length:vertices},(_,i)=>{
    const angle=2*Math.PI*i/vertices;
    return [-77.13+0.19*Math.cos(angle),39.08+0.16*Math.sin(angle)];
  });
  ring.push(ring[0]);
  const query={...project.query,areaName:'Detailed project',areaSource:null,geometry:{type:'Polygon',coordinates:[ring]}};
  const older=Buffer.from(JSON.stringify({...project,query},null,2));
  assert.ok(older.length>8*1024*1024);
  const page=await context.newPage();
  try {
    await page.goto(new URL('#site-check',address).href);
    await page.locator('.sc-project-tools summary').click();
    await page.locator('#sc-project-file').setInputFiles({name:'older-project.json',mimeType:'application/json',buffer:older});
    await page.locator('.sc-project-message').filter({hasText:/Project opened/}).waitFor({timeout:60000});
    const bytes=await downloadBytes(page,page.getByRole('button',{name:'Download project file'}));
    assert.ok(bytes.length<8*1024*1024);
    const saved=JSON.parse(bytes);
    assert.ok(saved.inventoryBuild.id);
    assert.deepEqual(saved.query.geometry,query.geometry);
  } finally {await page.close();}
}

async function checkFloodDepth(context) {
  const page = await context.newPage();
  try {
    await page.goto(new URL('#inventory?record=jrc_glofas_rp100_depth',address).href);
    await page.getByRole('dialog').getByRole('button',{name:'Check this record at a site'}).click();
    const notice=page.locator('.sc-access-notice');
    assert.ok(await notice.isVisible());
    const text=(await notice.innerText()).replace(/\s+/g,' ');
    assert.equal(text,require('../data/access.json').profiles.jrc_glofas_rp100_depth.accessNotice);
    assert.match(text,/maintenance page.*GeoTIFF and both masks/);
    await page.getByRole('button',{name:'Show download files'}).click();
    for(const mask of ['Permanent-water masks','Spurious-depth masks']){
      assert.ok(await page.locator('.sc-access-output').getByRole('link',{name:new RegExp(mask)}).isVisible());
    }
    const row = page.locator('.sc-file-row');
    await row.getByRole('heading',{name:'ID55_N40_W80_RP100_depth.tif'}).waitFor();
    const url = await row.getByRole('link',{name:/Download \/ open data/}).getAttribute('href');
    assert.match(url,/\/RP100\/ID55_N40_W80_RP100_depth\.tif$/);
    const manifest = JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Save file link + manifest'})));
    assert.deepEqual(manifest.files.map(f=>f.url),[url]);
  } finally { await page.close(); }
}

async function checkSnowMap(context) {
  const example = require('../data/brundage-swe.json');
  const page = await context.newPage();
  try {
    await page.goto(new URL('#inventory?record=nohrsc_snodas_daily_swe',address).href);
    const chart = page.locator('dialog .swe-example'), svg = chart.locator('svg');
    const reading = chart.locator('.swe-inspected strong');
    assert.equal(await reading.innerText(),'609 mm');
    assert.match(await chart.locator('.swe-position').innerText(),/row 939, col 1032/);
    assert.ok((await chart.innerText()).includes('24.0 in (609.6 mm)'));
    await chart.locator('[aria-label="Inspect cell east"]').press('Enter');
    assert.match(await chart.locator('.swe-position').innerText(),/row 939, col 1033/);
    const cells = example.grid.values;
    for (const [wanted,label] of [[0,'0 mm'],[null,'No data']]) {
      const row = cells.findIndex(values=>values.includes(wanted)), col=cells[row].indexOf(wanted);
      const size = await svg.boundingBox();
      await svg.click({position:{x:(col+.5)*size.width/cells[row].length,y:(row+.5)*size.height/cells.length}});
      assert.equal(await reading.innerText(),label);
    }
    await chart.getByRole('button',{name:'Station cell',exact:true}).click();
    assert.equal(await reading.innerText(),'609 mm');
    assert.equal(await chart.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await page.locator('dialog').getByRole('button',{name:'Check this record at a site'}).click();
    await page.getByText('Explore the Brundage snow map example',{exact:true}).click();
    assert.equal(await page.locator('#sc-detail .swe-inspected strong').innerText(),'609 mm');
  } finally {await page.close();}
}

async function checkGriddedSnow(context) {
  const page = await context.newPage();
  try {
    await page.goto(new URL('#inventory?record=nohrsc_snodas_daily_swe',address).href);
    await page.getByRole('dialog').getByRole('button',{name:'Check this record at a site'}).click();
    await page.getByRole('button',{name:'Show download steps'}).click();
    await page.getByText('Optional project records and request details',{exact:true}).click();
    const manifest=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Save access manifest'})));
    assert.equal(manifest.productId,'nohrsc_snodas_daily_swe');
    assert.equal(manifest.requests.length,3);
    assert.match(manifest.requests[0].url,/\/masked\/2020\/07_Jul\/SNODAS_20200701\.tar$/);
    assert.equal(manifest.transferSummary.unknownCount,3);
  } finally { await page.close(); }
}

async function checkStationSnow(context) {
  const page=await context.newPage();
  try {
    await page.goto(new URL(snowFragment,address).href);
    await page.getByRole('dialog').getByRole('button',{name:'Check this record at a site'}).click();
    for(const [key,value] of Object.entries({lat:'45.04315',lon:'-116.13253',radius:'0',start:'2024-04-01',end:'2024-04-03'})) {
      await page.locator('#sc-'+key).fill(value);
    }
    await page.locator('#sc-run').click();
    await page.getByText(/^Browse or filter \d+ sources$/).click();
    await page.locator('[data-product="nrcs_snotel_daily_swe"]').click();
    const select=page.locator('#sc-access-option-stationTriplet');
    assert.equal(await select.evaluate(el=>el.labels[0].textContent),'SNOTEL station');
    assert.deepEqual(await select.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),['','370:ID:SNTL']);
    await select.focus();
    await select.press('ArrowDown');
    await page.keyboard.press('Tab');
    assert.equal(await select.inputValue(),'370:ID:SNTL');
    const detail=page.locator('#'+await select.getAttribute('aria-describedby'));
    assert.equal(await detail.innerText(),await select.locator('option:checked').innerText());
    assert.match(await detail.innerText(),/Brundage Reservoir.*6280 ft.*1985-10-01/i);
    assert.ok(await detail.evaluate(el=>el.clientWidth>0 && el.scrollWidth<=el.clientWidth && el.clientWidth<=innerWidth));
    await page.getByRole('button',{name:'Show download steps'}).click();
    const link=page.getByRole('link',{name:/Open daily SWE/});
    const href=await link.getAttribute('href');
    const expected=require('../docs/evidence/snotel/receipts.json').find(r=>r.file==='brundage-daily-wteq.json');
    assert.equal(href,expected.url);
    await page.getByText('Optional project records and request details',{exact:true}).click();
    const manifest=JSON.parse(await downloadBytes(page,page.getByRole('button',{name:'Save access manifest'})));
    assert.equal(manifest.station.id,'370:ID:SNTL');assert.equal(manifest.requests[0].url,href);
    await page.locator('#sc-start').fill('2023-12-31');
    assert.equal(await link.isVisible(),false);
    await page.locator('#sc-run').click();
    await page.evaluate(()=>window.SiteCheck.selectProduct('nrcs_snotel_daily_swe'));
    await select.selectOption('370:ID:SNTL');
    assert.match(await select.locator('option:checked').innerText(),/6280 ft.*1985-10-01/);
    await page.locator('#sc-prepare-access').click();
    assert.equal(await page.getByRole('link',{name:/Open daily SWE/}).count(),2);
    await page.getByText('Download multiple years with Python',{exact:true}).click();
    const script=await downloadBytes(page,page.getByRole('button',{name:'Download Python script',exact:true}));
    assert.match(script.toString(),/370-ID-SNTL_WTEQ_2023-12-31_2023-12-31/);
    assert.match(script.toString(),/370-ID-SNTL_WTEQ_2024-01-01_2024-04-03/);
    const saved=await downloadBytes(page,page.getByRole('button',{name:'Save these steps'}));
    assert.match(saved.toString(),/--confirm-transfer/);
  } finally { await page.close(); }
}

async function checkVerticalReference(context) {
  const page=await context.newPage();
  try {
    for(const [id,expected] of [['usgs_hwm_harvey_2017','NAVD 88'],['psmsl_rlr','Revised Local Reference'],
      ['swot_raster_d','EGM2008'],['jrc_glofas_rp100_depth','modeled ground']]){
      await page.goto(new URL('#inventory?record='+id,address).href);
      const section=page.getByRole('dialog').locator('section').filter({has:page.getByRole('heading',{name:'Vertical reference',exact:true})});
      assert.ok((await section.innerText()).includes(expected));
      assert.ok(await section.getByRole('link').count());
    }
  } finally {await page.close();}
}

async function checkComparison(browser) {
  const page=await browser.newPage({viewport:{width:375,height:812}});
  const fresh=await browser.newPage();
  try {
    const ids=['chirps_v3_daily_rnl','gpm_imerg_final_v07b','gpcc_monthly_v2025'];
    const selected=ids.map(id=>products.find(p=>p.product_id===id));
    await page.goto(new URL('#inventory?group=precipitation',address).href);
    await page.locator('#results [data-id="'+ids[0]+'"] .compare-check').check();
    await page.locator('#comparison > summary').click();
    assert.equal(await page.locator('#copy-comparison').isDisabled(),true);
    for(const id of ids.slice(1))await page.getByLabel('Add a dataset').selectOption(id);
    const table=page.locator('#compare-table');
    const periods=page.locator('#compare-periods');
    assert.deepEqual(await periods.locator('[data-product] h4').allTextContents(),selected.map(p=>p.product_name));
    assert.match(await periods.locator('.period-shared').innerText(),/1998-01-01 → 2025-09-30/);
    assert.ok((await periods.locator('[data-product="chirps_v3_daily_rnl"]').innerText()).includes('Last listed file'));
    assert.ok((await periods.locator('[data-product="gpm_imerg_final_v07b"]').innerText()).includes('2025-09-30'));
    assert.equal(await periods.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.equal(await table.getAttribute('aria-label'),'Dataset comparison');
    const readRow=label=>table.locator('tbody tr').evaluateAll((rows,key)=>{
      const match=rows.find(row=>row.querySelector('th[scope="row"]')?.textContent===key);
      return Array.from(match?.querySelectorAll('td')||[],cell=>cell.textContent);
    },label);
    assert.deepEqual(await readRow('Temporal scale'),selected.map(p=>p.temporal_support));
    assert.deepEqual(await readRow('Shared inputs and dependence'),selected.map(p=>p.dependence_notes));
    assert.ok((await readRow('Terms of use')).every((text,i)=>text.includes(selected[i].license_notes)));
    assert.equal(await table.evaluate(el=>el.scrollWidth>el.clientWidth),true);
    const fieldWidth=await table.evaluate(el=>el.querySelector('th').getBoundingClientRect().width/el.clientWidth);
    assert(fieldWidth<0.30,'The field column should leave most of the mobile table for the data.');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator('#group').selectOption('snow');
    assert.equal(await table.locator('thead th[scope="col"]').count(),4);
    await page.getByLabel('Add a dataset').selectOption('nohrsc_snodas_daily_swe');
    assert.equal(await page.getByLabel('Add a dataset').isDisabled(),true);
    assert.equal(await page.locator('#results [data-id="nrcs_snotel_daily_swe"] .compare-check').isDisabled(),true);
    await page.getByRole('button',{name:/Remove SNODAS daily gridded/}).click();
    assert.equal(await page.getByLabel('Add a dataset').isDisabled(),false);
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
    await page.getByRole('button',{name:'Copy comparison link'}).click();
    const url=await page.locator('#comparison').getByRole('textbox',{name:'Comparison URL to copy'}).inputValue();
    assert.deepEqual([...new URLSearchParams(new URL(url).hash.split('?')[1]).keys()],['compare']);
    await fresh.goto(url);
    assert.match(await fresh.locator('#compare-lineage').innerText(),/GPCC.*V2022/i);
    assert(await fresh.locator('#compare-lineage a[href^="https://"]').count()>0);
    assert.deepEqual(await fresh.locator('#compare-table thead a').allTextContents(),selected.map(p=>p.product_name));
    await fresh.locator('#compare-table thead a').first().click();
    await fresh.getByRole('dialog').getByRole('button',{name:'Close record details'}).click();
    await fresh.waitForURL(url);
    assert.equal(await fresh.locator('#compare-table tbody tr').count()>0,true);
    await fresh.goto(new URL('#inventory?compare=mcd64a1,ghcn_daily',address).href);
    const blocked=fresh.locator('#compare-periods .period-shared-note');
    assert.match(await blocked.innerText(),/GHCN-Daily.*selected station/);
    assert.doesNotMatch(await blocked.innerText(),/MODIS|release|end date/);
    await fresh.goto(new URL('#inventory?compare=psmsl_rlr,jrc_glofas_rp100_depth,psmsl_rlr,unlisted',address).href);
    assert.equal(await fresh.locator('#compare-periods .period-track').count(),0);
    assert.match(await fresh.locator('#compare-periods').innerText(),/100-year flood scenario/);
    assert.equal(await fresh.locator('#compare-table thead a').count(),2);
    await fresh.locator('#view-status').filter({hasText:/Unavailable selections.*compare/}).waitFor();
    assert.ok((await fresh.locator('#compare-table').innerText()).includes('Revised Local Reference'));
    await fresh.getByRole('button',{name:/Remove JRC global river flood depth/}).click();
    assert.equal(await fresh.locator('#compare-table').isVisible(),false);
    assert.equal(await fresh.locator('#compare-periods').isVisible(),false);
  } finally {await fresh.close();await page.close();}
}

async function main() {
  const browser = browserName === 'firefox' ? await firefox.launch() :
    await chromium.launch(browserName === 'chromium' ? {} : {channel:browserName});
  try {
    const context = await browser.newContext({viewport:{width:375,height:812}});
    const errors = [];
    context.on('weberror', e => errors.push(e.error().message));
    const page = await context.newPage();
    await page.goto(new URL('#inventory',address).href);
    await checkFilters(page);
    await checkRecord(page,context);
    await page.setViewportSize({width:1280,height:850});
    await checkProjectReturn(page);
    await checkObservationGap(page);
    await checkHucDirectory(context);
    await checkPlaceSearchRecovery(context);
    await checkHydrologicUnit(context);
    await checkSnowMap(context);
    await checkFloodDepth(context);
    await checkGriddedSnow(context);
    await checkStationSnow(context);
    await checkVerticalReference(context);
    await checkSharedInventory(browser);
    await checkPublishedWorkflows(context);
    await checkDiscoveryFilters(browser);
    await checkComparison(browser);
    await require('./gfm-scenes-browser.cjs')(browser,address);
    await require('./gauge-area-browser.cjs')(browser,address,downloadBytes);
    await require('./station-coverage-browser.cjs')(browser,address,downloadBytes);
    await require('./kept-comparison-browser.cjs')(browser,address,downloadBytes);
    await require('./keep-workflow-browser.cjs')(browser,address,downloadBytes);
    await require('./project-handoff-browser.cjs')(browser,address);
    await require('./review-workflows.cjs')(context,address,downloadBytes);
    const chartPage=await context.newPage();
    await chartPage.goto(new URL('#site-check',address).href);
    const legacy=await checkLegacyObservationCharts(chartPage,downloadBytes);
    assert.deepEqual(legacy.errors,[]);
    await chartPage.close();
    assert.deepEqual(errors, []);
    await context.close();
    await checkOffline(browser);
    console.log(browserName, browser.version(), 'passed inventory and Site check workflows, v0.2 searches and projects, snow maps, comparison timelines, offline use, and',legacy.checks.length,'archived chart and export checks.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
