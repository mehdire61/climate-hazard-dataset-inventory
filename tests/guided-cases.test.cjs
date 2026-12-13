const test=require('node:test');
const assert=require('node:assert/strict');
require('../src/geometry.js');
require('../src/screening.js');
const state=require('../src/project-state.js');
const products=require('../data/catalog.json').products.map(p=>p.product_id);
const hazards=require('../data/hazard_groups.json').map(g=>g.id);
const guide=require('../data/cases/guide.json');
const values=id=>guide.find(c=>c.id===id).facts.map(([value])=>value);
const facts=result=>Object.fromEntries(result.facts);

test('each guided case is a complete unmodified offline project with located evidence',async()=>{
  assert.deepEqual(guide.map(c=>c.id),['ahr','battery','salina','nairobi']);
  for(const study of guide){
    const saved=require('../data/cases/'+study.id+'.json');
    const opened=await state.openFile(state.serialize(saved),products,hazards,true,{fromFilePicker:true});
    assert.deepEqual(opened.keptResults,saved.keptResults);
    assert.deepEqual(opened.query,saved.query);
    assert.equal(opened.selectedId,saved.selectedId);
    for(const item of opened.keptResults){
      assert.deepEqual(item.scope,opened.query);
      assert(item.sources.length&&item.sources.every(url=>url.startsWith('https://')));
      assert(item.build===saved.inventoryBuild.id);
    }
  }
});

test('Ahr separates acquisitions, selected layer links and the shared reference-water file',()=>{
  const row=facts(require('../data/cases/ahr.json').keptResults[0]);
  const layers=require('../data/access.json').profiles.cems_gfm.assetKeys;
  assert.equal(layers.length,6);
  assert.equal(row['Project inspection level'],'Provider file listing');
  const scenes=Number(row['Reference-water reuse'].match(/(\d+) loaded scenes/)[1]);
  const links=Number(row['Files loaded']);
  assert.equal(scenes*layers.length,links);
  assert.deepEqual(values('ahr').map(Number),[scenes,links,links-(scenes-1)]);
  assert.equal(row['Scene acquisition (UTC)'],'2021-07-18T17:24:54Z');
  assert.equal(row['Parent processing version'],'GFM v3.1.0');
  assert.equal(row['Reference-water asset version'],'V04');
  const info=guide.find(c=>c.id==='ahr');
  assert.match(info.check,/18 July.*14–15 July.*V04.*July 2021/);
  assert.equal(row['Reference-water period'],'2017-07-01 to 2021-07-31');
});

test('The Battery compares one peak with two reference levels in metres',()=>{
  const pair=require('../data/cases/battery.json').keptResults.map(facts);
  assert.deepEqual(pair.map(r=>r.Datum),['MSL','MLLW']);
  for(const r of pair){
    assert.equal(r['Station ID'],'8518750');
    assert.equal(r['Peak observation time'],'2012-10-30T01:24:00Z');
    assert.equal(r['Numeric values'],'480');
    assert.equal(r.Units,'m');
    assert.match(r['Raw response SHA-256'],/^[a-f0-9]{64}$/);
  }
  const [a,b]=pair.map(r=>Number(r['Highest quantified value']));
  assert.deepEqual(values('battery'),[a,b,b-a].map(n=>n.toFixed(3)+' m'));
  const {datumReference,answer}=guide.find(c=>c.id==='battery');
  const table=require('../data/examples.json').examples.find(c=>c.id==='battery-sandy').result.provenance.coopsAvailability;
  assert.equal(datumReference.epoch.replace('–','-'),table.datumMetadata.epoch);
  assert.ok(datumReference.source.endsWith('/'+table.stationId+'.html'));
  assert.ok(answer.includes(datumReference.epoch));
});

test('Salina and Nairobi are catalog checks with no retrieved local observations',()=>{
  const salina=require('../data/cases/salina.json'),nairobi=require('../data/cases/nairobi.json');
  assert.equal(salina.speiWindow,'180');
  assert.equal(salina.selectedId,'spei_gd_v2');
  assert.equal(facts(salina.keptResults[0])['SPEI accumulation window'],'180-day accumulation');
  const windowStart=date=>new Date(Date.parse(date)-(Number(salina.speiWindow)-1)*86400000).toISOString().slice(0,10);
  assert.deepEqual([salina.query.start,salina.query.end].map(windowStart),['2011-12-05','2012-01-03']);
  assert.match(guide.find(c=>c.id==='salina').answer,/179 earlier days.*5 December 2011.*3 January 2012/);
  assert.deepEqual(nairobi.keptResults.map(k=>k.productId),['chirps_v3_daily_sat','chirps_v3_daily_rnl']);
  assert.match(nairobi.sharedInputs.join(' '),/share each pentad.*IMERG Late V07.*ERA5/);
  assert([...salina.keptResults,...nairobi.keptResults].every(k=>k.kind==='Catalog screening'));
});
