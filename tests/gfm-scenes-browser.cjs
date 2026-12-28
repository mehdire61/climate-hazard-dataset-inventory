const assert = require('node:assert/strict');
const {assetKeys} = require('../data/access.json').profiles.cems_gfm;
const endpoint = 'https://stac.eodc.eu/api/v1/collections/GFM/items';
const tile = 'EU020M_E045N018T3';
const reference = 'https://data.eodc.eu/collections/GFM_REFWATER/V04/EQUI7_EU020M/E045N018T3/REFERENCE_WATER_OUT_S1-_IW_GRDH_1S-V_20170701T054101_20210731T171619_MONTH-_E045N018T3_EU020M_V04.tif';

// The tile, two July 20 overpass times and monthly reference are from the Ahr example.
// Extra times, individual layer URLs and missing companion links exercise both kinds of paging offline.
function item(time) {
  const stamp = time.replace(/[-:]/g, '').slice(0, -1);
  const id = 'ENSEMBLE_FLOOD_' + stamp + '_VV_' + tile;
  const assets = Object.fromEntries(assetKeys.map(key => [key, {
    roles: ['data'], href: key === 'reference_water_mask' ? reference : 'https://data.eodc.eu/' + key + '_' + stamp + '.tif'
  }]));
  return {type: 'Feature', collection: 'GFM', id, properties: {datetime: time, Equi7Tile: tile, 'processing:version': 'GFM v3.1.0'}, bbox: [4.64, 48.59, 9.69, 51.83], assets};
}

async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name, exact: true}).click()]);
  const bytes = [];
  for await (const chunk of await file.createReadStream()) bytes.push(chunk);
  return Buffer.concat(bytes);
}

module.exports = async function checkGfmScenes(browser, base) {
  const first = item('2021-07-20T17:08:52Z'), partial = item('2021-07-20T17:08:27Z');
  Object.assign(partial.assets.exclusion_mask,{version:'mask-v2',start_datetime:'2018-01-01T00:00:00Z',end_datetime:'2019-12-31T23:59:59Z'});
  partial.assets.ensemble_water_extent.start_datetime='2021-07-14T00:00:00Z';
  partial.assets.ensemble_likelihood.end_datetime='2021-07-19T00:00:00Z';
  partial.assets.ensemble_flood_extent.datetime='2021-07-18T13:00:00+02:00';
  delete partial.assets.advisory_flags;
  const earlier = Array.from({length: 19}, (_, i) => item('2021-07-15T01:' + String(i).padStart(2, '0') + ':00Z'));
  const empty = earlier[0];
  empty.assets = {};
  const query = {mode: 'point', lat: 50.544, lon: 7.112, radiusKm: 0, start: '2021-07-14', end: '2021-07-20'};
  const project = {schema: 'climate-inventory-project/1', query, hazard: 'flood', selectedId: 'cems_gfm'};
  const context = await browser.newContext(), reopened = await browser.newContext();
  try {
    const page = await context.newPage(), other = await reopened.newPage(), requests = [];
    let releaseFirst;
    const pendingFirst=new Promise(resolve=>{releaseFirst=resolve;});
    await page.route(url => url.origin + url.pathname === endpoint, async route => {
      const params = new URL(route.request().url()).searchParams, token = params.get('token');
      requests.push({token, bbox: params.get('bbox')});
      if(requests.length===1)await pendingFirst;
      const stale = item('2021-07-21T17:08:27Z');
      const last = requests.length === 2 ? stale : partial;
      const features = token === 'next-ahr' ? [...earlier, last] : [first];
      const links = token ? [] : [{rel: 'next', href: endpoint + '?token=next-ahr'}];
      await route.fulfill({json: {type: 'FeatureCollection', numberMatched: 21, numberReturned: features.length, features, links},
        headers: {'access-control-allow-origin': '*'}});
    });
    await page.goto(new URL('#site-check?project=' + encodeURIComponent(JSON.stringify(project)), base).href);
    await other.goto(new URL('#site-check', base).href);
    await page.getByRole('button', {name: 'Find matching provider files'}).waitFor();
    await other.locator('#sc-start').waitFor();
    await reopened.setOffline(true);
    // Firefox and WebKit reject fetch before a mock can answer in offline mode.
    // Allow only the page-level STAC fixture and deny every other request.
    const offlineAfterMocks = browser.browserType().name() !== 'chromium';
    if (offlineAfterMocks) await context.route('**/*', route => route.abort('internetdisconnected'));
    else await context.setOffline(true);

    const listing = page.locator('.sc-provider-files'), search = listing.getByRole('searchbox');
    const scene = record => listing.locator('[data-scene-id="' + record.id + '"]');
    const refRow = record => scene(record).locator('[data-file-id="' + record.id + '|reference_water_mask"]');
    await page.getByRole('button', {name: 'Find matching provider files'}).click();
    try {
      await page.locator('#sc-detail .sc-loading').filter({hasText:'Searching provider file metadata'}).waitFor();
      assert.equal(await listing.count(),0,'A pending first request must not show zero loaded files');
      assert.ok(await page.locator('#sc-prepare-access').isDisabled());
    } finally {releaseFirst();}
    await scene(first).locator(':scope > summary').click();
    assert.match(await scene(first).innerText(), /60-pixel/);
    await refRow(first).getByRole('checkbox').click();
    assert.ok(await refRow(first).getByRole('checkbox').isChecked());
    await listing.getByRole('button', {name: 'Continue file search'}).click();
    await page.getByRole('alert').filter({hasText: 'outside the requested UTC dates'}).waitFor();
    assert.equal(await listing.locator('[data-scene-id]').count(), 1);
    assert.ok(await refRow(first).getByRole('checkbox').isChecked());
    await listing.getByRole('button', {name: 'Retry / continue file search'}).click();
    await page.locator('#sc-file-page-status').getByText('21 scenes · display page 1 / 2').waitFor();
    assert.deepEqual(requests, [null, 'next-ahr', 'next-ahr'].map(token => ({token, bbox: '7.112,50.544,7.112,50.544'})));
    if (offlineAfterMocks) await context.setOffline(true);
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    assert.equal(await other.evaluate(() => navigator.onLine), false);
    assert.equal(await scene(first).count(), 0);
    await listing.getByRole('button', {name: 'Next →'}).click();
    assert.ok(await refRow(first).getByRole('checkbox').isChecked());
    assert.match(await scene(first).innerText(), /shared by 20 loaded scenes/);

    await search.fill('17:08:27');
    assert.equal(await listing.locator('[data-scene-id]').count(), 1);
    await scene(partial).locator(':scope > summary').click();
    assert.match(await scene(partial).innerText(), /Missing companion layers.*Advisory flags/);
    assert.equal(await scene(partial).locator('.sc-file-row').count(), 5);
    assert.match(await scene(partial).locator('[data-file-id="'+partial.id+'|ensemble_flood_extent"]').innerText(),/Nominal asset timestamp \(UTC\).*2021-07-18T11:00:00Z/);
    assert.equal(await refRow(partial).locator('a[href]').last().getAttribute('href'), reference);
    await refRow(partial).getByRole('checkbox').click();
    assert.match(await listing.locator('.sc-file-selection strong').first().innerText(), /2 selected links of 119 loaded · 1 unique transfer/);
    const manifest = JSON.parse(await download(page, 'Save all 119 file links + manifest'));
    assert.deepEqual(manifest.uiContext.selectedFileNumbers.map(n => manifest.files[n - 1].id),
      [first.id, partial.id].map(id => id + '|reference_water_mask'));
    assert.equal(manifest.transferSummary.fileCount, 100);
    assert.equal(manifest.uiContext.fileDiscovery.paginationComplete, true);
    assert.equal(manifest.fileListingComplete, false);

    assert.match(await listing.locator('.sc-file-selection').innerText(),/1 selected outside this filter/);
    await listing.getByRole('button',{name:'Add layers from matching scenes (4)'}).click();
    const combined=JSON.parse(await download(page, 'Save all 119 file links + manifest'));
    const chosen=combined.uiContext.selectedFileNumbers.map(n=>combined.files[n-1]);
    assert.equal(chosen.length,6);
    assert.equal(chosen.filter(f=>f.id.startsWith(partial.id+'|')).length,5);
    assert.ok(chosen.some(f=>f.id===first.id+'|reference_water_mask'));
    await listing.getByRole('button',{name:'Clear selection'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-select-loaded');
    await search.fill('no-matching-scene-xyz');
    await listing.getByRole('button',{name:'Clear filter'}).click();
    assert.equal(await search.inputValue(),'');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sc-file-search');
    await search.fill('17:08:27');

    await refRow(partial).getByRole('button', {name: 'Keep file reference'}).click();
    await page.getByRole('heading', {name: 'Kept results (1)'}).waitFor();
    await scene(partial).getByRole('button', {name: 'Keep scene reference'}).click();
    await page.getByRole('heading', {name: 'Kept results (2)'}).waitFor();
    await search.fill(empty.id);
    await scene(empty).locator(':scope > summary').click();
    assert.equal(await scene(empty).locator('.sc-file-row').count(), 0);
    await scene(empty).getByRole('button', {name: 'Keep scene reference'}).click();
    await page.getByRole('heading', {name: 'Kept results (3)'}).waitFor();
    await page.locator('.sc-project-tools summary').click();
    const saved = await download(page, 'Download project file'), [kept, keptScene, keptEmpty] = JSON.parse(saved).keptResults;
    const companionFacts={
      'Observed flood extent nominal timestamp (UTC)':'2021-07-18T11:00:00Z',
      'Exclusion mask asset version':'mask-v2',
      'Exclusion mask period':'2018-01-01T00:00:00Z to 2019-12-31T23:59:59Z',
      'Observed water extent period':'2021-07-14T00:00:00Z to Unknown end',
      'Ensemble likelihood period':'Unknown start to 2021-07-19T00:00:00Z'
    };
    for(const item of [kept,keptScene]){
      const values=Object.fromEntries(item.facts);
      for(const [label,value] of Object.entries(companionFacts))assert.equal(values[label],value);
      assert(!Object.hasOwn(values,'Observed flood extent period'));
      assert(!Object.hasOwn(values,'Observed flood extent asset version'));
    }
    const facts = Object.fromEntries(kept.facts);
    assert.equal(facts['Scene ID'], partial.id);
    assert.equal(facts['EQUI7 tile'], tile);
    assert.equal(facts['Scene acquisition (UTC)'], partial.properties.datetime);
    assert.equal(facts['Parent processing version'], 'GFM v3.1.0');
    assert.equal(facts['Reference-water asset version'], 'V04');
    assert.equal(facts['Reference-water period'], '2017-07-01 to 2021-07-31');
    assert.equal(facts['Reference-water reuse'], 'Same file linked from 20 loaded scenes');
    assert.equal(facts['Missing companion layers'], 'Advisory flags');
    assert.match(facts['Scene processing guidance'], /60-pixel/);
    const files = Object.values(partial.assets).map(asset => asset.href);
    assert.ok([...files, endpoint + '/' + partial.id].every(url => kept.sources.includes(url)));
    const emptyFacts = Object.fromEntries(keptEmpty.facts);
    assert.equal(emptyFacts['Scene ID'], empty.id);
    assert.equal(emptyFacts['Missing companion layers'], 'Observed flood extent, Observed water extent, Ensemble likelihood, Reference water, Exclusion mask, Advisory flags');
    assert.ok(keptEmpty.sources.includes(endpoint + '/' + empty.id));
    assert.ok(!keptEmpty.sources.some(url => new URL(url).hostname === 'data.eodc.eu'));
    // WebKit's offline switch also disables local Blob reads. Intercept and
    // reject all network requests while it reads the saved project.
    const webkit=browser.browserType().name()==='webkit';
    const external=[];
    if(webkit){
      await reopened.route(/^https?:/i,route=>{external.push(route.request().url());return route.abort('internetdisconnected');});
      await reopened.setOffline(false);
    }
    await other.locator('#sc-project-file').setInputFiles({name: 'ahr-project.json', mimeType: 'application/json', buffer: saved});
    await other.getByRole('heading', {name: 'Kept results (3)'}).waitFor();
    if(webkit)await reopened.setOffline(true);
    assert.deepEqual(external,[]);
    assert.equal(await other.evaluate(()=>navigator.onLine),false);
    const restored = JSON.parse(await download(other, 'Export screening evidence (JSON)'));
    assert.deepEqual(restored.keptResults, [kept, keptScene, keptEmpty]);
    const brief = (await download(other, 'Download screening brief (HTML)')).toString('utf8');
    const printed=await other.evaluate(html=>{
      const doc=new DOMParser().parseFromString(html,'text/html');
      return [...doc.querySelectorAll('.sc-kept-item')].map(card=>Object.fromEntries(
        [...card.querySelectorAll('dt')].map(term=>[term.textContent,term.nextElementSibling.textContent])));
    },brief);
    assert.equal(printed.length,3);
    for(const entry of printed.slice(0,2))for(const [label,value] of Object.entries(companionFacts))assert.equal(entry[label],value);
    for (const text of [partial.id, tile, partial.properties.datetime, 'GFM v3.1.0', 'V04', '2017-07-01 to 2021-07-31',
      'Missing companion layers', 'Advisory flags', endpoint + '/' + empty.id, endpoint + '/' + partial.id,
      ...files]) assert.ok(brief.includes(text), 'Missing from offline GFM brief: ' + text);
  } finally {
    await Promise.all([context.close(), reopened.close()]);
  }
};
