const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {gunzipSync} = require('node:zlib');
const geometry = require('../src/geometry.js');
const screening = require('../src/screening.js');
const turf = require('../vendor/turf.min.js');
const box = [[0,0],[10,0],[10,10],[0,10],[0,0]];
const polygon = (outer, ...holes) => ({type:'Polygon',coordinates:[outer,...holes]});

test('distinct ring tangencies preserve a connected polygon interior', () => {
  const contact=[0,5], low=[contact,[2,2],[4,3],contact], high=[contact,[4,7],[2,8],contact];
  assert.doesNotThrow(()=>geometry.normalize(polygon(box,low,high)));
  const notch=[[0,0],[10,0],[10,10],[6,10],[5,6],[4,10],[0,10],[0,0]];
  assert.doesNotThrow(()=>geometry.normalize(polygon(notch,[[3,3],[7,3],[7,6],[3,6],[3,3]])));
  const a=[contact,[2,6],[5,5],[2,4],contact], b=[[5,5],[8,6],[10,5],[8,4],[5,5]];
  assert.throws(()=>geometry.normalize(polygon(box,a,b)));
  assert.throws(()=>geometry.normalize(polygon(box,[contact,[-1,4],[-1,6],contact])));
  assert.throws(()=>geometry.normalize(polygon(box,[[0,3],[2,3],[2,6],[0,6],[0,3]])));
  assert.throws(()=>geometry.normalize(polygon(box,[[0,3],[3,4],[0,7],[-3,4],[0,3]])));
});

test('Mekong hole survives station, domain, area, and land screening', () => {
  const raw=JSON.parse(gunzipSync(fs.readFileSync(path.join(__dirname,'fixtures/global/mekong.json.gz'))));
  const q={mode:'area',geometry:geometry.normalize(raw.shape),bufferKm:0,start:'2020-07-01',end:'2020-07-31'};
  const station=p=>({lon:p[0],lat:p[1]});
  assert.equal(geometry.classify(q,station(raw.holePoint)).included,false);
  assert.deepEqual(geometry.classify(q,station(raw.contact)),{included:true,relation:'inside',distanceKm:0});
  const [x,y]=raw.holePoint;
  assert.equal(geometry.domainRelation(q,[x-1e-6,y-1e-6,x+1e-6,y+1e-6]),'outside');
  assert.equal(geometry.domainRelation(q,[90,0,110,40]),'within');
  const full=turf.area(turf.polygon([raw.shape.coordinates[0]]))/1e6;
  const holes=raw.shape.coordinates.slice(1).reduce((sum,ring)=>sum+turf.area(turf.polygon([ring]))/1e6,0);
  assert.ok(Math.abs(geometry.areaKm2(q.geometry)-(full-holes))<1e-6 && holes>0.1);
  const id='chirps_v2_daily', product=require('../data/catalog.json').products.find(p=>p.product_id===id);
  const result=screening.evaluate(product,require('../data/screening.json').rules[id],q,'2026-11-24');
  assert.equal(result.status,'possible');
  assert.ok(result.landCheck?.land);
});
