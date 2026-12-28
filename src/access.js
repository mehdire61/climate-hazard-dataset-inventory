/* Access capability and prepared artifacts are separate from catalog coverage evidence. */
(function(root) {
  'use strict';
  const copy=value=>JSON.parse(JSON.stringify(value));
  const moduleFor=(globalName,file)=>root[globalName]||(typeof require==='function'?require('./'+file):null);
  function data() {
    if(root.InventoryApp?.data)return root.InventoryApp.data;
    if(typeof require==='function')return {products:require('../data/catalog.json').products,access:require('../data/access.json'),screening:require('../data/screening.json'),sources:require('../data/sources.json'),snotelStations:require('../data/snotel-stations.json')};
    throw new Error('The access catalog is unavailable. Reload the inventory.');
  }
  const labels={station:'Station preview & data',files:'Provider files',request:'Prepared request',external:'External workflow'};
  function profileFor(id) {
    const profile=data().access?.profiles?.[id];
    if(!profile||!labels[profile.kind])throw new Error('This record has no reviewed access profile.');
    return profile;
  }
  function snotelDates(station,query,directory) {
    // A daily value can fall outside either set of NRCS dates. The element
    // metadata can reopen a check, but must never narrow the station period.
    const outside=p=>(p.end&&p.end<query.start)||(p.start&&p.start>query.end);
    if(!outside(station))return {dateState:station.start&&query.start&&query.end?'match':'unresolved'};
    const wteqPeriod=directory.wteqPeriods?.exceptions?.[station.id];
    return wteqPeriod&&!outside(wteqPeriod)?{dateState:'unresolved',wteqPeriod:{...wteqPeriod}}:{dateState:'outside_period'};
  }
  function matchingSnotel(query,firstOnly=false) {
    const geo=moduleFor('SiteGeometry','geometry.js'), boxes=geo.searchBoxes(query);
    const stations=new Map(),directory=data().snotelStations;
    for(const s of directory.stations) {
      if(!boxes.some(([w,south,e,n])=>s.lon>=w&&s.lon<=e&&s.lat>=south&&s.lat<=n)||!geo.includesStation(query,s))continue;
      const dates=snotelDates(s,query,directory);
      if(firstOnly&&dates.dateState==='outside_period')continue;
      if(firstOnly)return true;
      if(stations.has(s.id))continue;
      const {distanceKm,relation}=geo.classify(query,s);
      const where=query.mode==='area'&&relation==='inside'?'inside project':distanceKm.toFixed(1)+' km '+(query.mode==='area'?'outside project':'from point');
      const label=s.name+' ('+s.id+') · '+where+' · '+(Number.isFinite(s.elevationFt)?s.elevationFt+' ft':'elevation unlisted')+
        ' · station '+(s.start||'start unknown')+' to '+(s.end||'open')+
        (dates.wteqPeriod?' · daily WTEQ '+dates.wteqPeriod.start+' to '+(dates.wteqPeriod.end||'open')+' · dates conflict, coverage unresolved':'');
      stations.set(s.id,{id:s.id,name:s.name,relation,distanceKm,start:s.start,end:s.end,label,...dates});
    }
    if(firstOnly)return false;
    const stationDirectory=[...stations.values()].sort((a,b)=>a.distanceKm-b.distanceKm||a.label.localeCompare(b.label));
    const choices=stationDirectory.filter(s=>s.dateState!=='outside_period').map(s=>({value:s.id,label:s.label,distanceKm:s.distanceKm}));
    choices.unshift({value:'',label:choices.length?'Choose a station…':stationDirectory.length?'No overlap with listed operating dates':'No stations listed in the search area'});
    return {stationDirectory,options:[{key:'stationTriplet',label:'SNOTEL station',value:'',required:true,choices}]};
  }
  const hadexIndices={
    precipitation:['CDD','CWD','PRCPTOT','R10mm','R20mm','R95p','R95pTOT','R99p','R99pTOT','Rx1day','Rx5day','SDII'],
    temperature:['CSDI','WSDI','TN10p','TN90p','TX10p','TX90p','DTR','ETR','FD','GSL','ID','SU','TNn','TNx','TR','TXn','TXx']
  };
  function describe(id,query,hazard,measurementId) {
    const profile=profileFor(id),{files,...description}=profile;
    if(id==='hadex3'&&hadexIndices[hazard]){
      description.options=profile.options.map(option=>({...option,choices:option.choices.filter(choice=>{
        const index=choice.label.match(/^HadEX3_(?:(?:61-90|81-10)_)?([^_]+)_/);
        return !choice.value||hadexIndices[hazard].includes(index?.[1]);
      })}));
    }
    if(profile.strategy==='grid') {
      const grid=moduleFor('SiteGridAccess','grid-access.js').describe(id);
      description.options=grid.resolutions.length>1?[{key:'resolution',label:'Grid resolution',value:grid.defaultResolution,choices:grid.resolutions.map(r=>({value:r.value,label:r.label}))}]:[];
    }
    if(['cds','mrms'].includes(profile.strategy)&&id!=='c3s_lake_water_level')description.options=moduleFor('SiteProviderRequests','provider-requests.js').describeOptions(id,query,measurementId);
    if(profile.strategy==='awdb-daily'&&query)Object.assign(description,matchingSnotel(query));
    if(id==='hurdat2'&&query){
      const geo=moduleFor('SiteGeometry','geometry.js');
      const regions=data().screening.rules[id].domain.regions.filter(r=>geo.domainRelation(query,r.bounds)!=='outside'&&(!r.start||r.start<=query.end));
      const basins=new Set(regions.map(r=>r.name.startsWith('Atlantic')?'atlantic':'nepac'));
      description.options=profile.options.map(option=>option.key!=='basin'?option:{...option,
        value:basins.size===1?[...basins][0]:'',required:true,
        choices:[{value:'',label:'Choose an NHC archive…'},...option.choices]});
    }
    return {...copy(description),label:profile.label||labels[profile.kind],canDiscover:['cmr','stac'].includes(profile.strategy)};
  }
  const lakeCache=new WeakMap(), lakeShapes=new WeakMap();
  function projectLakes(query) {
    const geo=moduleFor('SiteGeometry','geometry.js'), turf=root.turf || require('../vendor/turf.min.js');
    const reference=root.InventoryApp?.data?.monitoredLakeOutlines || (typeof require==='function' && require('../data/monitored-lake-outlines.json'));
    const area=query.mode==='area', buffer=area?(query.bufferKm??0):(query.radiusKm??100);
    // Only a validated immutable geometry can identify an unchanged area.
    const geometry=area?geo.normalize(query.geometry):null;
    const key=[query.mode,query.lon,query.lat,buffer].join('/');
    const cached=lakeCache.get(query);
    if(cached?.key===key && cached.geometry===geometry)return cached.matches;
    const project=area?{...query,geometry}:query;
    const boxes=geo.searchBoxes(project), matches=[];
    for(const choice of profileFor('c3s_lake_water_level').options[0].choices){
      if(!choice.value)continue;
      const outline=reference?.lakes[choice.value], bounds=outline?.bounds||choice.bounds;
      if(!bounds){
        if(geo.includesStation(project,choice))matches.push({choice,basis:'provider lake center'});
        continue;
      }
      const center=boxes.some(([w,s,e,n])=>choice.lon>=w&&choice.lon<=e&&choice.lat>=s&&choice.lat<=n)&&geo.includesStation(project,choice);
      if(!boxes.some(([w,s,e,n])=>w<=bounds[2]&&e>=bounds[0]&&s<=bounds[3]&&n>=bounds[1])){
        if(center)matches.push({choice,basis:'provider lake center'});
        continue;
      }
      if(!lakeShapes.has(choice))lakeShapes.set(choice,outline?geo.monitoredLake(choice.value):geo.rectangle(...bounds));
      const lake=lakeShapes.get(choice), lakeQuery={mode:'area',geometry:lake,bufferKm:buffer||0};
      let hit=area?geo.intersects(turf.feature(geometry),turf.feature(lake)):geo.includesStation(lakeQuery,query);
      if(!hit && area && buffer>0) {
        const reaches=(geometry,target)=>turf.coordAll(geometry).some(([lon,lat])=>geo.includesStation(target,{lon,lat}));
        hit=reaches(lake,project)||reaches(geometry,lakeQuery);
      }
      if(hit)matches.push({choice,basis:outline?'mapped lake outline':'provider bounding box'});
      else if(center)matches.push({choice,basis:'provider lake center'});
    }
    lakeCache.set(query,{key,geometry,matches});
    return matches;
  }
  function validate(id,query) {
    const d=data(),screening=moduleFor('SiteScreening','screening.js'),errors=screening.validate(query);
    const product=d.products.find(p=>p.product_id===id);if(!product)errors.push('Unknown catalog record.');
    if(errors.length)return {errors};
    const result=screening.evaluate(product,d.screening.rules[id],query);
    if(result.status==='excluded')errors.push('This project is outside the documented scope. Change the location or period before preparing access.');
    return {errors,product,result};
  }
  function choicesFor(profile,options,query,hazard,measurementId) {
    const chosen={},errors=[];
    for(const option of describe(profile.productId,query,hazard,measurementId).options||[]) {
      const value=options[option.key]===undefined?option.value:String(options[option.key]);
      if(!option.choices.some(c=>String(c.value)===String(value))||(option.required&&!value))errors.push('Choose a value for “'+option.label+'”.');
      chosen[option.key]=value;
    }
    return {chosen,errors};
  }
  function safeURL(value) {
    const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)throw new Error('Only credential-free HTTPS provider routes are accepted.');return url.href;
  }
  function normalizeFile(file,profile) {
    return {...copy(file),id:file.id||file.url,url:safeURL(file.url),name:file.name||new URL(file.url).pathname.split('/').pop(),
      sizeBytes:file.sizeBytes??file.bytes??null,
      sizeLabel:file.sizeLabel||(Number.isFinite(file.sizeMB)?file.sizeMB.toLocaleString('en-US',{maximumFractionDigits:1})+' MB (provider metadata; approximate)':null),
      checkedAt:file.checkedAt||file.metadataCheckedAt||null,verificationLabel:file.verificationLabel||file.verificationStatus||file.verification||'Provider metadata link; data payload not inspected.',
      spatialDelivery:file.spatialDelivery||profile.spatialDelivery,version:file.associatedAcquisitionTime?file.assetVersion??null:file.version||profile.version||null};
  }
  function lon360Boxes(box) {
    const [w,s,e,n]=box;
    if(w===-180&&e===180)return [[0,s,360,n]];
    if(w<0&&e>=0)return [[w+360,s,360,n],[0,s,e,n]].filter(b=>b[0]<=b[2]);
    return [[w<0?w+360:w,s,e<0?e+360:e,n]];
  }
  function erddapRequests(profile,query) {
    const last=new Date(query.end+'T00:00:00Z');last.setUTCDate(last.getUTCDate()+1);
    const boxes=moduleFor('SiteGeometry','geometry.js').searchBoxes(query).flatMap(lon360Boxes);
    return boxes.map((b,i)=>{
      const expressions=[profile.variables.join(','),'latitude>='+b[1],'latitude<='+b[3],'longitude>='+b[0],'longitude<='+b[2],
        'time>='+query.start+'T00:00:00Z','time<'+last.toISOString().slice(0,10)+'T00:00:00Z'];
      return {url:profile.endpoint+'?'+expressions.map(encodeURIComponent).join('&'),method:'GET',name:profile.productId+'_part'+(i+1)+'.csv',
        providerBounds:b,longitudeConvention:'0 to 360 degrees east',verification:'Generated request; actual returned observations are unverified until executed.'};
    });
  }
  const jsonText=value=>JSON.stringify(value,null,2)+'\n';
  const pythonValue=value=>'json.loads('+JSON.stringify(JSON.stringify(value))+')';
  function transferSummary(files) {
    const associationCount=files.length;
    files=[...new Map(files.map(file=>[JSON.stringify([file.url,file.assetVersion??file.version??null,file.checksum||null]),file])).values()];
    let knownBytes=0,unknownCount=0,approximateCount=0;
    for(const file of files) {
      const raw=file.sizeBytes??file.bytes;
      let bytes=raw,approximate=file.bytesApproximate===true;
      if(raw==null&&Number.isFinite(file.sizeMB)&&file.sizeMB>=0){bytes=Math.round(file.sizeMB*1000000);approximate=true;}
      if(Number.isFinite(bytes)&&bytes>=0)knownBytes+=bytes;else unknownCount++;
      if(approximate)approximateCount++;
    }
    return {fileCount:files.length,associationCount,knownBytes,unknownCount,approximateCount,requiresConfirmation:knownBytes>=1000000000||files.length>100||unknownCount>0||approximateCount>0,byteThreshold:1000000000,fileThreshold:100};
  }
  function rawDownloadScript(id,requests) {
    return String.raw`#!/usr/bin/env python3
"""Prepared provider download. Run without flags to review; --download retrieves files."""
import argparse, base64, gzip, hashlib, json, math, re, sys, zipfile
${moduleFor('SiteProviderRequests','provider-requests.js').pythonPaths}
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import Request, urlopen
from datetime import date, datetime, timezone
if hasattr(sys.stdout, 'reconfigure'): sys.stdout.reconfigure(errors='backslashreplace')
if hasattr(sys.stderr, 'reconfigure'): sys.stderr.reconfigure(errors='backslashreplace')

REQUESTS = ${pythonValue(requests)}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--download", action="store_true")
parser.add_argument("--file", type=int, action="append", help="One-based file number; repeat to select. Default: all listed files.")
parser.add_argument("--confirm-transfer", action="store_true", help="Explicitly allow a selected transfer of at least 1 GB, more than 100 files, or unknown/approximate sizes. Review the summary first.")
args = parser.parse_args()
if args.file and any(i < 1 or i > len(REQUESTS) for i in args.file): parser.error("File number is outside the prepared list")
associations = [r for i, r in enumerate(REQUESTS, 1) if not args.file or i in args.file]

def identity(item):
    return (item["url"], item.get("assetVersion") or item.get("version"), item.get("checksum") or None)

def filename(item):
    name = re.sub(r"[^A-Za-z0-9._-]", "_", item["name"])
    if not name or name in (".", ".."): name = 'provider-file-' + hashlib.sha256(item['url'].encode('utf-8')).hexdigest()[:16]
    return name

# Numbered selections refer to associations; each physical object transfers once.
groups = {}
for item in associations:
    key = identity(item)
    if key not in groups: groups[key] = {**item, "associations":[]}
    groups[key]["associations"].append(item)
selected = list(groups.values())
destinations = {}
for item in REQUESTS:
    destinations.setdefault(filename(item).casefold(), set()).add(identity(item))
for item in selected:
    name = filename(item)
    item["transferIdentity"] = hashlib.sha256(json.dumps(identity(item), ensure_ascii=True).encode()).hexdigest()
    if len(destinations[name.casefold()]) > 1:
        stem, suffix = Path(name).stem, Path(name).suffix
        name = stem + "-" + item["transferIdentity"] + suffix
    item["destination"] = name

def valid_size(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0

def transfer_summary(files):
    known, unknown, approximate = 0, 0, 0
    for item in files:
        size = item.get("sizeBytes")
        if size is None: size = item.get("bytes")
        estimate = item.get("bytesApproximate") is True
        if size is None and valid_size(item.get("sizeMB")):
            size, estimate = int(item["sizeMB"] * 1000000 + 0.5), True
        if valid_size(size): known += size
        else: unknown += 1
        approximate += int(estimate)
    return {"fileCount":len(files), "associationCount":sum(len(item["associations"]) for item in files), "knownBytes":known, "unknownCount":unknown, "approximateCount":approximate,
            "requiresConfirmation":known >= 1000000000 or len(files) > 100 or unknown > 0 or approximate > 0,
            "byteThreshold":1000000000, "fileThreshold":100}

for i, r in enumerate(REQUESTS, 1): print(i, r["name"], r.get("sizeBytes", "size unknown"), r["url"])
summary = transfer_summary(selected)
print("Selected transfer summary:", json.dumps(summary))
print("Known size:", format(summary["knownBytes"] / 1000000, ".1f"), "MB; unknown sizes:", summary["unknownCount"], "; approximate sizes:", summary["approximateCount"])
if not args.download:
    print("Review file sizes and provider terms. Use --download, optionally --file N, to retrieve raw provider files.")
    raise SystemExit(0)
if summary["requiresConfirmation"] and not args.confirm_transfer:
    parser.error("No payload request sent. Narrow the selection with --file N, or explicitly accept the displayed transfer using --confirm-transfer after reviewing its size and terms.")
folder = OutputPath(${JSON.stringify(id+'_provider_files')})
folder.mkdir(exist_ok=True)
previous = []
for saved_receipt in folder.glob("receipt-*.json"):
    try: previous.extend(json.loads(saved_receipt.read_text(encoding="utf-8")).get("files", []))
    except (ValueError, OSError, AttributeError): pass
receipt = folder / ("receipt-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".json")
report = {"complete":False, "files":[], "failures":[], "transferSummary":summary, "explicitTransferConfirmation":args.confirm_transfer,
          "qualification":"Raw transfers and structural signatures only; no scientific suitability assessment. Reuse verifies local bytes against a prior receipt, not current provider freshness."}
def persist():
    receipt.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

def check_prefix(raw):
    prefix = raw.removeprefix(b"\xef\xbb\xbf").lstrip()
    if not prefix or prefix.startswith(b"<"):
        raise ValueError("Provider returned an empty file or HTML/XML page instead of data")
    return prefix

def check_payload(path, item, md5, expected_md5):
    # Check old receipt-matched files too. Earlier scripts checked only archive signatures.
    if md5 and md5.hexdigest() != expected_md5: raise ValueError("Provider checksum differs")
    name = item["name"].lower()
    with path.open("rb") as stream:
        head = check_prefix(stream.read(65536))
    if name.endswith(".zip"):
        with zipfile.ZipFile(path) as archive:
            if not any(f.file_size and not f.is_dir() for f in archive.infolist()):
                raise ValueError("ZIP has no nonempty file entries")
    elif name.endswith(".gz"):
        with gzip.open(path, "rb") as stream:
            check_prefix(stream.read(65536))
            while stream.read(1048576): pass  # Verify the gzip trailer and CRC.
    elif name.endswith((".csv", ".txt")):
        line = head.splitlines()[0]
        if head.startswith((b"{", b"[")) or b"," not in line: raise ValueError("Unexpected provider text response")
        if item["url"].startswith("https://uhslc.soest.hawaii.edu/erddap/"):
            expected = unquote(urlsplit(item["url"]).query.split("&")[0])
            if line.decode() != expected: raise ValueError("GESLA CSV columns differ from the requested variables")
    elif name.endswith(".json"):
        station = parse_qs(urlsplit(item["url"]).query)["stationTriplets"][0]
        data = json.loads(path.read_bytes())
        if not isinstance(data, list) or len(data) > 1: raise ValueError("Unexpected NRCS daily response")
        count = 0
        for site in data:
            if site.get("stationTriplet") != station: raise ValueError("NRCS returned a different station")
            for series in site["data"]:
                element = series["stationElement"]
                if element.get("elementCode") != "WTEQ" or element.get("durationName") != "DAILY" or not element.get("storedUnitCode"):
                    raise ValueError("Expected daily NRCS WTEQ with units")
                for row in series["values"]:
                    day = date.fromisoformat(row["date"]).isoformat()
                    if not item["start"] <= day <= item["end"]: raise ValueError("NRCS date outside the selected year or period")
                    count += 1
        print("NRCS rows returned:", count, "(check missing values, units and flags)")
        return {"returnedRows":count}
    return {}

persist()
network_bytes = 0
for r in selected:
    try:
        name = r["destination"]
        target = folder / name
        partial = folder / (name + ".part")
        checksum = r.get("checksum") or ""
        expected_md5 = checksum[4:] if checksum.startswith("md5:") else None
        if r.get("md5Base64"): expected_md5 = base64.b64decode(r["md5Base64"], validate=True).hex()
        md5 = hashlib.md5(usedforsecurity=False) if expected_md5 else None
        if target.exists():
            if target.is_symlink() or not target.is_file(): raise FileExistsError("Existing destination is not a regular file")
            with target.open("rb") as saved:
                check = hashlib.sha256()
                for chunk in iter(lambda: saved.read(1048576), b""):
                    check.update(chunk)
                    if md5: md5.update(chunk)
                saved_hash = check.hexdigest()
            prior = next((entry for entry in previous if entry.get("file") == name and entry.get("transferIdentity") == r["transferIdentity"] and entry.get("sha256") == saved_hash and entry.get("bytes") == target.stat().st_size), None)
            if not prior: raise FileExistsError("Existing file has no matching identity and verified receipt; it was preserved")
            details = check_payload(target, r, md5, expected_md5)
            report["files"].append({**prior, **details, "reused":True, "associations":r["associations"], "verifiedAt":datetime.now(timezone.utc).isoformat()})
            print("Reused verified file", target)
            continue
        if partial.exists(): raise FileExistsError(str(partial) + " already exists; partial bytes were preserved")
        sha = hashlib.sha256()
        size = 0
        with urlopen(Request(r["url"], headers={"User-Agent":"Climate-Hazard-Inventory/0.4"}), timeout=90) as response:
            if response.status != 200: raise RuntimeError("Expected a complete HTTP200 response, got " + str(response.status))
            length = response.headers.get("Content-Length")
            if not args.confirm_transfer and length and network_bytes + int(length) >= 1000000000: raise RuntimeError("Response exceeds the 1 GB transfer safeguard; review before using --confirm-transfer")
            first = response.read(65536)
            network_bytes += len(first)
            if not args.confirm_transfer and network_bytes >= 1000000000: raise RuntimeError("Transfer exceeded the 1 GB safeguard; partial files retained")
            if response.headers.get("Content-Type", "").lower().split(";")[0].strip() in ("text/html", "application/xhtml+xml"): raise RuntimeError("Provider returned an HTML/login page, not data")
            check_prefix(first)
            lower = name.lower()
            if lower.endswith(".gz") and not first.startswith(b"\x1f\x8b"): raise RuntimeError("Expected gzip signature")
            if lower.endswith(".zip") and not first.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")): raise RuntimeError("Expected ZIP signature")
            if lower.endswith((".nc", ".nc4")) and not first.startswith((b"CDF\x01", b"CDF\x02", b"CDF\x05", b"\x89HDF\r\n\x1a\n")): raise RuntimeError("Expected NetCDF signature")
            if lower.endswith((".tif", ".tiff")) and not first.startswith((b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")): raise RuntimeError("Expected TIFF signature")
            with partial.open("xb") as output:
                chunk = first
                while chunk:
                    output.write(chunk)
                    sha.update(chunk)
                    if md5: md5.update(chunk)
                    size += len(chunk)
                    chunk = response.read(1048576)
                    network_bytes += len(chunk)
                    if not args.confirm_transfer and network_bytes >= 1000000000: raise RuntimeError("Transfer exceeded the 1 GB safeguard; partial file retained")
            expected = response.headers.get("Content-Length")
            if expected and size != int(expected): raise RuntimeError("Incomplete response; .part retained")
        details = check_payload(partial, r, md5, expected_md5)
        partial.rename(target)
        report["files"].append({"file":name,"url":r["url"],"bytes":size,"sha256":sha.hexdigest(),"retrievedAt":datetime.now(timezone.utc).isoformat(),"transferIdentity":r["transferIdentity"],"associations":r["associations"],"reused":False,**details})
        print("Saved", target, size, "bytes")
    except KeyboardInterrupt:
        report["cancelled"] = True
        report["failures"].append({"request":r,"error":"Cancelled by the user; partial files retained", "type":"KeyboardInterrupt"})
        break
    except Exception as error:
        report["failures"].append({"request":r,"error":str(error),"type":type(error).__name__})
        print("Failed", r["name"], type(error).__name__, str(error))
    finally:
        persist()
report["complete"] = not report["failures"] and len(report["files"]) == len(selected)
persist()
print("Saved", len(report["files"]), "of", len(selected), "files; failed", len(report["failures"]), "; receipt:", receipt)
print("Files retain original support without clipping, time slicing, quality filtering or unit conversion. Inspect scientific metadata before use.")
raise SystemExit(130 if report.get("cancelled") else 0 if report["complete"] else 2)
`;
  }
  function instructions(profile,query,selection,notes) {
    return ['PROJECT ACCESS HANDOFF — '+profile.productId,'',
      'Requested period (inclusive): '+query.start+' through '+query.end,
      'Project: '+(query.mode==='area'?(query.areaName||'Uploaded footprint'):'Point '+query.lat+', '+query.lon),
      'Original geometry and source are retained in the manifest and project.geojson.',
      'Chosen options: '+JSON.stringify(selection),
      'Route: '+profile.summary,'Authentication / terms: '+profile.auth,
      'Spatial delivery: '+profile.spatialDelivery,'Temporal delivery: '+profile.temporalDelivery,
      'Verification: '+profile.verification.label,
      '',...(profile.steps||[]).map((s,i)=>(i+1)+'. '+s),
      ...(profile.kind!=='request'&&profile.requiredSelections?.length?['','Still to select or confirm with the provider:',...profile.requiredSelections.map(s=>'- '+s)]:[]),
      '',...notes.map(n=>'- '+n),'','Provider: '+profile.providerUrl,'Documentation: '+profile.docsUrl,
      ...(profile.relatedLinks||[]).map(l=>l.label+': '+l.url),
      '','This handoff is not a retrieved dataset or evidence of scientific suitability. No request has been sent by preparing these files.'].join('\n')+'\n';
  }
  function prepare(id,query,options={},hazard,measurementId) {
    const profile=profileFor(id),checked=validate(id,query);
    const selection=checked.errors.length?{errors:[]}:choicesFor(profile,options,query,hazard,measurementId),errors=[...checked.errors,...selection.errors];
    const base={manifestName:id+'_request_manifest.json',manifest:null,files:[],artifacts:[],notes:[],errors};
    if(errors.length)return base;
    const chosen=selection.chosen,product=checked.product;
    let files=[],requests=[],artifacts=[],notes=[...(profile.notes||[])],routeEvidence=profile.verification;
    if(checked.result.status!=='possible')notes.unshift('Catalog screening still requires further verification: '+checked.result.label+'. Preparing access does not resolve that status.');
    if(checked.result.partial)notes.unshift('Only partial nominal overlap was established. The manifest retains the original project dates and geometry. Check the listed intervals and files.');
    if(profile.strategy==='grid') {
      const plan=moduleFor('SiteGridAccess','grid-access.js').plan(id,query,chosen);
      files=plan.files;notes.push(...plan.notes);routeEvidence=plan.verification;
      base.uncoveredIntervals=plan.uncoveredIntervals;
    } else if(profile.strategy==='snapshot') {
      const indexed=profile.files||[],tileIndex=indexed.some(f=>f.bounds);
      const geometry=tileIndex && moduleFor('SiteGeometry','geometry.js');
      files=indexed.filter(f=>Object.entries(f.selection||{}).every(([k,v])=>String(chosen[k])===String(v)))
        .filter(f=>(!f.start||f.start<=query.end)&&(!f.end||f.end>=query.start))
        .filter(f=>!f.bounds||['within','partial'].includes(geometry.domainRelation(query,f.bounds)));
      notes.push('These are observed provider file links from a dated metadata snapshot. Files can change after review; no live availability check is performed by preparing this plan.');
      if(!files.length)notes.push(tileIndex?'No tile in the reviewed directory intersects the project footprint.':'No file in this reviewed index overlaps the selected dates/options. This does not prove that the provider has no data; inspect its current archive.');
    } else if(profile.strategy==='awdb-daily') {
      const directory=data().snotelStations,station=directory.stations.find(s=>s.id===chosen.stationTriplet);
      const dates=snotelDates(station,query,directory);
      base.station={...station,directoryCheckedAt:directory.directoryCheckedAt,directorySource:directory.sourceUrl};
      if(dates.wteqPeriod){
        const {sourceUrl,checkedAt,sourceSha256}=directory.wteqPeriods;
        base.station={...base.station,...dates,wteqSource:{sourceUrl,checkedAt,sourceSha256}};
        notes.push('The requested dates fall outside the listed station operating dates ('+station.start+' to '+(station.end||'open')+
          ') but overlap the listed daily WTEQ period ('+dates.wteqPeriod.start+' to '+(dates.wteqPeriod.end||'open')+
          '). Coverage remains unresolved. Check the returned dates, values and flags.');
        if(station.end&&query.start>station.end&&!dates.wteqPeriod.end)notes.push('An open WTEQ end does not confirm observations after closure.');
        notes.push('NRCS daily WTEQ metadata checked '+checkedAt+' · '+sourceUrl);
      }else if(station.start&&query.start<station.start||station.end&&query.end>station.end)notes.push('Part of the requested period is outside this station’s listed operating dates. The full project period is retained in the requests.');
      const firstYear=Number(query.start.slice(0,4)),lastYear=Number(query.end.slice(0,4));
      for(let year=firstYear;year<=lastYear;year++) {
        const start=year===firstYear?query.start:year+'-01-01';
        const end=year===lastYear?query.end:year+'-12-31';
        const params=new URLSearchParams({stationTriplets:station.id,elements:'WTEQ',duration:'DAILY',beginDate:start,endDate:end,returnFlags:'true'});
        requests.push({method:'GET',url:'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?'+params,start,end,
          name:station.id.replaceAll(':','-')+'_WTEQ_'+start+'_'+end+'.json',operation:'Original NRCS daily snow water equivalent with returned units and quality flags.'});
      }
      if(requests.length>1)artifacts.push({name:id+'_daily_requests.py',mime:'text/x-python',text:rawDownloadScript(id,requests),role:'request'});
    } else if(profile.strategy==='erddap') {
      requests=erddapRequests(profile,query);
      if(query.mode==='area'&&query.bufferKm>0)notes.push('The station search envelopes include the '+query.bufferKm+' km outside buffer. Check exact distances and polygon holes before accepting stations.');
      artifacts.push({name:id+'_download_request.py',mime:'text/x-python',text:rawDownloadScript(id,requests),role:'request'});
    } else if(['cds','mrms'].includes(profile.strategy)) {
      const prepared=moduleFor('SiteProviderRequests','provider-requests.js').prepare(profile,query,chosen);
      requests=prepared.requests||[];artifacts.push(...prepared.artifacts||[]);notes.push(...prepared.notes||[]);errors.push(...prepared.errors||[]);
      base.requestTransferSummary=prepared.transferSummary||null;
    } else if(['daily-template','ims-daily-template','coolr-arcgis'].includes(profile.strategy)) {
      const prepared=moduleFor('SiteScienceRequests','science-requests.js').prepare(profile,query,chosen);
      requests=prepared.requests||[];artifacts.push(...prepared.artifacts||[]);notes.push(...prepared.notes||[]);errors.push(...prepared.errors||[]);
      base.uncoveredIntervals=prepared.uncoveredIntervals||[];
    } else if(profile.strategy==='cmr') {
      const earth=moduleFor('SiteEarthAccess','earth-access.js'),cmrProfile={...profile,kind:'cmr'};
      const scopes=earth.scopes(cmrProfile,query);
      if(!scopes.length){errors.push(earth.noOverlap);return base;}
      if(scopes[0]?.calendarMonths)notes.push(scopes[0].calendarMonths.note);
      if(scopes[0].rainNote)notes.push(scopes[0].rainNote);
      requests=scopes.map(scope=>({method:'GET',url:earth.requestURL(scope,query),collectionId:scope.collection.id,operation:'First metadata page; follow CMR-Search-After for remaining granules.'}));
      notes.push('Use Find matching files to traverse public metadata. Actual data files may require Earthdata authentication; these metadata URLs are not scientific data downloads.');
    } else if(profile.strategy==='stac') {
      requests=moduleFor('SiteStacAccess','stac-access.js').requestURLs(query).map(url=>({method:'GET',url,operation:'First STAC metadata page; continuation is required when a next link exists.'}));
    }
    if(errors.length)return {...base,notes};
    files=files.map(f=>normalizeFile(f,profile));
    if(files.length)artifacts.push({name:id+'_download_files.py',mime:'text/x-python',text:rawDownloadScript(id,files),role:'request'});
    if(requests.length)artifacts.push({name:id+'_provider_requests.json',mime:'application/json',text:jsonText({productId:id,query,selection:chosen,requests,verification:routeEvidence}),role:'request'});
    const geometry=query.mode!=='area'?{type:'Point',coordinates:[query.lon,query.lat]}:
      ['Polygon','MultiPolygon'].includes(query.geometry.type)?query.geometry:moduleFor('SiteGeometry','geometry.js').normalize(query.geometry);
    artifacts.push({name:id+'_project.geojson',mime:'application/geo+json',text:jsonText({type:'Feature',properties:{name:query.areaName||'Project point',source:query.areaSource||null,requestedStart:query.start,requestedEnd:query.end},geometry}),role:'geometry'});
    artifacts.push({name:id+'_access_instructions.txt',mime:'text/plain',text:instructions(profile,query,chosen,notes),role:'instructions'});
    const d=data(),sources=Array.isArray(d.sources)?Object.fromEntries(d.sources.map(s=>[s.evidence_id,s])):d.sources;
    const payloadRequestSummary=['daily-template','ims-daily-template','erddap','awdb-daily'].includes(profile.strategy)
      ? {...transferSummary(requests),unit:'prepared file requests'} : null;
    const manifest={schemaVersion:1,preparedAt:new Date().toISOString(),productId:id,productName:product.product_name,query:copy(query),selection:chosen,
      accessCapability:profile.kind,accessProfile:copy(profile),screening:checked.result,sourceRecord:copy(product),
      referencedSources:Object.fromEntries(product.evidence_ids.filter(k=>sources[k]).map(k=>[k,sources[k]])),
      requests,files,...(base.station?{station:base.station}:{}),transferSummary:base.requestTransferSummary||payloadRequestSummary||transferSummary(files),verification:routeEvidence,notes,requiredSelections:profile.requiredSelections||[],uncoveredIntervals:base.uncoveredIntervals||[],
      qualification:'Prepared access, not retrieval evidence. Files retain their documented spatial/temporal support. No clipping, averaging, interpolation, quality filtering or suitability assessment.'};
    return {...base,manifest,files,artifacts,notes,errors};
  }
  async function discover(id,query,options={}) {
    const profile=profileFor(id),checked=validate(id,query);if(checked.errors.length)throw new Error(checked.errors.join(' '));
    let result;
    if(profile.strategy==='cmr') {
      result=await moduleFor('SiteEarthAccess','earth-access.js').discover({...profile,kind:'cmr'},query,options);
      result={...result,cursor:result.continuation};
    } else if(profile.strategy==='stac')result=await moduleFor('SiteStacAccess','stac-access.js').discover(profile,query,options);
    else throw new Error('This access route does not offer live file discovery.');
    return {...result,files:(result.files||[]).map(f=>normalizeFile({...f,checkedAt:f.checkedAt||new Date().toISOString()},profile))};
  }
  function fileScript(id, files) {
    const profile = profileFor(id);
    if (profile.kind === 'external') return {artifact:null,reason:'This dataset requires the provider access workflow. Historical file links do not enable an anonymous batch download.'};
    if (!Array.isArray(files) || !files.length) return {artifact:null,reason:'Load provider files before preparing a batch download.'};
    if (files.some(file => file.authRequired === true || ['cmr','stac'].includes(profile.strategy) && file.authRequired !== false))
      return {artifact:null,reason:'These links require authentication or their public access is unconfirmed. Use the individual provider links; no credential-handling batch script is prepared.'};
    const requests = files.map(file => normalizeFile(file, profile));
    return {artifact:{name:id+'_download_files.py',mime:'text/x-python',text:rawDownloadScript(id,requests),role:'request'},reason:null};
  }
  function fileCoverage(id,files,query,search={}) {
    const step=data().screening.rules[id]?.time_step;
    const monthly=['monthly','monthly_annual','monthly_seasonal_annual'].includes(step);
    const rain=id==='nldas2_hourly_forcing_precip',smap=id==='smap_l4_surface_rootzone_moisture';
    const trmm=id==='trmm_3b42_v7',merra=id==='merra2_wind10';
    const unit=rain?'hourly Rainf endings':trmm||smap?'three-hour windows':monthly?'months':step==='half_hourly'?'half-hour intervals':'days';
    const supported=rain||smap||trmm||merra||monthly||['half_hourly','daily','daily_accumulations','daily_index','daily_monthly'].includes(step);
    const nominalDaily=id==='lhasa_model';
    const basis=nominalDaily?'nominal_file_dates':rain?'hour_ending_utc':trmm||smap?'window_start_utc':merra?'daily_file_dates':null;
    const qualification=rain?'Rainf covers the previous hour. Count UTC endings from 01:00 through the next midnight. Check each amount before summing.'
      :smap?'Times are UTC window starts. A file ending at the first midnight covers the prior day. Check quality flags and model inputs.'
      :trmm?'Times are UTC window starts. A full UTC day intersects nine windows, including parts of two edge windows. Do not sum nine full windows or assume uniform rainfall.'
      :merra?'Counts daily MERRA-2 files. Check for 24 distinct hourly snapshots in each file before using the wind components.'
      :nominalDaily?'Counts use the nominal date in each LHASA 2.0.0 filename. CMR time bounds extend into the following day. Check the NetCDF time coordinate and valid cells before using a daily value.':'Listed time envelopes only: at least one file overlaps each counted interval. Tiles, layers, valid pixels, internal gaps and observations across the project have not been checked.';
    if(!supported)return {assessed:false,reason:'File-list temporal coverage is not assessed for this product cadence.',qualification};
    const width=rain?3600000:smap||trmm?10800000:step==='half_hourly'?1800000:86400000;
    // TRMM windows straddle 00, 03, … UTC. SMAP windows begin at those hours.
    const phase=trmm?width/2:0;
    const granuleTime=moduleFor('SiteEarthAccess','earth-access.js').granuleTime;
    const stamp=(value,end=false)=>{
      if(typeof value!=='string'||value.length!==10)return granuleTime(value);
      return granuleTime(value+'T00:00:00Z')+(end?86400000-1:0);
    };
    const slot=ms=>monthly?new Date(ms).getUTCFullYear()*12+new Date(ms).getUTCMonth():Math.floor((ms-phase)/width);
    const label=n=>monthly?String(Math.floor(n/12)).padStart(4,'0')+'-'+String(n%12+1).padStart(2,'0'):new Date(n*width+phase).toISOString().slice(0,width<86400000?16:10)+(width<86400000?'Z':'');
    const start=slot(stamp(query.start))+(rain?1:0),end=slot(stamp(query.end,true))+(rain?1:0),ranges=[];
    if(!Number.isFinite(start)||!Number.isFinite(end)||start>end)return {assessed:false,reason:'Valid project dates are required.',qualification};
    let undated=0;
    for(const file of files){
      if(file.role==='checksum')continue;
      let fileStart=file.start,fileEnd=file.end;
      if(nominalDaily){
        const parts=/^Global_Landslide_Nowcast_v2\.0\.0_(\d{4})(\d{2})(\d{2})\.nc4$/.exec(file.name);
        const nominal=parts&&parts.slice(1).join('-');
        if(!nominal||typeof file.start!=='string'||nominal!==file.start.slice(0,10)){undated++;continue;}
        fileStart=fileEnd=nominal;
      }
      const a=stamp(fileStart),b=stamp(fileEnd,true);
      if(!Number.isFinite(a)||!Number.isFinite(b)||a>b){undated++;continue;}
      // Suppress counts when the provider departs from the reviewed timestamp conventions.
      if((rain||smap||trmm||merra) && ((a-phase)%width!==0 || b-a!==(rain?0:smap?width:trmm?width-1:23*3600000))){
        undated++;continue;
      }
      const first=Math.max(start,slot(a)),last=Math.min(end,slot(smap?a:b));if(first<=last)ranges.push([first,last]);
    }
    if(undated)return {assessed:false,undatedFiles:undated,reason:undated+(undated===1?' file has':' files have')+' missing or unusable time bounds. Check the file times before counting intervals.',qualification};
    ranges.sort((a,b)=>a[0]-b[0]);const merged=[];
    for(const range of ranges){const last=merged.at(-1);if(last&&range[0]<=last[1]+1)last[1]=Math.max(last[1],range[1]);else merged.push([...range]);}
    const missing=[];let cursor=start,covered=0;
    for(const [a,b] of merged){if(a>cursor)missing.push({start:label(cursor),end:label(a-1),count:a-cursor});covered+=b-a+1;cursor=b+1;}
    if(cursor<=end)missing.push({start:label(cursor),end:label(end),count:end-cursor+1});
    return {assessed:true,unit,...(basis?{basis}:{}),requestedIntervals:end-start+1,listedIntervals:covered,unlistedIntervals:end-start+1-covered,
      firstListed:merged.length?label(merged[0][0]):null,lastListed:merged.length?label(merged.at(-1)[1]):null,
      missingIntervals:missing,searchComplete:search.complete===true,origin:search.origin||'unknown',qualification};
  }
  const api={describe,prepare,discover,transferSummary,fileScript,fileCoverage,projectLakes,hasSnotelStation:query=>matchingSnotel(query,true)};root.SiteAccess=api;
  if(typeof module==='object'&&module.exports)module.exports={...api,_test:{erddapRequests,lon360Boxes,rawDownloadScript}};
})(typeof globalThis!=='undefined'?globalThis:this);
