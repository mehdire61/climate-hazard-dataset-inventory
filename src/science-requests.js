/* Pure prepared requests. Creating an artifact never contacts a provider. */
(function(root){
  'use strict';
  const moduleFor=(name,file)=>root[name]||(typeof require==='function'?require('./'+file):null);
  const DAY=86400000,copy=x=>JSON.parse(JSON.stringify(x));
  const pythonConfig=value=>'json.loads('+JSON.stringify(JSON.stringify(value))+')';
  function nextDay(value){return new Date(Date.parse(value+'T00:00:00Z')+DAY).toISOString().slice(0,10);}
  function dailyRequests(config){
    const requests=[];
    for(let d=Date.parse(config.start+'T00:00:00Z'),end=Date.parse(config.end+'T00:00:00Z');d<=end;d+=DAY){
      const date=new Date(d),iso=date.toISOString().slice(0,10),year=iso.slice(0,4),doy=String(Math.floor((d-Date.parse(year+'-01-01T00:00:00Z'))/DAY)+1).padStart(3,'0');
      if(config.productId==='nohrsc_snodas_daily_swe'){
        if(config.missingSWEDates[iso])continue;
        const name='SNODAS_'+iso.replaceAll('-','')+'.tar';
        const month=iso.slice(5,7)+'_'+config.monthNames[date.getUTCMonth()];
        requests.push({method:'GET',url:config.archiveRoot+year+'/'+month+'/'+name,name,date:iso,operation:'Original masked CONUS daily archive containing the SWE raster and header; availability requires retrieval.'});
        continue;
      }
      if(config.missingAsciiDates?.includes(iso))continue;
      const version=config.imsVersions?.find(v=>v.start<=iso&&(!v.end||iso<=v.end))?.version||config.minorVersion;
      const name=config.productId==='esa_cci_sm_combined_v09_2'?'ESACCI-SOILMOISTURE-L3S-SSMV-COMBINED-'+iso.replaceAll('-','')+'000000-fv09.2.nc':'ims'+year+doy+'_00UTC_'+config.grid+'_v'+version+'.asc.gz';
      const base=config.productId==='esa_cci_sm_combined_v09_2'?'https://dap.ceda.ac.uk/neodc/esacci/soil_moisture/data/daily_files/COMBINED/v09.2/':'https://noaadata.apps.nsidc.org/NOAA/G02156/'+config.grid+'/';
      requests.push({method:'GET',url:base+year+'/'+name,name,date:iso,operation:'Prepared whole-domain daily file; existence unverified until retrieval.'});
    }
    return requests;
  }
  function dailyPython(config){return `#!/usr/bin/env python3
"""Prepared whole-domain files. Dry-run by default; unknown-size retrieval requires --download --confirm-transfer."""
import argparse, gzip, hashlib, json, tarfile
from datetime import date, timedelta, datetime, timezone
${moduleFor('SiteProviderRequests','provider-requests.js').pythonPaths}
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

CONFIG = ${pythonConfig(config)}

def build_requests():
    day, end = date.fromisoformat(CONFIG["start"]), date.fromisoformat(CONFIG["end"])
    requests = []
    while day <= end:
        if CONFIG["productId"] == "nohrsc_snodas_daily_swe":
            if day.isoformat() not in CONFIG["missingSWEDates"]:
                name = "SNODAS_" + day.strftime("%Y%m%d") + ".tar"
                folder = day.strftime("%Y/%m_") + CONFIG["monthNames"][day.month - 1]
                requests.append({"url":CONFIG["archiveRoot"] + folder + "/" + name, "name":name, "date":day.isoformat()})
            day += timedelta(days=1)
            continue
        if CONFIG["productId"] == "esa_cci_sm_combined_v09_2":
            name = "ESACCI-SOILMOISTURE-L3S-SSMV-COMBINED-" + day.strftime("%Y%m%d") + "000000-fv09.2.nc"
            base = "https://dap.ceda.ac.uk/neodc/esacci/soil_moisture/data/daily_files/COMBINED/v09.2/"
        else:
            if day.isoformat() in CONFIG.get("missingAsciiDates", []):
                day += timedelta(days=1)
                continue
            version = CONFIG["minorVersion"]
            if version == "by-date":
                version = next(v["version"] for v in CONFIG["imsVersions"]
                               if v["start"] <= day.isoformat() and (not v["end"] or day.isoformat() <= v["end"]))
            name = "ims" + day.strftime("%Y%j") + "_00UTC_" + CONFIG["grid"] + "_v" + version + ".asc.gz"
            base = "https://noaadata.apps.nsidc.org/NOAA/G02156/" + CONFIG["grid"] + "/"
        requests.append({"url":base + str(day.year) + "/" + name, "name":name, "date":day.isoformat()})
        day += timedelta(days=1)
    return requests

def check_snodas(archive, day):
    # NSIDC G02158, masked SWE. Accept both generations of the text header.
    members = [m for m in archive if m.isfile() and Path(m.name).name.startswith("us_ssmv11034")]
    headers = [m for m in members if m.name.endswith((".txt.gz", ".hdr.gz"))]
    rasters = [m for m in members if m.name.endswith(".dat.gz")]
    if len(headers) != 1 or len(rasters) != 1:
        raise ValueError("Expected one masked SNODAS SWE header and raster")
    header, raster = headers[0], rasters[0]
    if header.name.rsplit(".", 2)[0] + ".dat.gz" != raster.name or "TS" + day.replace("-", "") not in Path(raster.name).name:
        raise ValueError("SNODAS SWE filenames do not match each other and the requested day")
    with archive.extractfile(header) as source, gzip.open(source, "rb") as stream:
        raw = stream.read(65537)
    if len(raw) > 65536:
        raise ValueError("Unexpectedly large SNODAS SWE header")
    fields = {k.strip(): v.strip() for k, v in (line.split(":", 1) for line in raw.decode("ascii").splitlines() if ":" in line)}
    start = date(*(int(fields["Start " + part]) for part in ("year", "month", "day")))
    if start.isoformat() != day or Path(fields["Data file pathname"]).name != Path(raster.name).stem:
        raise ValueError("SNODAS SWE header refers to a different date or raster")
    shape = tuple(int(fields[key]) for key in ("Number of columns", "Number of rows", "Data bytes per pixel"))
    if shape != (6935, 3351, 2):
        raise ValueError("Unexpected masked SNODAS SWE grid dimensions or sample size")
    remaining = shape[0] * shape[1] * shape[2]
    with archive.extractfile(raster) as source, gzip.open(source, "rb") as stream:
        while remaining >= 0 and (chunk := stream.read(1048576)):
            remaining -= len(chunk)
    if remaining:
        raise ValueError("SNODAS SWE raster length does not match its header")

def download(requests, folder, opener=urlopen, selection=None):
    folder.mkdir(parents=True, exist_ok=True)
    receipt_path = folder / ("receipt-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".json")
    receipts = []
    for item in requests:
        target, partial = folder / item["name"], folder / (item["name"] + ".part")
        record = {**item, "status":"failed", "retrievedAt":datetime.now(timezone.utc).isoformat()}
        try:
            if target.exists() or partial.exists(): raise FileExistsError("Target or partial already exists; nothing overwritten")
            digest, size = hashlib.sha256(), 0
            with opener(Request(item["url"], headers={"User-Agent":"Climate-Hazard-Inventory/0.4"}), timeout=90) as response:
                if response.status != 200: raise ValueError("Expected complete HTTP 200 response")
                first = response.read(65536)
                if not first or "text/html" in response.headers.get("Content-Type", "").lower() or first.lstrip().lower().startswith((b"<!doctype html", b"<html")): raise ValueError("Empty or HTML response is not scientific data")
                if item["name"].endswith(".gz"):
                    if not first.startswith(b"\\x1f\\x8b"): raise ValueError("Expected gzip signature")
                elif item["name"].endswith(".tar"):
                    tarfile.TarInfo.frombuf(first[:512], "utf-8", "surrogateescape")
                elif not first.startswith((b"\\x89HDF\\r\\n\\x1a\\n", b"CDF\\x01", b"CDF\\x02", b"CDF\\x05")): raise ValueError("Expected NetCDF/HDF5 signature")
                with partial.open("xb") as stream:
                    chunk = first
                    while chunk:
                        stream.write(chunk); digest.update(chunk); size += len(chunk)
                        chunk = response.read(1048576)
                length = response.headers.get("Content-Length")
                if length is not None and size != int(length): raise ValueError("Incomplete content length; partial retained")
            if item["name"].endswith(".gz"):
                with gzip.open(partial, "rb") as stream:
                    while stream.read(1048576): pass
            elif item["name"].endswith(".tar"):
                with tarfile.open(partial, "r:") as archive:
                    check_snodas(archive, item["date"])
            partial.rename(target)
            record.update(status="downloaded", bytes=size, sha256=digest.hexdigest(), payloadMeaning="Original whole-domain file; no scientific QA, clipping or unit conversion")
        except HTTPError as error:
            record["error"] = "Provider returned HTTP " + str(error.code) + "; response detail and redirected URL omitted"
        except URLError:
            record["error"] = "Provider connection failed; network error detail omitted"
        except Exception as error:
            record["error"] = str(error)
        receipts.append(record)
        receipt_path.write_text(json.dumps({"configuration":CONFIG,"selection":selection,"receipts":receipts}, indent=2) + "\\n", encoding="utf-8")
    return receipts

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--file", type=int, action="append", help="One-based day/file number; repeat to select. Default: all prepared files.")
    parser.add_argument("--confirm-transfer", action="store_true", help="Explicitly accept the selected files' unknown transfer size after reviewing the plan.")
    parser.add_argument("--output", default=CONFIG["productId"] + "_provider_files")
    args = parser.parse_args(argv)
    requests = build_requests()
    for day, reason in CONFIG.get("missingSWEDates", {}).items():
        print("Excluded SWE day", day, reason)
    for day in CONFIG.get("missingAsciiDates", []):
        print("No listed IMS ASCII file", CONFIG["grid"], day)
    if args.file and any(i < 1 or i > len(requests) for i in args.file): parser.error("File number is outside the prepared list")
    selected_numbers = sorted(set(args.file)) if args.file else None
    selected = [item for i,item in enumerate(requests,1) if selected_numbers is None or i in selected_numbers]
    for i,item in enumerate(requests,1):
        if selected_numbers is None or i in selected_numbers: print(i, item["date"], "size unknown", item["url"])
    summary = {"fileCount":len(selected),"totalPreparedCount":len(requests),"knownBytes":0,"unknownCount":len(selected),"requiresConfirmation":bool(selected)}
    print("Selected transfer summary:", json.dumps(summary))
    print(str(len(selected)) + " selected whole-domain files; total transfer size unknown. URL existence unverified until retrieval. No clipping, QA filtering or aggregation.")
    if not args.download:
        print("Dry run only. Repeat --file N to choose days. After reviewing the selected count, unknown size and terms, use --download --confirm-transfer.")
        return 0
    if selected and not args.confirm_transfer:
        parser.error("No payload request sent. Select days with --file N or keep the full plan, then explicitly accept its unknown transfer size with --confirm-transfer.")
    selection = {"fileNumbers":selected_numbers,"mode":"selected" if selected_numbers is not None else "all","transferSummary":summary,"explicitTransferConfirmation":args.confirm_transfer}
    receipts = download(selected, OutputPath(args.output), selection=selection)
    print("Downloaded", sum(r["status"] == "downloaded" for r in receipts), "of", len(receipts), "files. Inspect receipt for failures.")
    return 1 if any(r["status"] != "downloaded" for r in receipts) else 0

if __name__ == "__main__": raise SystemExit(main())
`;}
  function coolrPython(config){return `#!/usr/bin/env python3
"""COOLR candidate-query request. Dry-run default; --download retrieves public GeoJSON."""
import argparse, json
from datetime import datetime, timedelta, timezone
${moduleFor('SiteProviderRequests','provider-requests.js').pythonPaths}
from urllib.parse import urlencode
from urllib.request import Request, urlopen

CONFIG = ${pythonConfig(config)}

def get_json(url, opener=urlopen):
    with opener(Request(url, headers={"User-Agent":"Climate-Hazard-Inventory/0.4"}), timeout=90) as response:
        if response.status != 200: raise ValueError("Expected complete HTTP 200 response")
        value = json.loads(response.read().decode("utf-8"))
    if not isinstance(value, dict) or value.get("error"): raise ValueError("Provider error or malformed response")
    if value.get("exceededTransferLimit") or (value.get("properties") or {}).get("exceededTransferLimit"):
        raise ValueError("Provider transfer limit reached; incomplete response")
    return value

def retrieve(folder, opener=urlopen):
    folder.mkdir(parents=True, exist_ok=True)
    tag = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    partial = folder / ("coolr-" + tag + ".partial.geojson")
    receipt_path = folder / ("coolr-" + tag + "-receipt.json")
    ids, features, requests = set(), [], []
    receipt = {"configuration":CONFIG,"retrievedAt":datetime.now(timezone.utc).isoformat(),"complete":False,"requests":requests}
    try:
        for request in CONFIG["requests"]:
            payload = get_json(request["url"], opener)
            values = payload.get("objectIds")
            if "objectIds" in payload and values is None and "error" not in payload and not payload.get("exceededTransferLimit"):
                values = []
            if payload.get("error") or payload.get("exceededTransferLimit") or payload.get("objectIdFieldName", "").lower() != "objectid" or not isinstance(values,list) or any(type(x) is not int or x < 0 for x in values) or len(values) != len(set(values)): raise ValueError("Invalid or duplicate object-ID enumeration")
            requests.append({"url":request["url"],"objectIdCount":len(values)})
            ids.update(values)
        ordered = sorted(ids)
        receipt["expectedFeatureCount"] = len(ordered)
        seen = set()
        for offset in range(0, len(ordered), 200):
            batch = ordered[offset:offset+200]
            params = {"f":"geojson", "objectIds":",".join(map(str,batch)), "where":"1=1", "outFields":"*", "returnGeometry":"true", "outSR":"4326"}
            url = CONFIG["endpoint"] + "/query?" + urlencode(params)
            payload = get_json(url, opener)
            rows = payload.get("features")
            if payload.get("type") != "FeatureCollection" or not isinstance(rows,list): raise ValueError("Expected GeoJSON FeatureCollection")
            row_ids = []
            for feature in rows:
                if not isinstance(feature,dict) or feature.get("type") != "Feature": raise ValueError("Malformed feature")
                properties = feature.get("properties") or {}
                oid = properties.get("objectid")
                if type(oid) is not int or feature.get("id", oid) != oid: raise ValueError("Missing or conflicting objectid")
                # ArcGIS dates are UTC epoch milliseconds. IDs can change between the two queries.
                when = properties["event_date"]
                if when is not None:
                    if type(when) is not int: raise ValueError("Invalid event_date")
                    day = (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=when)).date().isoformat()
                    if not CONFIG["start"] <= day <= CONFIG["end"]: raise ValueError("COOLR event date outside the requested period")
                row_ids.append(oid)
            if len(row_ids) != len(set(row_ids)) or set(row_ids) != set(batch) or seen.intersection(row_ids): raise ValueError("Missing, extra or repeated feature IDs; earlier pages retained")
            features.extend(rows); seen.update(row_ids)
            requests.append({"url":url,"featureCount":len(rows)})
            partial.write_text(json.dumps({"type":"FeatureCollection","features":features}) + "\\n", encoding="utf-8")
        if seen != ids: raise ValueError("Enumeration and retrieved feature IDs differ")
        if not partial.exists(): partial.write_text('{"type":"FeatureCollection","features":[]}\\n', encoding="utf-8")
        target = folder / ("coolr-" + tag + ".geojson")
        partial.rename(target)
        receipt.update(complete=True, file=target.name, featureCount=len(features), unknownDateCount=sum((f.get("properties") or {}).get("event_date") is None for f in features))
    except Exception as error:
        receipt.update(error=str(error), featureCount=len(features), partialFile=partial.name if partial.exists() else None)
    finally:
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\\n", encoding="utf-8")
    return receipt

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--output", default="coolr_provider_features")
    args = parser.parse_args(argv)
    for request in CONFIG["requests"]: print(request["url"])
    print("Enumerate all IDs, then verified 200-ID pages. Keep unknown dates. Original project geometry is supplied separately.")
    print("Candidate geometries are not clipped. Provider holdings can change between enumeration and retrieval; this is not an atomic snapshot.")
    if not args.download:
        print("Dry run only. Use --download to retrieve public candidates.")
        return 0
    receipt = retrieve(OutputPath(args.output))
    print(json.dumps(receipt, indent=2))
    return 0 if receipt["complete"] else 1

if __name__ == "__main__": raise SystemExit(main())
`;}
  function prepare(profile,query,options={}){
    const result={requests:[],artifacts:[],notes:[],errors:[]};
    const errors=moduleFor('SiteScreening','screening.js').validate(query);if(errors.length){result.errors.push(...errors);return result;}
    const id=profile?.productId,known={esa_cci_sm_combined_v09_2:'daily-template',nohrsc_snodas_daily_swe:'daily-template',ims_snow_ice:'ims-daily-template',nasa_coolr:'coolr-arcgis'};
    if(!known[id]||known[id]!==profile.strategy){result.errors.push('No reviewed prepared-request route matches this product.');return result;}
    const config={productId:id,start:query.start,end:query.end};let script;
    if(id==='esa_cci_sm_combined_v09_2'){
      if(query.start<'1978-11-01'||query.end>'2024-12-31')result.errors.push('ESA CCI COMBINED v09.2 files cover 1978-11-01 through 2024-12-31. Choose a period within this release; dates were not trimmed.');
    }else if(id==='nohrsc_snodas_daily_swe'){
      if(query.start<'2003-09-30')result.errors.push('The masked SNODAS archive begins 2003-09-30. Choose a period within its coverage.');
      config.archiveRoot=profile.providerUrl;
      config.monthNames='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
      const gaps=Object.entries(profile.missingSWEDates).filter(([day])=>day>=query.start&&day<=query.end);
      config.missingSWEDates=Object.fromEntries(gaps);
      result.uncoveredIntervals=gaps.map(([day,reason])=>({start:day,end:day,reason}));
      for(const [day,reason] of gaps)result.notes.push(day+' excluded. '+reason);
      if(gaps.length===(Date.parse(query.end)-Date.parse(query.start))/DAY+1)result.errors.push('NSIDC lists no usable masked SWE for the selected dates.');
    }else if(id==='ims_snow_ice'){
      config.grid=options.grid??'4km';config.minorVersion=options.minorVersion;
      // Current valid-date ASCII filenames. The 24 km v1.2 series starts one day before 4 km.
      const periods={
        '24km':{'1.1':['1997-02-05','2004-02-23'],'1.2':['2004-02-24','2014-12-02'],'1.3':['2014-12-03',null]},
        '4km':{'1.2':['2004-02-25','2014-12-02'],'1.3':['2014-12-03',null]},
        '1km':{'1.3':['2014-12-03',null]}
      };
      if(!Object.hasOwn(periods,config.grid))result.errors.push('Choose an IMS grid: 24km, 4km or 1km.');
      if(!['1.1','1.2','1.3','by-date'].includes(config.minorVersion))result.errors.push('Choose the IMS file version explicitly or match filenames to dates.');
      if(!result.errors.length){
        const versions=periods[config.grid],byDate=config.minorVersion==='by-date';
        const period=byDate?[Object.values(versions)[0][0],null]:versions[config.minorVersion];
        const selection='IMS '+config.grid+(byDate?'':' v'+config.minorVersion);
        if(!period)result.errors.push(selection+' has no ASCII files. Choose a minor version available for this grid.');
        else if(query.start<period[0] || (period[1] && query.end>period[1]))
          result.errors.push(selection+' ASCII files '+(period[1]?'span '+period[0]+' to '+period[1]:'start on '+period[0])+'. Choose dates within this interval'+(byDate?' or select a grid with earlier files.':' or match versions to dates.'));
        if(byDate&&!result.errors.length){
          config.imsVersions=Object.entries(versions).filter(([, [start,end]])=>start<=query.end&&(!end||end>=query.start))
            .map(([version,[start,end]])=>({version,start,end}));
          result.notes.push('Using '+config.grid+' throughout. File versions by valid date · '+config.imsVersions.map(v=>'v'+v.version+' from '+(v.start<query.start?query.start:v.start)).join(', ')+'. Check for changes in processing before comparing periods.');
        }
        result.notes.push('Use the YYYYDDD_00UTC filename for the valid date. The header can show a different processing date.');
        if(!result.errors.length){
          const missing=profile.missingAsciiDates||{};
          const gaps=(missing[config.grid]||[]).filter(d=>d>=query.start&&d<=query.end);
          config.missingAsciiDates=gaps;
          result.uncoveredIntervals=gaps.map(day=>{
            const others=Object.keys(periods).filter(g=>g!==config.grid&&day>=Object.values(periods[g])[0][0]&&missing[g]&&!missing[g].includes(day));
            return {start:day,end:day,reason:'No '+config.grid+' ASCII file is listed. '+(others.length?'Files listed at '+others.join(' and ')+'. Select another grid explicitly to change resolution.':'Check other formats separately.')};
          });
          if(gaps.length){
            const message=gaps.length===1?gaps[0]+' · '+result.uncoveredIntervals[0].reason:
              gaps.length+' dates have no listed '+config.grid+' ASCII file. Check other formats separately.';
            if(gaps.length===(Date.parse(query.end)-Date.parse(query.start))/DAY+1)result.errors.push(message);
            else result.notes.push(message+' The request skips these dates. See the manifest for the full list.');
          }
        }
      }
    }else{
      const layer=options.layer??'Reports_Points';if(!['Reports_Points','Reports_Polygons','Events_Points','Events_Polygons'].includes(layer))result.errors.push('Choose one reviewed COOLR report/event geometry layer.');
      if(!result.errors.length){
        config.layer=layer;config.endpoint='https://gis.earthdata.nasa.gov/portal/rest/services/Landslides/COOLR_'+layer+'/FeatureServer/0';
        const bounds=query.mode==='area'?moduleFor('SiteGeometry','geometry.js').searchBoxes({...query,bufferKm:0}).map(b=>({geometry:b.join(','),geometryType:'esriGeometryEnvelope',providerBounds:b})):[{geometry:query.lon+','+query.lat,geometryType:'esriGeometryPoint'}];
        config.requests=bounds.map(b=>{const {providerBounds,...spatial}=b;const params={f:'json',where:"(event_date >= DATE '"+query.start+"' AND event_date < DATE '"+nextDay(query.end)+"') OR event_date IS NULL",...spatial,inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnIdsOnly:'true'};return {method:'GET',url:config.endpoint+'/query?'+new URLSearchParams(params),operation:'Enumerate IDs including unknown dates; then retrieve and verify every ID',...(providerBounds?{providerBounds}:{}),stationBufferApplied:false};});
        result.requests=config.requests;script=coolrPython(config);
        result.notes.push(query.mode==='area'?'Original-area bounding envelopes are candidate filters. Holes and exact polygon intersection require a later explicit step; station buffer is excluded.':'Exact-point intersection only; the station radius is excluded. Nearby point reports require an explicit area project.','Unknown event dates are retained and must be assessed separately. Completeness means the selected query IDs were retrieved, not that landslide occurrence is completely observed.','All ID pages are checked; missing, extra or repeated IDs leave an explicit partial result. Holdings can change between requests.');
      }
    }
    if(result.errors.length)return {...result,requests:[],artifacts:[]};
    if(id!=='nasa_coolr'){
      result.requests=dailyRequests(config);script=dailyPython(config);
      result.notes.push(result.requests.length+' whole-domain daily file requests prepared. No network call has been made; each generated URL requires retrieval to confirm existence.','Python defaults to a dry run. Repeat --file N to select days; their transfer sizes are unknown, so payload retrieval requires --download --confirm-transfer. The complete batch remains available with explicit confirmation. Receipts record file hashes and failures without clipping, regridding, aggregation, unit conversion or scientific QA.');
    }
    result.artifacts.push({name:id+'_prepared_request.py',mime:'text/x-python',text:script,role:'request'});
    return result;
  }
  root.SiteScienceRequests={prepare};
  if(typeof module==='object'&&module.exports)module.exports={prepare,_test:{dailyRequests,dailyPython,coolrPython}};
})(typeof globalThis!=='undefined'?globalThis:this);
