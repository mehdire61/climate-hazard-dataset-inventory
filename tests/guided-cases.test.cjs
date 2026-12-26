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
  assert.deepEqual(guide.map(c=>c.id),['ahr','battery','houston','salina','nairobi']);
  for(const study of guide){
    const saved=require('../data/cases/'+study.id+'.json');
    const opened=await state.openFile(state.serialize(saved),products,hazards,true,{fromFilePicker:true});
    assert.deepEqual(opened.keptResults,saved.keptResults);
    if(study.id==='houston'){
      const {areaSource,...query}=opened.query, {areaSource:original,...expected}=saved.query;
      assert.deepEqual(query,expected);
      assert.equal(areaSource.footprintVerified,true);
      assert.equal(areaSource.id,original.id);
      assert.equal(areaSource.reportedGeometrySha256,original.geometrySha256);
      assert.deepEqual(opened.keptFootprints[original.geometrySha256],expected.geometry);
    }else assert.deepEqual(opened.query,saved.query);
    assert.equal(opened.selectedId,saved.selectedId);
    for(const item of opened.keptResults){
      if(study.id==='houston'){
        const {mode,start,end,areaName,bufferKm,areaSource}=opened.query;
        assert.equal(areaSource.reportedGeometrySha256,'eee67bc33eeaf9e0196ee5e6e6a0ce5feda9332bef608e0616c9c738fde5a458');
        assert.deepEqual(item.scope,{mode,start,end,areaName,bufferKm,boundaryId:'120401040305',geometrySha256:areaSource.reportedGeometrySha256});
      }else assert.deepEqual(item.scope,opened.query);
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

test('Salina and Nairobi retain their original catalog projects separately from the native samples',()=>{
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


const {plotData}=require('../src/case-plots.js');
const getPlot=id=>plotData({...guide.find(c=>c.id===id),project:require('../data/cases/'+id+'.json'),
  sample:guide.find(c=>c.id===id).nativeSample?require('../data/cases/'+id+'-native.json'):undefined});

test('each case plots only its own dated observations or sampled metadata, with full row exports',()=>{
  for(const study of guide){
    const data=getPlot(study.id),project=require('../data/cases/'+study.id+'.json');
    assert.equal(data.csv.length,data.series.length+1);
    assert.equal(data.series[0][0].slice(0,10),project.query.start);
    assert.equal(data.series.at(-1)[0].slice(0,10),project.query.end);
    for(const [i,row] of data.series.entries()){
      assert.equal(row[0],data.csv[i+1][0]);
      assert.equal(data.csv[i+1].length,data.csv[0].length);
      if(i)assert.equal(Date.parse(row[0])-Date.parse(data.series[i-1][0]),study.id==='battery'?360000:86400000);
      for(const value of row.slice(1))if(value!==null)assert(value>=(data.bottom??data.ticks[0])&&value<=data.ticks.at(-1));
    }
  }
});
test('Ahr bins 27 timestamped scene IDs in UTC independently of the six links per acquisition',()=>{
  const m=require('../data/cases/ahr-native.json'),plot=getPlot('ahr');
  assert.deepEqual(plot.series.map(r=>r[1]),[5,3,3,5,3,3,5]);
  assert.equal(new Set(m.samples.map(r=>r[1])).size,27);
  assert.equal(new Set(m.samples.map(r=>r[0])).size,27);
  assert.equal(plot.csv.slice(1).reduce((n,r)=>n+r[1]*r[4],0),162);
  assert.deepEqual(m.assetKeys,require('../data/access.json').profiles.cems_gfm.assetKeys);
  assert(plot.csv[plot.focus+1][2].includes('2021-07-18T17:24:54Z'));
});
test('Ahr matches every scene to a Sentinel-1 GRD start and groups by spacecraft and absolute orbit',()=>{
  const m=require('../data/cases/ahr-native.json');
  assert.equal(m.orbitCheck.products.length,m.samples.length);
  const passes=new Map();
  for(const [i,product] of m.orbitCheck.products.entries()){
    const [sat,mode,level,,start,,orbit,take]=product.split('_');
    assert.match(sat,/^S1[AB]$/);
    assert.equal(mode,'IW');assert.equal(level,'GRDH');
    assert.equal(start,m.samples[i][0].replace(/[-:Z]/g,''));
    const key=sat+'-'+orbit;
    if(!passes.has(key))passes.set(key,{take,times:[]});
    const group=passes.get(key);
    assert.equal(group.take,take);
    const t=Date.parse(m.samples[i][0]);
    if(group.times.length)assert.equal(t-group.times.at(-1),25000);
    group.times.push(t);
  }
  assert.equal(passes.size,11);
  assert.deepEqual([...passes.values()].map(p=>p.times.length),[2,3,3,3,3,2,1,2,3,2,3]);
  assert.match(guide.find(c=>c.id==='ahr').answer,/11 satellite passes/);
});
test('Houston preserves the absent daily slot, qualifiers, provider time labels and drainage ratio',()=>{
  const p=getPlot('houston'),k=require('../data/cases/houston.json').keptResults[0],f=facts(k);
  assert.equal(k.observations.stationId,'USGS-08074000');
  assert.deepEqual(p.series.map(row=>row[1]),[null,2760,3670,27600,23100,15400,15400]);
  assert.deepEqual(p.csv[1].slice(0,3),['2017-08-25',null,'Missing']);
  assert.deepEqual(p.csv[p.focus+1].slice(0,4),['2017-08-28',27600,'Approved','ESTIMATED · REVISED']);
  assert.equal(values('houston')[2],(parseFloat(f['Gauge drainage area (USGS)'])/parseFloat(f['Project polygon area (unbuffered)'])).toFixed(2)+'×');
});
test('Battery displays the same pair, 480 offsets and six inferred verified times, in UTC',()=>{
  const p=getPlot('battery');
  assert.equal(p.series.length,480);
  assert.deepEqual(p.series[p.focus],['2012-10-30T01:24:00Z',3.501,4.284]);
  assert.match(p.source[0],/Sandy.*peak/i);
  assert.match(p.source[1],/Hurricane_Sandy_2012_.*pdf#page=11$/);
  assert.match(p.note,/4\.280.*4\.284/);
  assert.equal(p.labels.filter(Boolean).length,6);
  for(const [,a,b,d,q,fa,r,fb] of p.csv.slice(1)){
    assert.equal(d,0.783);assert.equal(Math.round((b-a)*1000),783);
    assert.equal(q,'v');assert.equal(r,'v');assert.equal(fa,fb);
  }
});
test('Salina reads the 180-day local series, never the unrelated 30-day catalog sample',()=>{
  const m=require('../data/cases/salina-native.json'),q=require('../data/cases/salina.json').query,p=getPlot('salina');
  assert.deepEqual(m.point,[q.lat,q.lon]);assert.deepEqual(m.cell,[38.875,-97.625]);
  assert.deepEqual(m.startIndex,[152,204,329]);assert.equal(m.calendar,'proleptic_gregorian');
  assert.equal(m.windowDays,180);assert.equal(m.units,'1');assert.equal(m.samples.length,30);
  assert(m.samples.every(r=>Number.isFinite(r[1])&&r[1]<0));
  assert.deepEqual([m.samples[0][1],Math.max(...m.samples.map(r=>r[1])),m.samples.at(-1)[1]].map(n=>n.toFixed(3)),['-1.173','-1.163','-2.014']);
  assert.equal(Math.min(...m.samples.map(r=>r[1])),m.samples.at(-1)[1]);
  for(const [i,r] of m.samples.entries())assert.deepEqual(p.csv[i+1],[...r,'1',...m.cell,m.doi]);
  const f=require('../data/access.json').profiles.spei_gd_v2.files.find(f=>f.url===m.url);
  assert.equal(f.checksum,m.providerFileMD5);assert.equal(f.sizeBytes,m.providerFileSize);
});
test('Nairobi daily totals are close to the native pentad, but the rainfall peaks are two days apart',()=>{
  const m=require('../data/cases/nairobi-native.json'),p=getPlot('nairobi');
  assert.deepEqual(m.cell,m.sat.cell);assert.deepEqual(m.cell,m.rnl.cell);
  for(const [idx,product] of [[1,m.sat],[2,m.rnl]]){
    const total=p.series.reduce((s,row)=>s+row[idx],0);
    assert(Math.abs(total-m.pentad.amount)<1e-6);
    assert.equal(total,product.totalMm);assert.equal(total.toFixed(2),'7.69');
    assert.equal(product.units,'mm/day');
    assert.equal(p.series.reduce((a,b)=>a[idx]>b[idx]?a:b)[0],idx===1?'2020-06-05':'2020-06-03');
  }
  assert.notEqual(m.sat.totalMm,m.rnl.totalMm);
  assert(p.series.at(-1)[2]>0&&p.series.at(-1)[2]<0.005);
  assert.deepEqual(p.series[p.focus].slice(1).map(n=>n.toFixed(2)),['1.35','4.07']);
});
