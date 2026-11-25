// Usage: node scripts/audit_basin_shortlists.cjs <release directory> <output.json>
// Run the same July 2020 drought project under each release being compared.
const fs = require('node:fs');
const path = require('node:path');

async function main(release, output) {
  const load = file => require(path.resolve(release, file));
  const basin = load('src/global-basins.js');
  const screen = load('src/screening.js');
  const shortlist = load('src/shortlist.js');
  const {products} = load('data/catalog.json');
  const {rules} = load('data/screening.json');
  const group = load('data/hazard_groups.json').find(group => group.id === 'drought');
  const byId = new Map(products.map(product => [product.product_id, product]));
  const rows = [];
  for (let page = 0; ; page++) {
    const found = await basin.search({layer: 'mrb', page});
    for (const item of found.items) {
      const area = await basin.load('mrb', item.id);
      const query = {mode: 'area', geometry: area.geometry, areaSource: area.source, areaName: area.name,
        bufferKm: 0, start: '2020-07-01', end: '2020-07-31'};
      const all = screen.evaluateAll(products, rules, query, '2026-11-24');
      const scoped = all.filter(result => group.products.includes(result.productId));
      const picks = shortlist.rank(scoped, {query, rules, byId, hazard: 'drought', limit: 3, evidence: new Map(),
        offshore: all.some(r => r.landCheck?.land === false), regionalRain: false});
      const land = all.find(r => r.productId === 'era5_land_water_balance');
      const monitor = all.find(r => r.productId === 'usdm_weekly_drought');
      rows.push({id: item.id, name: item.name, top3: [...picks], landPartial: land.partial,
        landRelation: land.spatialRelation, landFlag: land.landCheck.areaLandCoverage === 'partial' || !!land.landCheck.lakeNames?.length,
        usDroughtMonitor: monitor.label, limitedLakeRanking: !!land.partialFromLimitedLakes,
        outsideFraction: land.landCheck.outsideFraction ?? null, lakeFraction: land.landCheck.lakeFraction ?? null,
        maskFraction: land.landCheck.maskFraction ?? null});
    }
    if (rows.length >= found.total) break;
  }
  if (new Set(rows.map(row => row.id)).size !== 520) throw Error('Expected 520 distinct GRDC basins.');
  fs.writeFileSync(output, JSON.stringify(rows, null, 2) + '\n');
}

main(...process.argv.slice(2)).catch(error => {console.error(error); process.exitCode = 1;});
