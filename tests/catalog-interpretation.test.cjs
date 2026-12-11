const test=require('node:test'),assert=require('node:assert/strict');
const products=new Map(require('../data/catalog.json').products.map(p=>[p.product_id,p]));
const {rules}=require('../data/screening.json');
const {profiles}=require('../data/access.json');

test('RP100 describes a design flow with a corresponding annual exceedance probability',()=>{
  const id='jrc_glofas_rp100_depth',support=products.get(id).temporal_support;
  const years=rules[id].time.return_period_years;
  assert.equal(years,100);
  assert.ok(support.includes(years+'-year average recurrence interval'));
  assert.ok(support.includes((100/years)+'% annual chance of equaling or exceeding the design flow'));
  assert.match(support,/model assumptions/);
});

test('the ERA5-Land handoff and catalog explain the 01 UTC reset and preserve SWE as a state',()=>{
  const id='era5_land_water_balance',p=products.get(id);
  assert.equal(profiles[id].temporalDelivery,p.temporal_support);
  assert.match(p.temporal_support,/01 UTC directly.*02 UTC through the next 00 UTC.*previous UTC day.*SWE is an instantaneous state/);
  assert.match(rules[id].note,/never subtract the 00 UTC total from the 01 UTC value/);
  assert.ok(profiles[id].notes.includes(rules[id].note));
});

test('gridMET discloses input changes and the nominal day while retaining the sampled archive date',()=>{
  const id='gridmet_daily_precipitation',p=products.get(id);
  assert.match(p.temporal_support,/nominal.*07 UTC to 07 UTC/);
  assert.equal(profiles[id].temporalDelivery,p.temporal_support);
  assert.match(rules[id].note,/trends in precipitation intensity and frequency.*60 days are preliminary/);
  assert.ok(p.limitations.includes(rules[id].note));
  assert.ok(profiles[id].notes.includes(rules[id].note));
  assert.equal(rules[id].time.known_through,'2026-11-22');
});
