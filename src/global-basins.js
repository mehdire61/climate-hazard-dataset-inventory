/* Versioned, local assets. Each selected polygon is decoded without coordinate rounding. */
(function(root){
  'use strict';
  const revision='v1', layers={mrb:{edition:'2020',level:0},l5:{edition:'1.0',level:5},l6:{edition:'1.0',level:6}};
  const pages=new Map(), shapes=new Map(), deliveries=new Map();
  const checkedShapes=new WeakSet();
  const geo=()=>root.SiteGeometry || require('./geometry.js');
  const turf=()=>root.turf || require('../vendor/turf.min.js');
  const hash=text=>(root.SiteAreas || require('./areas.js')).sha256(text);
  const abort=signal=>{if(signal?.aborted)throw new DOMException('Boundary search cancelled.','AbortError');};
  function inflate(value) {
    const bytes=typeof Buffer!=='undefined'?new Uint8Array(Buffer.from(value,'base64')):Uint8Array.from(atob(value),c=>c.charCodeAt(0));
    return (root.pako || require('../vendor/pako-inflate.min.js')).ungzip(bytes);
  }
  function decodeGeometry(asset) {
    const [type,layout,value]=asset, bytes=inflate(value), count=bytes.length/16;
    if (!Number.isInteger(count)||count!==layout.flat().reduce((a,b)=>a+b,0)||count>100000) throw Error('Invalid basin coordinate count.');
    const prior=new Uint8Array(16), view=new DataView(prior.buffer);
    let i=0;
    const parts=layout.map(rings=>rings.map(length=>Array.from({length},()=>{
      for(let j=0;j<16;j++)prior[j]^=bytes[j*count+i];
      i++;
      return [view.getFloat64(0,true),view.getFloat64(8,true)];
    })));
    return {type,coordinates:type==='Polygon'?parts[0]:parts};
  }
  function receive(key,value) {
    const pending=deliveries.get(key);
    if (pending) pending(value);
  }
  async function readAsset(key) {
    if (!/^(mrb|l5|l6)-(index|\d+)$/.test(key)) throw Error('Unknown basin asset.');
    if(typeof document==='undefined') {
      const fs=require('node:fs'), path=require('node:path');
      const text=await fs.promises.readFile(path.join(__dirname,'../basins',revision,key+'.js'),'utf8');
      const prefix='SiteGlobalBasins.receive('+JSON.stringify(key)+',';
      if(!text.startsWith(prefix)||!text.trimEnd().endsWith(');'))throw Error('Invalid basin package.');
      return JSON.parse(text.trimEnd().slice(prefix.length,-2));
    }
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');let value,finished=false;
      deliveries.set(key,result=>{if(document.currentScript===script)value=result;});
      function finish(error) {
        if(finished)return;
        finished=true;clearTimeout(timer); deliveries.delete(key); script.remove();
        if(error)reject(error);else resolve(value);
      }
      const timer=setTimeout(()=>finish(Error('Boundary asset timed out. Retry the search.')),30000);
      script.onload=()=>finish(value===undefined?Error('Boundary asset did not load correctly.'):null);
      script.onerror=()=>finish(Error('Boundary asset unavailable. Open the complete release folder or retry the hosted preview.'));
      script.src=new URL('basins/'+revision+'/'+key+'.js',document.baseURI).href;
      document.head.append(script);
    });
  }
  function cached(cache,key,loader,limit) {
    if (cache.has(key)) {
      const hit=cache.get(key);cache.delete(key);cache.set(key,hit);return hit.promise;
    }
    const entry={promise:loader(),ready:false};cache.set(key,entry);
    entry.promise.then(()=>{
      entry.ready=true;
      for(const [old,item] of cache) {
        if(cache.size<=limit)break;
        if(item.ready)cache.delete(old);
      }
    },()=>{if(cache.get(key)===entry)cache.delete(key);});
    return entry.promise;
  }
  const indexes=new Map();
  async function index(layer) {
    if(!Object.hasOwn(layers,layer))throw Error('Unknown global basin layer.');
    return cached(indexes,layer,async()=>{
      const text=new TextDecoder().decode(inflate(await readAsset(layer+'-index')));
      const manifest=root.GlobalBasinEdition || (typeof require==='function' && require('../data/global-basin-edition.json'));
      if(!manifest || await hash(text)!==manifest.layers[layer].sha256)throw Error('The basin index differs from this release. Open a matching release folder.');
      const rows=JSON.parse(text);
      const countryCounts=Object.create(null);
      for(const row of rows)for(const country of row.countries)countryCounts[country]=(countryCounts[country]||0)+1;
      return {rows,byId:new Map(rows.map(row=>[row.id,row])),countryCounts};
    },3);
  }
  async function getShape(layer,row) {
    const key=layer+'-'+row.shard;
    return cached(shapes,layer+'/'+row.id,async()=>{
      const pending=cached(pages,key,()=>readAsset(key),8);
      const block=await pending;
      try{
        if(!Object.hasOwn(block,row.id))throw Error('Selected basin is absent from its package.');
        const decoded=decodeGeometry(block[row.id]);
        if(await hash(JSON.stringify(decoded))!==row.sha256)throw Error('The selected basin geometry does not match its release checksum.');
        checkedShapes.add(decoded);
        return geo().normalize(decoded);
      }catch(error){
        if(pages.get(key)?.promise===pending)pages.delete(key);
        throw error;
      }
    },8);
  }
  const fold=text=>String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/\bst(?:\.(?=$|[\s-])|(?=[\s-]))/g,'saint').replace(/[-–—/]+/g,' ').replace(/\s+/g,' ').trim();
  // These terms discover the published whole basin through its contributing rivers.
  const riverNames={
    '2320':{terms:['tigris','euphrates','tigris euphrates','euphrates tigris'],note:'Includes the Tigris and Euphrates. Selection covers the whole Shatt al Arab basin.'},
    '5309':{terms:['darling','darling river','baaka','murray darling'],note:'Includes the Darling / Baaka. Selection covers the whole GRDC Murray basin.'}
  };
  const label=(layer,row)=>layer==='mrb'?row.name:'Local sub-basin · Pfafstetter '+row.fields.PFAF_ID;
  async function search({layer,text='',country='',point,page=0,signal}) {
    abort(signal);const {rows,countryCounts}=await index(layer);abort(signal);
    if(point&&(!Number.isFinite(point.lat)||Math.abs(point.lat)>90||!Number.isFinite(point.lon)||Math.abs(point.lon)>180))throw Error('Enter valid latitude and longitude.');
    const term=fold(text), found=[];
    for(const row of rows) {
      if(!point && country && !row.countries.includes(country))continue;
      if(point) {
        const xs=Math.abs(point.lon)===180?[180,-180]:[point.lon];
        if(!row.boxes.some(b=>point.lat>=b[1]&&point.lat<=b[3]&&xs.some(x=>x>=b[0]&&x<=b[2])))continue;
        const shape=await getShape(layer,row);abort(signal);
        if(!xs.some(x=>turf().booleanPointInPolygon([x,point.lat],shape)))continue;
      }
      let matchNote='';
      if(!point && term && !row.id.startsWith(term) && !(layer==='mrb'?fold(row.name).includes(term):String(row.fields.PFAF_ID).startsWith(term))){
        const alternative=layer==='mrb'&&riverNames[row.id];
        if(!alternative || term.length<3 || !alternative.terms.some(name=>name.startsWith(term)))continue;
        matchNote=alternative.note;
      }
      found.push({row,matchNote});
    }
    const start=Math.max(0,page)*12;
    // A consumer editing a result must not alter the checksum-verified index.
    return {total:found.length,countryCounts:Object.assign(Object.create(null),countryCounts),
      items:found.slice(start,start+12).map(({row,matchNote})=>({id:row.id,name:label(layer,row),countries:row.countries.slice(),areaKm2:row.areaKm2,layer,matchNote}))};
  }
  function reference(source) {
    if(!source||!Object.hasOwn(layers,source.layer)||source.revision!==revision||source.edition!==layers[source.layer].edition||
      typeof source.id!=='string'||!/^\d{1,12}$/.test(source.id)||!/^[a-f0-9]{64}$/.test(source.geometrySha256))return null;
    return {layer:source.layer,edition:source.edition,revision,id:source.id,sha256:source.geometrySha256};
  }
  function reported(source,geometry) {
    if(source?.kind!=='global-basin'||!Object.hasOwn(layers,source.layer)||!/^\d{1,12}$/.test(source.id)||
       !/^[a-f0-9]{64}$/.test(source.geometrySha256)||![source.edition,source.revision].every(v=>typeof v==='string'&&/^[\w.-]{1,40}$/.test(v)))return null;
    const fields={};
    for(const key of ['MRBID','HYBAS_ID','PFAF_ID','NEXT_DOWN','MAIN_BAS','SUB_AREA','UP_AREA','COAST','ENDO']) {
      if(Number.isFinite(source.fields?.[key]))fields[key]=source.fields[key];
    }
    return {kind:'global-basin',verified:false,id:source.id,layer:source.layer,edition:source.edition,
      revision:source.revision,level:layers[source.layer].level,geometrySha256:source.geometrySha256,fields,
      providerAreaKm2:Number.isFinite(source.providerAreaKm2)?source.providerAreaKm2:null,
      screeningAreaKm2:geo().areaKm2(geometry),processing:String(source.processing||'').slice(0,500),
      ...(typeof source.citation==='string'?{citation:source.citation.slice(0,3500)}:{}),
      qualifications:Array.isArray(source.qualifications)?source.qualifications.filter(x=>typeof x==='string').slice(0,4).map(x=>x.slice(0,250)):[],
      note:'The saved project supplies this boundary attribution. Its embedded polygon is available for offline screening.'};
  }
  function areaDifference(source) {
    const local=source.providerAreaKm2, polygon=source.screeningAreaKm2;
    if(!Number.isFinite(local) || local<=0 || !Number.isFinite(polygon) || Math.abs(polygon-local)<=local*0.10)return '';
    const area=polygon.toLocaleString('en-US',{maximumFractionDigits:polygon<1?3:1});
    const screening='Scale screening uses the spherical polygon area of '+area+' km². ';
    if(source.layer!=='mrb' && Math.round(polygon*10)/10===local)return screening+'It agrees with the provider’s local area at the reported precision of 0.1 km².';
    return screening+'It differs from the provider’s '+(source.layer==='mrb'?'basin':'local')+' area by more than 10%.';
  }
  function facts(source) {
    if(source?.kind!=='global-basin')return [];
    const major=source.layer==='mrb', f=source.fields;
    return [
      ['Boundary type',major?'GRDC named major basin':'BasinATLAS local sub-basin'],
      ['Footprint meaning',major?'Full mapped GRDC basin, including cross-border portions.':'The polygon covers the local Pfafstetter unit. Cumulative upstream area refers to the unit outlet. Finding a unit by location does not delineate drainage to the clicked point.'],
      ['Source edition',source.edition],['Preparation revision',source.revision],
      [major?'GRDC basin ID':'HydroBASINS ID',source.id],
      ...(!major?[['Pfafstetter level',source.level],['Pfafstetter code',f.PFAF_ID],
        ['Next downstream ID',f.NEXT_DOWN],['Main basin ID',f.MAIN_BAS]]:[]),
      [major?'Provider basin area (km²)':'Provider local area (km²)',Number.isFinite(source.providerAreaKm2)?Number(source.providerAreaKm2.toFixed(3)):null],
      ...(!major?[['Provider upstream area at unit outlet (km²)',f.UP_AREA],['Coastal grouping (COAST)',f.COAST],['Internal drainage (ENDO)',f.ENDO]]:[]),
      ['Screening polygon area, spherical (km²)',Number(source.screeningAreaKm2.toFixed(3))],
      ['Boundary qualifications',[...source.qualifications,areaDifference(source)].filter(Boolean).join(' ') || 'None flagged'],
      ['Boundary preparation',source.processing],['Boundary geometry SHA-256',source.geometrySha256],
      ['Boundary attribution',source.verified===false?'Reported by saved project; unverified':'Verified against packaged source edition'],
      ['Boundary source',major?'https://mrb.grdc.bafg.de/':'https://doi.org/10.6084/m9.figshare.9890531'],
      ...(source.citation?[['Source citation and acknowledgments',source.citation]]:[])
    ];
  }
  const verified=new WeakMap();
  const indexedCountries=new WeakMap();
  async function load(layer,id,{signal}={}) {
    const {byId}=await index(layer);abort(signal);const row=byId.get(id);
    if(!row)throw Error('This basin ID is unavailable in the selected edition.');
    const geometry=await getShape(layer,row);abort(signal);
    const major=layer==='mrb', config=layers[layer], fields=row.fields;
    const warnings=[];
    if(fields.COAST===1)warnings.push('Grouped coastal drainages can have separate outlets.');
    if(fields.ENDO>0)warnings.push(fields.ENDO===2?'Internal drainage sink. A downstream link may be virtual.':'Part of an internally draining basin.');
    if(row.boxes.some(b=>b[3]>60))warnings.push('North of 60°N, this boundary uses coarser HYDRO1k elevation data. Check local divides.');
    const source={kind:'global-basin',verified:true,layer,id,revision,edition:config.edition,level:config.level,
      provider:major?'Global Runoff Data Centre (GRDC), BfG':'HydroATLAS / HydroSHEDS',
      dataset:major?'GRDC Major River Basins of the World':'BasinATLAS standard sub-basins',
      url:major?'https://mrb.grdc.bafg.de/':'https://doi.org/10.6084/m9.figshare.9890531',
      terms:major?'https://mrb.grdc.bafg.de/':'https://www.hydrosheds.org/hydroatlas',boundaryLicense:major?'GRDC public use with full citation and HydroSHEDS acknowledgment':'HydroATLAS v1.0 collective database, CC BY 4.0; component terms apply',
      citation:(root.GlobalBasinEdition?.credits||require('../data/global-basin-credits.json'))[major?'mrb':'atlas'],
      fields:{...fields},providerAreaKm2:row.areaKm2,screeningAreaKm2:geo().areaKm2(geometry),
      countries:row.countries.slice(),geometrySha256:row.sha256,processing:row.processing,vintage:config.edition,
      note:warnings.join(' '),qualifications:warnings};
    verified.set(geometry,Object.freeze(reference(source)));
    indexedCountries.set(geometry,Object.freeze(row.countries.slice()));
    return {name:label(layer,row)+(major?' · GRDC major basin':' · '+id),geometry,source};
  }
  const api={receive,decodeGeometry,search,load,reference,reported,facts,areaDifference,verifiedReference:geometry=>verified.get(geometry),countriesFor:geometry=>indexedCountries.get(geometry),isCheckedShape:shape=>checkedShapes.has(shape),revision,layers};
  root.SiteGlobalBasins=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
