// node tests/project-map-browser.cjs <inventory URL or file URL> [chromium|chrome|msedge|firefox]
const assert=require('node:assert/strict');
const {chromium,firefox}=require('playwright-core');
const [url,engine='chromium']=process.argv.slice(2);

(async()=>{
  const browser=engine==='firefox'?await firefox.launch():await chromium.launch(engine==='chromium'?{}:{channel:engine});
  try {
    const page=await browser.newPage({viewport:{width:1000,height:830},reducedMotion:'reduce'}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const result=await page.evaluate(()=>{
      // Use the bundled Leaflet projections and SVG renderer in a separate map.
      const host=document.createElement('div');
      host.style='width:950px;height:510px;position:fixed;top:0;left:0;z-index:9000;background:white';
      document.body.append(host);
      const rectangles=[],out={},original=L.map;
      let map,api;
      try {
        L.map=(...args)=>{map=original(...args);return map;};
        api=ProjectMap.create(host,{onRectangle:r=>rectangles.push(r),onPoint:p=>out.point=p,
          onStation:id=>out.selected=id,onStationSummary:s=>out.summary=s});
      } finally {L.map=original;}
      const click=(lat,lng)=>map.fire('click',{latlng:L.latLng(lat,lng)});
      const draw=(a,b,y=4)=>{
        const before=rectangles.length;
        api.beginRectangle();click(-3,a);click(y,b);
        return rectangles[before]||null;
      };
      out.rectangles=[[170,190],[-170,-190],[170,180],[-180,180],[393,33],[5,5],[2,4,-3],[-190,190]].map(pair=>draw(...pair));
      click(5,-160);out.retry=rectangles.at(-1);
      api.beginPoint();click(5,187.125);
      api.beginRectangle();click(2,2);
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      out.cancelled=!host.classList.contains('sc-map-picking');
      const q={mode:'point',lat:12,lon:29,radiusKm:200};
      api.setQuery({...q,lon:-77});api.beginRectangle();click(4,2);api.setQuery(q);
      const count=rectangles.length;click(5,3);out.stale=rectangles.length>count;
      api.beginRectangle();click(4,2);api.setQuery({...q});click(5,3);out.retained=rectangles.length===count+1;
      api.showHucPoint({lat:89,lon:10});
      out.lookupLat=map.containerPointToLatLng(map.latLngToContainerPoint([89,10])).lat;
      api.showHucPoint({lat:12,lon:29});
      out.pins=host.querySelectorAll('.sc-huc-pin').length;
      api.cancelDrawing();api.fit();
      api.setStations(['chosen','other'].map(id=>({id,lat:12,lon:29})),'chosen');
      const point=map.latLngToContainerPoint([12,29]);
      document.elementFromPoint(point.x,point.y).dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:point.x,clientY:point.y}));
      api.setStations([],'');api.setQuery({mode:'point',lat:90,lon:0,radiusKm:50});api.fit();
      api.setStations(Array.from({length:802},(_,i)=>({id:'s'+i,lat:89.8,lon:i%2?179.999:-179.999})),'');
      out.group=out.summary;
      map.eachLayer(layer=>{
        if(layer instanceof L.CircleMarker && layer.getRadius()>8)out.offsetMetres=map.distance(layer.getLatLng(),[89.8,180]);
      });
      api.setStations([],'');
      api.setQuery({mode:'area',geometry:SiteGeometry.rectangle(170,-3,-170,4),bufferKm:0});api.fit();
      const bounds=map.getBounds();
      out.visible=[bounds.getWest(),bounds.getEast()];
      api.destroy();host.remove();return out;
    });
    const bounds=(west,east,south=-3,north=4)=>({west,east,south,north});
    assert.deepEqual(result.rectangles,[bounds(170,-170),bounds(170,-170),bounds(170,180),
      bounds(-180,180),bounds(-180,180),null,null,null]);
    assert.deepEqual(result.retry,bounds(170,-160,-3,5));
    assert.deepEqual(result.point,{lat:5,lon:-172.875});
    assert(result.cancelled && !result.stale && result.retained);
    assert(Math.abs(result.lookupLat-89)<.1,JSON.stringify(result));
    assert.equal(result.pins,1);assert.equal(result.selected,'chosen');
    assert.deepEqual(result.group,{loaded:802,markers:1,grouped:true});
    assert(result.offsetMetres<1,JSON.stringify(result));
    const [west,east]=result.visible;
    assert(west<=170 && east>=190 && east-west<60,JSON.stringify(result.visible));

    const fallback=await page.evaluate(async()=>{
      // Resolve the obsolete tile request after hiding and reopening the map.
      const map=L.map(document.createElement('div')).setView([40,-100],0);
      const inventory=window.InventoryApp,renderer=window.protomapsL,layers=[];
      let reject,ref;
      const tile=new Promise((_,r)=>{reject=r;});
      try {
        window.InventoryApp={...inventory,loadReference:()=>tile};
        window.protomapsL={...renderer,leafletLayer:opts=>{
          const layer=L.layerGroup();layer.setZIndex=()=>layer;
          layers.push({layer,read:opts.url.getZxy});return layer;
        }};
        ref=ProjectReferenceMap.create(map,{});
        ref.setVisible(true);const stale=layers[0].read(0,0,0);
        ref.setVisible(false);ref.setVisible(true);
        reject(Error('Old regional request'));await stale;
        const current=map.hasLayer(layers[1].layer);
        await layers[1].read(0,0,0);
        return {current,replaced:!map.hasLayer(layers[1].layer)&&map.hasLayer(layers[2].layer)};
      } finally {
        ref?.destroy();window.InventoryApp=inventory;window.protomapsL=renderer;map.remove();
      }
    });
    assert.deepEqual(fallback,{current:true,replaced:true});
    assert.deepEqual(errors,[]);
    console.log(engine+' passed rectangle, polar lookup, station grouping, station selection and regional map recovery checks.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
