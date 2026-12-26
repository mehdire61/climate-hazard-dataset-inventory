const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const providers = require('../src/providers.js');
const {stationPeriod} = require('../src/shortlist.js');

const listURL = 'https://www.ncei.noaa.gov/pub/data/ghcn/daily/ghcnd-stations.txt';
const point = {mode:'point',lat:0,lon:0,radiusKm:11,start:'2020-01-01',end:'2020-12-31'};
function row(id, lat=0, lon=0, elevation=0, name='TEST LOCATION') {
  return [id, lat.toFixed(4).padStart(8), lon.toFixed(4).padStart(9), elevation.toFixed(1).padStart(6),
    '  ', name.padEnd(30), '   ', '   ', '     '].join(' ');
}
const central = row('US1XXAA0001');
function lookup(body, query=point, init) {
  return providers.discoverGhcnLocations(query,{fetchImpl:async()=>new Response(body,init)});
}

test('empty Search does not download the station file automatically', async () => {
  const urls = [];
  await providers.discover('ghcn_daily',point,{fetchImpl:async url=>{
    urls.push(url);
    return Response.json({count:0,results:[]});
  }});
  assert.equal(urls.length,1);
  assert.equal(new URL(urls[0]).pathname,'/access/services/search/v1/data');
});

test('explicit file lookup preserves provenance, exact radius, unknown dates and missing elevations', async () => {
  const body = [row('USC00000002',0.05,0,-999.9),central,row('USC00000003',0.09,0.09),row('USC00000004',10,0)].join('\r\n')+'\r\n';
  const calls = [];
  const result = await providers.discoverGhcnLocations(point,{fetchImpl:async (url,init)=>{
    calls.push([url,init.credentials,init.redirect,init.headers.Accept]);
    return new Response(body);
  }});
  assert.deepEqual(calls,[[listURL,'omit','error','text/plain']]);
  assert.equal(providers.ghcnLocationsUrl,listURL);
  assert.equal(result.directorySource,'ghcn-station-file');
  assert.equal(result.searchedRecordsTotal,4);
  assert.equal(result.candidateCount,2);
  assert.equal(result.complete,false);
  assert.equal(result.paginationComplete,true);
  assert.equal(result.continuation,null);
  const receipt = result.requests[0];
  assert.equal(receipt.url,listURL);
  assert.equal(receipt.byteLength,Buffer.byteLength(body));
  assert.equal(receipt.sha256,createHash('sha256').update(body).digest('hex'));
  const [a,b] = result.stations;
  assert.deepEqual([a.id,a.name,a.lat,a.lon,a.elevationM,a.relation,a.distanceKm,a.networkLabel],
    ['US1XXAA0001','TEST LOCATION',0,0,0,'inside',0,'CoCoRaHS']);
  assert.deepEqual(a.elevationSource,{url:listURL,checkedAt:receipt.retrievedAt,sha256:receipt.sha256});
  assert.deepEqual([b.id,b.elevationM,b.relation],['USC00000002',null,'nearby']);
  assert.ok(b.distanceKm>5.55 && b.distanceKm<5.57);
  for (const s of result.stations) {
    assert.deepEqual(s.locationSource,a.elevationSource);
    assert.deepEqual([s.start,s.end,s.variables],[null,null,[]]);
    assert.match(s.note,/location only/);
    assert.equal(stationPeriod('ghcn_daily','precipitation',s,point),'unresolved');
    assert.equal(providers.previewWindow('ghcn_daily',point,s).coverageStatus,'unknown_boundaries');
  }
});

test('geometry honors polygon holes, boundaries and buffers, and both sides of the antimeridian', async () => {
  const geometry = {type:'Polygon',coordinates:[
    [[0,0],[2,0],[2,2],[0,2],[0,0]], [[0.4,0.4],[0.4,1.6],[1.6,1.6],[1.6,0.4],[0.4,0.4]]
  ]};
  const body = [row('USC00000001',1,0),row('USC00000002',1,1),row('USC00000003',1,-0.03)].join('\n');
  const area = {mode:'area',start:point.start,end:point.end,geometry,bufferKm:4};
  const {stations} = await lookup(body,area);
  assert.deepEqual(stations.map(s=>[s.id,s.relation]),[['USC00000001','inside'],['USC00000003','nearby']]);
  const across = await lookup(row('USC00000004',0,-180)+'\n'+row('USC00000005',0,-179.95),{...point,lon:180});
  assert.deepEqual(across.stations.map(s=>s.relation),['inside','nearby']);
  const zero = await lookup(row('USC00000004',0,-180),{...point,lon:180,radiusKm:0});
  assert.equal(zero.stations[0].distanceKm,0);
});

test('file locations keep existing coordinate and elevation warnings without corrections', async () => {
  const heathrow = await lookup(row('UKE00107650',51.4789,0.4489,25),{...point,lat:51.4789,lon:0.4489});
  assert.ok(heathrow.stations[0].locationConflict);
  assert.equal(heathrow.stations[0].lon,0.4489);
  const texas = await lookup(row('US1TXHRR204',29.9172,-95.5617,1035.7),{...point,lat:29.9172,lon:-95.5617});
  assert.equal(texas.stations[0].elevationM,1035.7);
  assert.match(texas.stations[0].elevationNote,/Confirm/);
});

test('zero geographic hits remain unresolved even when all rows were parsed', async () => {
  const result = await lookup(row('USC00000003',22,22));
  assert.deepEqual(result.stations,[]);
  assert.equal(result.searchedRecordsTotal,1);
  assert.equal(result.complete,false);
  assert.match(result.notes.join(' '),/unresolved/);
});

test('invalid inputs and a pre-cancelled lookup never contact NOAA', async () => {
  let calls=0;
  const fetchImpl=async()=>{calls++;return new Response(central);};
  for (const bad of [{lat:91},{lon:NaN},{radiusKm:-1},{start:'2020-02-30'},{end:'2019-01-01'},{mode:'area'}]) {
    await assert.rejects(providers.discoverGhcnLocations({...point,...bad},{fetchImpl}),{code:'INPUT'});
  }
  await assert.rejects(providers.discoverGhcnLocations(point,{fetchImpl,signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(calls,0);
});

test('empty, malformed, partial, duplicate and invalid distant rows cannot produce a result', async () => {
  const distant = row('USC00000002',12,12);
  for (const body of ['', '<html>Unavailable</html>', new Uint8Array([255]), central.slice(0,-1), central.replace('US1','../'),
    central.replace('0.0000','      '), central.replace('0.0000','0.0e00'), central.replace('TEST','TÉST'),
    central.replace('TEST LOCATION','             '), row('USC00000001',91),row('USC00000001',0,181),
    central+'\n'+central, central+'\n\n', central+'\n'+distant.replace('   0.0','   n/a')]) {
    await assert.rejects(lookup(body),{code:'SCHEMA'});
  }
  await assert.rejects(lookup(central,point,{status:206}),{code:'SCHEMA'});
  await assert.rejects(lookup(central,point,{headers:{'content-range':'bytes 0-84/400'}}),{code:'SCHEMA'});
  await assert.rejects(lookup('Unavailable',point,{status:503}),{code:'HTTP_503'});
});

test('a cancelled download or interrupted scan cannot return partial candidates', async () => {
  const stop = new AbortController();
  const pending = providers.discoverGhcnLocations(point,{signal:stop.signal,fetchImpl:async(_,init)=>
    new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}))});
  stop.abort();
  await assert.rejects(pending,{name:'AbortError'});
  const scan = new AbortController();
  const body = Array.from({length:9000},(_,i)=>row('USC'+String(i).padStart(8,'0'),12,12)).join('\n');
  setTimeout(()=>scan.abort(),0);
  await assert.rejects(providers.discoverGhcnLocations(point,{signal:scan.signal,fetchImpl:async()=>new Response(body)}),{name:'AbortError'});
});

test('a directory over 8 MiB is supported, with the 16 MiB limit enforced before and during download', async () => {
  const distant = row('USC00000000',12,12).slice(11)+'\n';
  const body = Array.from({length:100000},(_,i)=>'USC'+String(i).padStart(8,'0')+distant).join('')+central;
  assert.ok(Buffer.byteLength(body)>8*1024*1024);
  const result = await lookup(body);
  assert.equal(result.searchedRecordsTotal,100001);
  assert.deepEqual(result.stations.map(s=>s.id),['US1XXAA0001']);
  await assert.rejects(lookup(central,point,{headers:{'content-length':String(16*1024*1024+1)}}),{code:'STATION_FILE_LIMIT'});
  let cancelled=false;
  const chunk = new Uint8Array(1024*1024);
  const stream = new ReadableStream({
    start(controller) {for(let i=0;i<16;i++)controller.enqueue(chunk);controller.enqueue(chunk.subarray(0,1));},
    cancel(){cancelled=true;}
  });
  await assert.rejects(lookup(stream),{code:'STATION_FILE_LIMIT'});
  assert.equal(cancelled,true);
});
