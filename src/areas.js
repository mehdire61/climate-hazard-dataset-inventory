/* Sourced named boundaries; generalized country shapes are explicitly identified. */
(function (root) {
  'use strict';
  const CENSUS = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2026/MapServer';
  const LAYERS = Object.freeze({state: [80], county: [82], place: [28, 30]});
  const WBD = 'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer';
  const HUC_LAYERS = Object.freeze({huc12: 6, huc10: 5, huc8: 4, huc6: 3, huc4: 2, huc2: 1});
  const HUC_PAGE_SIZE = 6;
  // These WBD branches intersect the territories even where USGS omits the state tag.
  // See docs/evidence/wbd/territory-browse.json for the polygon and hierarchy checks.
  const WBD_TERRITORY_BRANCH = Object.freeze({MP:'2202', VI:'21020001'});
  const screeningOffset = kind => ({huc2:0.01,huc4:0.003,huc6:0.001}[kind] || 0.00001);
  const MAX_BYTES = 8 * 1024 * 1024;
  const geometry = () => root.SiteGeometry || (typeof require === 'function' ? require('./geometry.js') : null);
  let configured = null;
  function configure(data) { configured = data; }
  function catalog(options) { return options.data || configured || root.InventoryApp?.data?.geography || {}; }
  function countryData(options) { return options.boundaries || root.InventoryApp?.data?.countryBoundaries || (typeof require === 'function' ? require('../data/country-boundaries.json') : {}); }
  function url(layer, parameters) { return CENSUS + '/' + layer + '/query?' + new URLSearchParams(parameters); }
  async function sha256(value) {
    if (root.crypto?.subtle) return [...new Uint8Array(await root.crypto.subtle.digest('SHA-256', typeof value==='string'?new TextEncoder().encode(value):value))].map(x => x.toString(16).padStart(2,'0')).join('');
    if (typeof require === 'function') return require('node:crypto').createHash('sha256').update(value).digest('hex');
    return null;
  }
  const truncated = data => data.exceededTransferLimit || data.properties?.exceededTransferLimit;
  async function request(url, options) {
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener('abort', abort, {once: true});
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 30000);
    try {
      controller.signal.throwIfAborted();
      const response = await (options.fetchImpl || root.fetch)(url, {signal: controller.signal, credentials: 'omit'});
      if (response.status !== 200) throw new Error('Boundary provider returned HTTP ' + response.status + '. Retry or use a GeoJSON boundary.');
      if (response.headers?.get('content-range')) throw new Error('Boundary provider returned a partial response. Retry or use a complete GeoJSON boundary.');
      const tooLarge = () => new Error('Boundary response exceeds the 8 MB browser limit. Use a smaller area or prepare a coarser GeoJSON file.');
      if (Number(response.headers?.get('content-length')) > MAX_BYTES) {await response.body?.cancel(); throw tooLarge();}
      let raw;
      if (response.body?.getReader) {
        const reader=response.body.getReader(), chunks=[]; let bytes=0;
        while (true) {const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();throw tooLarge();}chunks.push(value);}
        raw=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}
      } else {raw=new Uint8Array(await response.arrayBuffer());if(raw.length>MAX_BYTES)throw tooLarge();}
      let data;
      try { data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); } catch (_) { throw new Error('Boundary provider returned invalid JSON or UTF-8.'); }
      if (!data || typeof data!=='object') throw new Error('Boundary provider returned no usable response.');
      if (data.error) throw new Error('Boundary provider: ' + (data.error.message || 'request failed'));
      const rawSha256=await sha256(raw);
      controller.signal.throwIfAborted();
      return {data, receipt: {url, resolvedUrl: response.url || url, retrievedAt: new Date().toISOString(), rawSha256}};
    } catch (error) {
      if (controller.signal.aborted) {
        if (options.signal?.aborted) throw new DOMException('Boundary lookup cancelled.', 'AbortError');
        throw new Error('Boundary lookup timed out. Retry or supply a local GeoJSON boundary.');
      }
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
    }
  }
  const fold = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g,"'").toLowerCase();
  const aliases = {GBR:['uk','united kingdom','great britain'],USA:['us','usa','united states','united states of america'],TUR:['turkiye','turkey'],COD:['dr congo','drc','democratic republic of the congo'],MMR:['burma','myanmar'],CPV:['cape verde','cabo verde'],VNM:['viet nam','vietnam'],CIV:["cote d'ivoire","ivory coast"],SWZ:['swaziland']};
  const frenchParts=[
    ['FRA-MET','Metropolitan France',[-6,41,10,52]],['GUF','French Guiana',[-55,1,-51,6]],['REU','Réunion',[55,-22,56,-20]],
    ['MTQ','Martinique',[-62,14,-60.5,15]],['GLP','Guadeloupe',[-62,15.5,-60.5,17]],['MYT','Mayotte',[44,-14,46,-12]]
  ];
  function countryFeatures(reference){
    const features=reference.features||[],france=features.find(f=>f.properties.id==='FRA');
    if(!france || france.geometry.type!=='MultiPolygon')return features;
    const result=features.map(f=>f===france?{...f,properties:{...f.properties,name:'France (includes overseas departments)',alternateName:'France'}}:f);
    for(const [id,name,[w,s,e,n]] of frenchParts){
      if(features.some(f=>f.properties.id===id))continue;
      const parts=france.geometry.coordinates.filter(poly=>poly[0].every(([x,y])=>x>=w&&x<=e&&y>=s&&y<=n));
      if(parts.length)result.push({type:'Feature',properties:{id,name,alternateName:name,parentId:'FRA'},geometry:parts.length===1?{type:'Polygon',coordinates:parts[0]}:{type:'MultiPolygon',coordinates:parts}});
    }
    return result;
  }
  function stateCode(value, data) {
    if (!String(value || '').trim()) return null;
    const term = fold(value).trim();
    const found = (data.states || []).find(s => [s.id,s.name,s.abbreviation].some(x => fold(x) === term));
    if (!found) throw new Error('Choose a U.S. state name, postal abbreviation or two-digit FIPS code from the boundary index.');
    return found.id;
  }
  function censusSource(kind, id, layer) {
    return {provider: 'U.S. Census Bureau', dataset: 'TIGERweb ACS 2026', vintage: '2026-01-01', kind, id, layer,
      url: CENSUS + '/' + layer, coordinateReferenceSystem: 'WGS84 longitude/latitude (EPSG:4326)',
      processing: 'Provider geometry returned with outSR=4326; no simplification or coordinate rounding applied by this tool.',
      terms: 'https://www.census.gov/about/policies/copyright.html'};
  }
  function wbdUrl(kind, params) {
    return WBD + '/' + HUC_LAYERS[kind] + '/query?' + new URLSearchParams(params);
  }
  function kmlPolygons(text){
    if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Export a self-contained KML polygon layer without document type declarations.');
    const doc=new DOMParser().parseFromString(text,'application/xml'), ns='http://www.opengis.net/kml/2.2';
    if(doc.documentElement.localName!=='kml'||doc.documentElement.namespaceURI!==ns||doc.getElementsByTagName('parsererror').length)
      throw Error('Use a valid KML 2.2 polygon layer.');
    const children=(node,name)=>Array.from(node.children).filter(c=>c.namespaceURI===ns&&c.localName===name);
    if(Array.from(doc.getElementsByTagName('*')).some(el=>['Point','LineString','Model','NetworkLink','GroundOverlay','Track','MultiTrack'].includes(el.localName)))
      throw Error('Select and export just the polygon features in GIS. Mixed KML geometry and linked content cannot define one project footprint.');
    const rings=(node,tag)=>children(node,tag).map(boundary=>{
      const ring=children(boundary,'LinearRing'),coords=ring.length===1&&children(ring[0],'coordinates');
      if(coords.length!==1)throw Error('Each KML polygon boundary needs one LinearRing with coordinates.');
      return coords[0].textContent.trim().split(/\s+/).map(tuple=>tuple.split(',').map(v=>v.trim()?Number(v):NaN));
    });
    const parts=Array.from(doc.getElementsByTagNameNS(ns,'Polygon'),poly=>{
      let container=poly.parentElement;
      while(container?.namespaceURI===ns && container.localName==='MultiGeometry')container=container.parentElement;
      if(container?.namespaceURI!==ns || container.localName!=='Placemark')throw Error('Place each project polygon in a KML Placemark.');
      const outer=rings(poly,'outerBoundaryIs');
      if(outer.length!==1)throw Error('Each KML polygon needs one exterior boundary.');
      return [...outer,...rings(poly,'innerBoundaryIs')];
    });
    if(!parts.length)throw Error('The KML contains no polygons.');
    const geometry=parts.length===1?{type:'Polygon',coordinates:parts[0]}:{type:'MultiPolygon',coordinates:parts};
    const placemarks=doc.getElementsByTagNameNS(ns,'Placemark');
    const name=placemarks.length===1&&children(placemarks[0],'name')[0]?.textContent.trim();
    return name?{type:'Feature',properties:{name},geometry}:geometry;
  }
  function uploadedShape(input){
    const names=new Set();
    function visit(value,hasCrs=false){
      if(!value||typeof value!=='object')return value;
      const result={...value};
      if(Object.hasOwn(value,'crs')){hasCrs=true;names.add(value.crs?.type==='name'?value.crs.properties?.name:'unknown');delete result.crs;}
      // A legacy CRS applies only to its descendants. Undeclared siblings
      // still use GeoJSON's default WGS84 longitude and latitude.
      if(!hasCrs&&['Polygon','MultiPolygon'].includes(value.type))names.add('EPSG:4326');
      if(value.type==='Feature')result.geometry=visit(value.geometry,hasCrs);
      if(value.type==='FeatureCollection'&&Array.isArray(value.features))result.features=value.features.map(feature=>visit(feature,hasCrs));
      return result;
    }
    const stripped=visit(input);
    const nad83=v=>typeof v==='string'&&/^(?:EPSG:4269|urn:ogc:def:crs:EPSG::4269)$/i.test(v);
    if(![...names].some(nad83)){
      const shape=geometry().normalize(input);
      return {shape,notes:geometry().normalizationNotes(shape)};
    }
    if(![...names].every(nad83))throw Error('The file declares mixed coordinate systems. Transform all polygons to one WGS84 GeoJSON layer in GIS.');
    const shape=geometry().normalize(stripped),turf=root.turf || require('../vendor/turf.min.js');
    // Verify the whole polygon, including the space between vertices, against
    // the conservatively mapped portion of the operation's area of use.
    const [w,s,e,n]=turf.bbox(shape);
    const outside=()=>Error('This NAD83 footprint is outside the verified mainland, island and nearshore screening area for EPSG:1188. Transform it in GIS to WGS84 using the appropriate local datum operation.');
    if(w< -172.54||s<23.81||e> -47.74||n>86.46)throw outside();
    const reference=root.InventoryApp?.data?.northAmericaPoints || (typeof require==='function'&&require('../data/north-america-point-boundaries.json'));
    const pieces=(reference?.nad83Area?.parts||[]).filter(part=>{
      const [west,south,east,north]=turf.bbox(part);return w<east&&e>west&&s<north&&n>south;
    }).map(part=>turf.feature(part));
    if(!pieces.length||turf.difference(turf.featureCollection([turf.feature(shape),...pieces])))throw outside();
    return {shape,operation:'EPSG:1188',notes:['NAD83 (EPSG:4269) to WGS84 using EPSG:1188, published accuracy 4 m. This operation retains horizontal longitude/latitude at screening precision.',...geometry().normalizationNotes(shape)]};
  }
  function checkedAreaDifference(turf,feature,shape,error) {
    const original=turf.area(feature),delta=Math.abs(turf.area(shape)-original);
    if(!Number.isFinite(delta)||delta>Math.max(0.001,original*1e-10))throw error;
    return delta;
  }
  // TIGER and WBD sometimes encode two simple rings as one walk through a shared vertex.
  // Split only at identical source coordinates. Check ring orientation, containment and area
  // before passing the entire footprint through the same validator used for a project upload.
  function providerShape(collection) {
    try {return {shape:geometry().normalize(collection),note:''};}
    catch(error) {
      if(!/repeats a vertex/.test(error.message))throw error;
      const feature=collection.features[0], raw=feature.geometry;
      const parts=raw.type==='Polygon'?[raw.coordinates]:raw.coordinates;
      const turf=root.turf || require('../vendor/turf.min.js');
      if(collection.features.length!==1 || turf.coordAll(feature).length>geometry().limits.maxVertices)throw error;
      const prepared=[];let splits=0,backtracks=0;
      function signed(ring) {
        const [x,y]=ring[0];
        return ring.slice(1).reduce((n,p,i)=>n+(ring[i][0]-x)*(p[1]-y)-(p[0]-x)*(ring[i][1]-y),0);
      }
      for(const polygon of parts){
        const shells=[],holes=[];
        for(const [index,ring] of polygon.entries()){
          const direction=Math.sign(signed(ring)), stack=[],seen=new Map();
          if(!direction || ring[0].join()!==ring.at(-1).join())throw error;
          for(const point of ring){
            if(point.length!==2 || !point.every(Number.isFinite) || Math.abs(point[0])>180 || Math.abs(point[1])>90)throw error;
            const key=point.join(), at=seen.get(key);
            if(at===undefined){seen.set(key,stack.length);stack.push(point);continue;}
            const loop=stack.slice(at).concat([point]);
            for(const p of stack.splice(at+1))seen.delete(p.join());
            if(loop.length<=3){backtracks++;continue;}
            const sign=Math.sign(signed(loop));
            if(!sign)throw error;
            ((sign===direction)===(index===0)?shells:holes).push(loop);
            splits++;
          }
          if(stack.length!==1)throw error;
        }
        const components=shells.map(ring=>[ring]);
        for(const hole of holes){
          const containing=components.filter(([shell])=>{
            const boundary=turf.polygon([shell]);
            return hole.some((p,i)=>i>0 && turf.booleanPointInPolygon([(p[0]+hole[i-1][0])/2,(p[1]+hole[i-1][1])/2],boundary,{ignoreBoundary:true}));
          }).sort((a,b)=>Math.abs(signed(a[0]))-Math.abs(signed(b[0])));
          if(!containing.length)throw error;
          containing[0].push(hole);
        }
        prepared.push(...components);
        splits-=polygon.length;
      }
      // A dangling spike has no area but changes the boundary line. Leave it for explicit source review.
      if(backtracks || !splits)throw error;
      const shape=geometry().normalize(prepared.length===1?{type:'Polygon',coordinates:prepared[0]}:{type:'MultiPolygon',coordinates:prepared});
      const delta=checkedAreaDifference(turf,feature,shape,error);
      return {shape,note:' Split provider rings at repeated identical vertices ('+splits+' additional rings). Retained source coordinates and checked topology and spherical area; area difference '+delta.toPrecision(3)+' m².'};
    }
  }
  const jurisdictions=new WeakMap();
  const wbdShapes=new WeakSet();
  const verifiedNamed=new Map();
  function namedKey(kind,id,detail){return [kind,id,detail].join('/');}
  const receiptStore='climate-inventory-boundary-fingerprints/1';
  function storedReceipts(){
    try{const saved=JSON.parse(root.localStorage?.getItem(receiptStore)||'[]');return Array.isArray(saved)?saved.slice(-256):[];}
    catch{return [];}
  }
  async function rememberNamed(key,hash){
    if(!hash)return;
    verifiedNamed.set(key,hash);
    if(verifiedNamed.size>256)verifiedNamed.delete(verifiedNamed.keys().next().value);
    try{
      if(!root.localStorage)return;
      const fingerprint=await sha256(key+'/'+hash);
      const receipts=storedReceipts().filter(entry=>entry!==fingerprint);
      root.localStorage.setItem(receiptStore,JSON.stringify([...receipts.slice(-255),fingerprint]));
    }catch{/* Restricted storage still permits in-session verification. */}
  }
  async function restoreNamed(query,source,options={}){
    const kind=source.censusKind||source.hucKind||source.kind,id=source.id;
    const wbd=Object.hasOwn(HUC_LAYERS,kind);
    const layer=source.layer, detail=wbd?(source.maxAllowableOffsetDegrees===0?'full':'screening'):layer;
    if(wbd ? !new RegExp('^\\d{'+kind.slice(3)+'}$').test(id)||![0,screeningOffset(kind)].includes(source.maxAllowableOffsetDegrees) :
        !['county','place'].includes(kind)||!LAYERS[kind].includes(layer)||!new RegExp('^\\d{'+(kind==='county'?5:7)+'}$').test(id))return;
    const hash=await sha256(JSON.stringify(query.geometry)),key=namedKey(kind,id,detail);
    if(!hash||hash!==(source.geometrySha256||source.reportedGeometrySha256)){
      query.areaSource.note+=' The saved geometry does not match its recorded checksum. Screening uses the supplied footprint without named-boundary verification.';
      return;
    }
    const reference=root.InventoryApp?.data?.censusStates || (typeof require==='function'&&require('../data/census-state-signatures.json'));
    let verified=verifiedNamed.get(key)===hash||reference?.namedBoundaries?.[key]===hash||
      storedReceipts().includes(await sha256(key+'/'+hash));
    if(!verified && root.navigator?.onLine!==false){
      try{
        // Construct the provider request from a validated layer and ID. The file's URL and checksum cannot establish provenance.
        const authoritative=await load({kind,id,layer},{...options,wbdDetail:wbd?detail:undefined,timeoutMs:options.timeoutMs||7000});
        verified=authoritative.source.geometrySha256===hash;
      }catch{/* Keep the embedded polygon and disclose unavailable corroboration. */}
    }
    if(!verified){query.areaSource.note+=' The provider geometry could not be confirmed. The national shortlist can differ until the boundary is verified.';return;}
    if(wbd)wbdShapes.add(query.geometry);else jurisdictions.set(query.geometry,countryOfCensusId(id));
    query.areaSource.footprintVerified=true;
    query.areaSource.note='The saved polygon and boundary identifier match an independently verified '+(wbd?'USGS WBD':'Census')+' geometry. Other saved attributes are reported by the project.';
  }
  function countryOfCensusId(id){return ({60:'ASM',66:'GUM',69:'MNP',72:'PRI',78:'VIR'})[id.slice(0,2)]||'USA';}
  function censusJurisdiction(shape,id){
    if(!jurisdictions.has(shape) && id){
      const data=configured||root.InventoryApp?.data?.geography||(typeof require==='function'&&require('../data/geography.json'));
      const sample=data?.examples?.find(a=>a.source?.provider==='U.S. Census Bureau'&&a.source.id===id);
      if(sample?.geometry && shape.type===sample.geometry.type && JSON.stringify(shape.coordinates)===JSON.stringify(sample.geometry.coordinates))
        jurisdictions.set(shape,countryOfCensusId(id));
    }
    return jurisdictions.get(shape);
  }
  async function restoreState(query,id){
    if(!/^\d{2}$/.test(id||''))return;
    const reference=root.InventoryApp?.data?.censusStates || (typeof require==='function'&&require('../data/census-state-signatures.json'));
    const entry=reference?.states[id];
    if(!entry || await sha256(JSON.stringify(query.geometry))!==entry.geometrySha256)return;
    jurisdictions.set(query.geometry,countryOfCensusId(id));
    query.areaName=entry.name;
    query.areaSource={...censusSource('state',id,LAYERS.state[0]),geometrySha256:entry.geometrySha256,
      processing:'Embedded polygon matches the verified Census state geometry SHA-256 from '+reference.checked+'.'};
  }
  function wbdMetadata(attributes, kind) {
    const id = attributes?.[kind], name = attributes?.name, states = attributes?.states ?? '';
    const level = HUC_LAYERS[kind] * 2;
    if (typeof id !== 'string' || !/^\d+$/.test(id) || id.length !== level ||
        typeof name !== 'string' || !name.trim() || typeof states !== 'string') {
      throw new Error('USGS returned an incomplete hydrologic-unit identity.');
    }
    const reported = states.split(',').map(s => s.trim());
    const hierarchyStates = Object.keys(WBD_TERRITORY_BRANCH).filter(state => {
      const branch = WBD_TERRITORY_BRANCH[state];
      return !reported.includes(state) && (id.startsWith(branch) || branch.startsWith(id));
    });
    const label = [states, ...hierarchyStates.map(state=>state+' from WBD hierarchy')].filter(Boolean).join(', ');
    return {id, kind, unitName:name.trim(), name:'HUC' + level + ' ' + id + ' · ' + name + (label ? ' (' + label + ')' : ''), states,
      ...(hierarchyStates.length ? {hierarchyStates} : {})};
  }
  async function searchWbd(input, options) {
    const {kind, point, page = 0} = input;
    const term = String(input.text || '').trim();
    const level = HUC_LAYERS[kind] * 2;
    const numeric = /^\d+$/.test(term), exact = numeric && term.length === level;
    if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(page * HUC_PAGE_SIZE)) throw new Error('Invalid hydrologic-unit results page.');
    const params = {f:'json', outFields:kind + ',name,states', returnGeometry:'false',
      orderByFields:'name,' + kind, resultRecordCount:String(HUC_PAGE_SIZE), resultOffset:String(page * HUC_PAGE_SIZE)};
    if (point) {
      if (!Number.isFinite(point.lon) || Math.abs(point.lon) > 180 ||
          !Number.isFinite(point.lat) || Math.abs(point.lat) > 90) throw new Error('Enter a valid latitude and longitude for the hydrologic unit lookup.');
      Object.assign(params, {geometryType:'esriGeometryPoint', geometry:[point.lon,point.lat].join(','),
        inSR:'4326', spatialRel:'esriSpatialRelIntersects'});
    } else if (exact) {
      params.where = kind + "='" + term + "'";
    } else if (numeric) {
      if (term.length > level || term.length % 2) throw new Error('Enter the complete ' + level + '-digit HUC or a shorter parent HUC with an even number of digits. Keep leading zeros.');
      params.where = kind + " LIKE '" + term + "%'";
    } else if (term) {
      if (term.length < 2 || term.length > 80 || /[\x00-\x1f%_]/.test(term)) throw new Error('Enter a complete HUC code or 2–80 name characters without wildcards.');
      const words=term.toUpperCase().split(/[\s\u2010-\u2014-]+/).filter(Boolean);
      if (words.join('').length<2) throw new Error('Enter at least two name characters for the hydrologic unit lookup.');
      params.where = "UPPER(name) LIKE '%" + words.map(word=>word.replace(/'/g, "''")).join('%') + "%'";
    }
    if (!point && !exact && input.state) {
      const data=catalog(options), id=stateCode(input.state,data);
      const abbreviation=data.states.find(state=>state.id===id).abbreviation;
      let filter = "states LIKE '%" + abbreviation + "%'";
      const branch = WBD_TERRITORY_BRANCH[abbreviation];
      if (branch) {
        const match = level > branch.length ? kind+" LIKE '"+branch+"%'" : kind+"='"+branch.slice(0,level)+"'";
        filter = '('+filter+' OR '+match+')';
      }
      params.where = params.where ? params.where + ' AND ' + filter : filter;
    }
    if (!point && !params.where) params.where = '1=1';
    const answer = await request(wbdUrl(kind, params), options);
    if (!Array.isArray(answer.data.features)) throw new Error('USGS returned no list of hydrologic units.');
    const items = answer.data.features.map(feature => wbdMetadata(feature.attributes, kind));
    if (!point && numeric && items.some(item => !item.id.startsWith(term))) throw new Error('USGS returned a different hydrologic-unit code.');
    return {items, requests:[answer.receipt], complete:!truncated(answer.data)};
  }
  async function loadWbd(item, options) {
    const {kind, id} = item, level = HUC_LAYERS[kind] * 2;
    if (!/^\d+$/.test(id) || id.length !== level) throw new Error('Invalid hydrologic-unit code.');
    const detail = options.wbdDetail || 'screening';
    if (!['screening','full'].includes(detail)) throw new Error('Choose a supported WBD boundary detail.');
    const params = {f:'geojson', where:kind + "='" + id + "'", outFields:kind + ',name,states,areasqkm,loaddate' + (kind==='huc6' ? '' : ',globalid'), returnGeometry:'true', outSR:'4326'};
    const fullGeometryUrl = wbdUrl(kind, params);
    const generalized = detail === 'screening';
    if (generalized) params.maxAllowableOffset = String(screeningOffset(kind));
    const answer = await request(wbdUrl(kind, params), options);
    if (answer.data.type !== 'FeatureCollection' || truncated(answer.data) ||
        !Array.isArray(answer.data.features) || answer.data.features.length !== 1) throw new Error('USGS returned an incomplete hydrologic-unit boundary.');
    const a = answer.data.features[0].properties, metadata = wbdMetadata(a, kind);
    if (metadata.id !== id) throw new Error('Returned boundary does not match the selected HUC.');
    let shape, overlayNote = '';
    try { const prepared=providerShape(answer.data);shape=prepared.shape;overlayNote=prepared.note; }
    catch (error) {
      error.boundaryReceipt=answer.receipt;
      if (level > 6 || !generalized || !/repeats a vertex|touching/i.test(error.message)) throw error;
      const turf = root.turf || (typeof require === 'function' && require('../vendor/turf.min.js'));
      const feature = answer.data.features[0];
      if (!turf || turf.coordAll(feature).length > 100000) throw error;
      // A regional seam may be dissolved only if it preserves area. A crossing
      // can also contain a repeated vertex and must fall back to full detail.
      try {shape = geometry().normalize(turf.union(turf.featureCollection([feature,feature])));}
      catch {throw error;}
      checkedAreaDifference(turf,feature,shape,error);
      overlayNote = ' A polygon union resolved touching rings in the generalized response. The screening geometry passed topology validation.';
    }
    const date = a.loaddate == null ? null : new Date(a.loaddate);
    const loaded = date && Number.isFinite(+date) ? date.toISOString().slice(0,10) : null;
    const source = {provider:'U.S. Geological Survey', dataset:'Watershed Boundary Dataset (WBD)', kind, id,
      level, states:metadata.states, url:WBD + '/' + HUC_LAYERS[kind], fullGeometryUrl, generalized,
      ...(metadata.hierarchyStates ? {hierarchyStates:metadata.hierarchyStates,
        note:(metadata.states ? 'The USGS states field lists '+metadata.states+'.' : 'The USGS states field is empty.')+
          ' The WBD hierarchy identifies overlap with '+metadata.hierarchyStates.join(', ')+'.'} : {}),
      maxAllowableOffsetDegrees:generalized ? screeningOffset(kind) : 0, ...(overlayNote.includes('union') ? {touchingRingsDissolved:true} : overlayNote ? {providerRingsSplit:true} : {}), featureLoadDate:loaded,
      vintage:loaded ? 'USGS feature load ' + loaded : 'Live WBD service; see retrieval date',
      coordinateReferenceSystem:'WGS84 longitude/latitude (EPSG:4326)', providerAreaKm2:a.areasqkm ?? null,
      processing:(generalized ? 'USGS generalized the screening boundary with a ' + screeningOffset(kind) + '° output tolerance. Near-edge station selections may differ at full detail.' : 'Full USGS service geometry in WGS84. No generalization was requested.')+overlayNote,
      terms:'https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits',
      request:answer.receipt, retrievedAt:answer.receipt.retrievedAt, geometrySha256:await sha256(JSON.stringify(shape))};
    wbdShapes.add(shape);
    await rememberNamed(namedKey(kind,id,detail),source.geometrySha256);
    return {name:metadata.name, geometry:shape, source};
  }
  async function search(input, options = {}) {
    const data = catalog(options), kind = input?.kind, term = String(input?.text || '').trim();
    if (Object.hasOwn(HUC_LAYERS,kind)) return searchWbd(input,options);
    if (kind !== 'country' && !LAYERS[kind]) throw new Error('Select a supported boundary type.');
    if (term.length < 2 || term.length > 80 || /[\x00-\x1f%_]/.test(term)) throw new Error('Enter 2–80 characters without SQL wildcard or control characters.');
    if (kind === 'country') {
      const needle = fold(term);
      const reference=countryData(options), countries=countryFeatures(reference).map(f=>({...f.properties,iso3:f.properties.id,kind:'country'}));
      const names = c => [c.iso3,c.name,c.alternateName,...(aliases[c.iso3]||[])].map(fold);
      const exact = countries.filter(c => names(c).includes(needle));
      const items = exact.length ? exact : countries.filter(c => names(c).some(name=>name.includes(needle))).sort((a,b)=>Number(names(b).some(name=>name.startsWith(needle)))-Number(names(a).some(name=>name.startsWith(needle)))||a.name.localeCompare(b.name));
      return {items, notes: [reference.source.note], requests: [], complete: true};
    }
    const state = stateCode(input.state, data);
    const stateMatch=kind==='state' && (data.states||[]).find(s=>[s.id,s.abbreviation].some(v=>fold(v)===fold(term)));
    const escaped = term.toUpperCase().replace(/\bDONA ANA\b/g,'DOÑA ANA').replace(/'/g, "''");
    const where = stateMatch?"GEOID='"+stateMatch.id+"'":"UPPER(NAME) LIKE '%" + escaped + "%'" + (state && kind !== 'state' ? " AND STATE='" + state + "'" : '');
    const requests = [], notes = [], items = [];
    let complete = true;
    // Keep place layers distinguishable, including a partial outage of one layer.
    for (const layer of LAYERS[kind]) {
      try {
        const answer = await request(url(layer, {f:'json',where,outFields:'GEOID,NAME,STATE',returnGeometry:'false',orderByFields:'NAME,GEOID',resultRecordCount:'100'}), options);
        if (!Array.isArray(answer.data.features)) throw new Error('Boundary search returned no feature array.');
        if (truncated(answer.data) || answer.data.features.length >= 100) {
          complete = false; notes.push('Name search returned a first batch of up to 100 matches per layer. Refine the name or state to see a complete selection list.');
        }
        const matches = answer.data.features.map(feature => {
          const a = feature.attributes;
          if (!a || typeof a.GEOID !== 'string' || typeof a.NAME !== 'string') throw new Error('Boundary search metadata are incomplete.');
          const stateName = (data.states || []).find(s => s.id === a.STATE)?.name;
          const name = a.NAME + (kind !== 'state' && stateName ? ', ' + stateName : '');
          return {id:a.GEOID,name,kind,layer,state:a.STATE,source:censusSource(kind,a.GEOID,layer)};
        });
        items.push(...matches);
        requests.push(answer.receipt);
      } catch (error) {
        if (error.name === 'AbortError' || LAYERS[kind].length === 1) throw error;
        complete = false; notes.push('The ' + (layer === 28 ? 'incorporated-place' : 'census-designated-place') + ' search was incomplete: ' + error.message);
      }
    }
    if (!requests.length) throw new Error('Census place search is unavailable. Both place layers failed. Retry Find boundaries.');
    return {items:items.sort((a,b) => a.name.localeCompare(b.name)), notes:[...new Set(notes)], requests, complete};
  }
  async function load(item, options = {}) {
    if (!item || typeof item.id !== 'string') throw new Error('Choose a boundary result first.');
    if (Object.hasOwn(HUC_LAYERS,item.kind)) {
      try {return await loadWbd(item,options);}
      catch(error){
        if(options.wbdDetail==='full'||error.code!=='GEOMETRY'||!/cross|overlap|touch|repeats a vertex|invalid polygon topology/i.test(error.message))throw error;
        // Some fine-level WBD screening responses introduce actual crossings. Retrieve
        // the full source polygon instead of moving coordinates or guessing a repair.
        const full=await loadWbd(item,{...options,wbdDetail:'full'});
        full.source.requestedDetail='screening';full.source.screeningRequest=error.boundaryReceipt;
        full.source.processing='The requested screening geometry failed topology validation. Retrieved and validated the full USGS geometry for this unit. '+full.source.processing;
        return full;
      }
    }
    let target, source, name = item.name;
    if (item.kind === 'country') {
      options.signal?.throwIfAborted();
      const reference=countryData(options), known=countryFeatures(reference).find(f => f.properties.id === item.id);
      if (!known) throw new Error('Country is missing from the sourced boundary index.');
      const shape=geometry().normalize(known.geometry);
      return {name:known.properties.name+' (generalized country boundary)',geometry:shape,
        source:{...reference.source,id:item.id,kind:'country',generalized:true,geometrySha256:await sha256(JSON.stringify(shape)),
          coordinateReferenceSystem:'WGS84 longitude/latitude (EPSG:4326)',featureIds:[known.properties.parentId||item.id],
          ...(known.properties.parentId?{processing:'Selected complete mapped polygon components from the bundled France boundary.'}:{})}};
    } else {
      if (!LAYERS[item.kind]?.includes(item.layer) || !new RegExp('^\\d{' + ({state:2,county:5,place:7}[item.kind] || 0) + '}$').test(item.id)) throw new Error('Boundary identifier or layer is invalid.');
      target = url(item.layer, {f:'geojson',where:"GEOID='" + item.id + "'",outFields:'GEOID,NAME,STATE',returnGeometry:'true',outSR:'4326'});
      source = censusSource(item.kind,item.id,item.layer);
    }
    const answer = await request(target, options);
    if (truncated(answer.data)) throw new Error('Provider returned a partial boundary. Use a complete GeoJSON boundary.');
    if (answer.data.type !== 'FeatureCollection' || !Array.isArray(answer.data.features) || !answer.data.features.length) throw new Error('Provider returned no polygon boundary.');
    if (item.kind !== 'country' && (answer.data.features.length !== 1 || answer.data.features[0].properties?.GEOID !== item.id)) throw new Error('Returned boundary does not match the selected Census identifier.');
    let shape;
    try {
      const prepared=providerShape(answer.data);shape=prepared.shape;source.processing+=prepared.note;
      jurisdictions.set(shape,countryOfCensusId(item.id));
    }
    catch (error) {error.sourceGeometryUrl = target; throw error;}
    const hash=await sha256(JSON.stringify(shape));
    if(item.kind!=='state')await rememberNamed(namedKey(item.kind,item.id,item.layer),hash);
    return {name, geometry:shape, source:{...source,...answer.receipt,geometrySha256:hash,featureIds:answer.data.features.map(feature => feature.properties?.GEOID || feature.properties?.shapeID || null),request:answer.receipt}};
  }
  const api = {search,load,configure,screeningOffset,sha256,countryFeatures,restoreState,restoreNamed,uploadedShape,kmlPolygons,censusJurisdiction,isWbd:shape=>wbdShapes.has(shape)};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SiteAreas = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
