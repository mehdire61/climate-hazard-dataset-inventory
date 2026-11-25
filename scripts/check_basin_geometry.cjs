// Validate the bytes that the browser will decode and compare every ordinate
// against the independent little-endian coordinate digest from the source build.
const crypto=require('node:crypto');
const readline=require('node:readline');
const basins=require('../src/global-basins.js');
const geometry=require('../src/geometry.js');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
  try {
    const {asset,coordinateHash}=JSON.parse(line);
    const shape=geometry.normalize(basins.decodeGeometry(asset));
    const rings=shape.type==='Polygon'?shape.coordinates:shape.coordinates.flat();
    const bytes=Buffer.allocUnsafe(16*rings.reduce((n,r)=>n+r.length,0));
    let offset=0;
    for(const ring of rings)for(const [x,y] of ring){bytes.writeDoubleLE(x,offset);bytes.writeDoubleLE(y,offset+8);offset+=16;}
    if(digest(bytes)!==coordinateHash)throw Error('Packed basin coordinates differ from the source preparation.');
    console.log(JSON.stringify({sha256:digest(JSON.stringify(shape)),vertices:offset/16}));
  }catch(error){console.log(JSON.stringify({error:error.message}));}
});
