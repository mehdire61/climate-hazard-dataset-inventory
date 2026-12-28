const test = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../src/geometry.js');
const rad = Math.PI / 180, radius = 6371.0088;
const area = (geometry,bufferKm=0) => ({mode:'area',geometry,bufferKm});

// Independent spherical inverse using the angle between Cartesian unit vectors.
function distance(a,b) {
  const unit=({lat,lon})=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)];
  const [x,y,z]=unit(a),[u,v,w]=unit(b);
  return radius*Math.atan2(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u),x*u+y*v+z*w);
}

test('spherical distances retain sub-meter differences near antipodes and the inclusive radius',()=>{
  const q={mode:'point',lat:0,lon:0},station={lat:0,lon:179.999999};
  assert.equal(geo.classify({...q,radiusKm:geo.limits.maxRadiusKm-0.0001},station).included,true);
  for(const lat of [-89.999,-77,-30,0,45,83,89.999])for(const lon of [-180,-95,-0.1,0,70,180]){
    const p={lat,lon};
    for(const offset of [0,1e-9,1e-7,1e-6,1e-4,0.1,30]){
      const other={lat:-lat+Math.sign(lat)*offset,lon:lon<0?lon+180:lon-180};
      const km=distance(p,other);
      const hit=geo.classify({...p,radiusKm:Math.min(km,geo.limits.maxRadiusKm)},other);
      assert.ok(Math.abs(hit.distanceKm-km)<1e-7);
      assert.equal(hit.included,true);
      assert.equal(geo.classify({...p,radiusKm:km-0.00001},other).included,false);
    }
  }
  const tiny=geo.rectangle(0,0,1e-6,1e-6),far={lat:0,lon:180};
  const expected=distance(far,{lon:1e-6,lat:1e-6});
  const result=geo.classify(area(tiny,expected),far);
  assert.ok(Math.abs(result.distanceKm-expected)<1e-7);
  assert.equal(result.relation,'nearby');
});

test('a polar search still contains the opposite latitude edge at the exact buffer distance',()=>{
  for(const sign of [-1,1]){
    const lat=sign*147/47,other=sign*88.99,station={lat:-sign*7,lon:0};
    const shape=geo.rectangle(-10,Math.min(-lat,other),10,Math.max(-lat,other));
    const q=area(shape,Math.PI*radius*(7-147/47)/180);
    assert.equal(geo.classify(q,station).relation,'nearby');
    assert.ok(geo.searchBoxes(q).some(([west,south,east,north])=>
      west===-180&&east===180&&south<=station.lat&&north>=station.lat));
  }
});

test('domain contacts preserve the shared meridian and single geographic poles',()=>{
  for(const [west,east,otherWest,otherEast] of [[170,180,-180,-175],[-180,-170,175,180]]){
    const q=area(geo.rectangle(west,-20,east,20));
    assert.equal(geo.domainRelation(q,[otherWest,-5,otherEast,5]),'partial');
    assert.equal(geo.domainRelation(q,[otherWest,21,otherEast,30]),'outside');
    assert.equal(geo.domainRelation(q,[170,-30,-170,30]),'within');
  }
  // Treat the meridian as a shared boundary only where the actual polygon reaches it.
  const t=area(geo.normalize({type:'Polygon',coordinates:[[[170,-5],[180,0],[170,5],[170,-5]]]}));
  assert.equal(geo.domainRelation(t,[-180,-5,-170,-1]),'outside');
  assert.equal(geo.domainRelation(t,[-180,0,-170,1]),'partial');
  for(const [s,n] of [[80,90],[-90,-80]]){
    const q=area(geo.rectangle(10,s,20,n));
    assert.equal(geo.domainRelation(q,[-90,s,-80,n]),'partial');
    assert.equal(geo.domainRelation(q,[-90,s+1,-80,n-1]),'outside');
  }
});

test('sub-meter crossings cannot hide inside a large ring or overlapping polygon parts',()=>{
  const h=1e-6;
  const loop=[[0,2*h],[4*h,2*h],[2*h,4*h],[2*h,-1],[-1,-1],[-1,2*h],[0,2*h]];
  assert.throws(()=>geo.normalize({type:'Polygon',coordinates:[loop]}),/intersection|cross/i);
  const horizontal=geo.rectangle(0,h,4*h,2*h),vertical=geo.rectangle(h,0,2*h,3*h);
  assert.throws(()=>geo.normalize({type:'MultiPolygon',coordinates:[horizontal.coordinates,vertical.coordinates]}),/overlap|cross/i);
  const adjacent=geo.rectangle(h,2*h,2*h,3*h);
  assert.doesNotThrow(()=>geo.normalize({type:'MultiPolygon',coordinates:[horizontal.coordinates,adjacent.coordinates]}));
});

test('the fast station check validates coordinates even at a shared pole',()=>{
  const polar=area(geo.rectangle(0,89,1,90));
  for(const lon of [Infinity,null,undefined,181,'1']){
    const station={lon,lat:90};
    assert.throws(()=>geo.classify(polar,station),/Station coordinates/);
    assert.throws(()=>geo.includesStation(polar,station),/Station coordinates/);
  }
  assert.equal(geo.includesStation(polar,{lon:180,lat:90}),true);
});
