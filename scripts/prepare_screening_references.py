"""Build point-jurisdiction and monitored-lake screening references from pinned source ZIPs.
Run with pyshp and Shapely 2.1. Input ZIPs are named as in SOURCES inside the provided directory.
"""
import hashlib
import json
import math
import mmap
import shutil
import struct
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

import shapefile
from shapely import make_valid, set_precision
from shapely.geometry import Point, box, mapping, shape
from shapely.ops import unary_union

DATA = Path(__file__).resolve().parents[1] / "data"
SOURCES = {
    "cb": ("https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_state_500k.zip", "3e81cbb6cf5f60d9b01ef3e730afa14d61ce5f784252a0b33a696135e71447bc"),
    "ne10": ("https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_0_countries.zip", "ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6"),
    "lakes10": ("https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_lakes.zip", "0803a06f9c3cb4671d89b68c48b142aad9366ba40f665245e12a913fbc61722a"),
    "hydro-lakes": ("https://data.hydrosheds.org/file/hydrolakes/HydroLAKES_polys_v10_shp.zip", "9ef63498569dd7ccd0b8d8852da026e009a75f42d293f00e483f3b9fcfe8e1f9"),
    "ocean10": ("https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_ocean.zip", "db626fcd5d50b096b156c78a2cc95011b39f32a61b4e47d147e3f7a77b8b2719"),
}
def reader(key):
    file = Path(sys.argv[1]) / (key + ".zip")
    assert hashlib.sha256(file.read_bytes()).hexdigest() == SOURCES[key][1], file
    return shapefile.Reader(str(file), encoding="utf-8")

def polygons(geom):
    if geom.geom_type == "Polygon":
        yield geom
    elif hasattr(geom, "geoms"):
        for part in geom.geoms:
            yield from polygons(part)

def compact(geom, tolerance):
    return set_precision(geom.simplify(tolerance, preserve_topology=True), 0.0001)

def dump(name, value):
    (DATA / name).write_text(json.dumps(value, separators=(",", ":"), ensure_ascii=False)+"\n", encoding="utf-8")

def jurisdictions():
    features = []
    usa = {}
    states, operation, neighbors = {}, [], []
    for feature in reader("cb").iterShapeRecords():
        fips = feature.record["STATEFP"]
        code = {"60":"ASM","66":"GUM","69":"MNP","72":"PRI","78":"VIR"}.get(fips, "USA")
        state = shape(feature.shape.__geo_interface__)
        usa.setdefault(code, []).append(state)
        if feature.record["STUSPS"] in ("MT", "WA", "OR"):
            states[feature.record["STUSPS"]] = mapping(compact(state, 0.001))
        if code == "USA" and fips != "15":
            operation.extend(poly for poly in polygons(state) if fips != "02" or poly.contains(Point(-150, 64)))
    outlines = {code:unary_union(parts) for code, parts in usa.items()}
    extent = box(-172.54, 23.81, -47.74, 86.46)
    for feature in reader("ne10").iterShapeRecords():
        code = feature.record["ADM0_A3"]
        if code in ("CAN","MEX","UMI"):
            outlines[code] = shape(feature.shape.__geo_interface__)
        if code == "CAN":
            operation.append(outlines[code])
        elif code != "USA" and extent.intersects(box(*feature.shape.bbox)):
            foreign = make_valid(shape(feature.shape.__geo_interface__)).intersection(extent)
            neighbors.extend(polygons(foreign))
    # EPSG:1188 also covers offshore waters. Accept a conservative nearshore strip
    # around the eligible land, keeping other national territories outside the mask.
    onshore = unary_union([compact(make_valid(s), 0.004) for s in operation])
    nearshore = onshore.buffer(0.015, quad_segs=2).intersection(extent).difference(unary_union(neighbors))
    nad83 = [mapping(poly) for poly in polygons(compact(make_valid(nearshore), 0.0005))]
    for country, outline in outlines.items():
        for poly in polygons(compact(make_valid(outline), 0.001)):
            rings = []
            for ring in [poly.exterior, *poly.interiors]:
                last_x = last_y = 0
                encoded = []
                for lon, lat in ring.coords:
                    x, y = round(lon*10000), round(lat*10000)
                    encoded.extend((x-last_x,y-last_y))
                    last_x, last_y = x, y
                rings.append(encoded)
            features.append([country, list(poly.bounds), rings])
    dump("north-america-point-boundaries.json", {
        "sources":{k:SOURCES[k] for k in ["cb","ne10"]},
        "processing":"2024 Census shoreline-clipped 1:500,000 cartographic boundaries dissolved by jurisdiction, with Montana, Washington and Oregon also retained for precipitation-frequency screening. Natural Earth 1:10m supplies Canada, Mexico and U.S. Minor Outlying Islands. These outlines are simplified at 0.001 degree and rounded to 0.0001 degree. Census NAD83 longitude/latitude are treated as coincident at this cartographic precision. Verify native coverage and water cells.",
        "parts":features,
        "states":states,
        "nad83Area":{"operation":"EPSG:1188","accuracyMetres":4,"areaOfUse":"Canada, CONUS and mainland Alaska, onshore and offshore. Screening includes adjacent islands in eligible states and Canadian provinces, and a conservative 0.015-degree nearshore margin; other countries are removed. Farther offshore requires an independent operation check.","parts":nad83},
    })

def folded(value):
    return "".join(c for c in unicodedata.normalize("NFKD", str(value or "").casefold()) if c.isalnum())

def hydro_lakes(choices, found):
    # Look up exact provider centers in the original 1.4M-feature archive. Read record
    # bounding boxes before decoding any geometry. A competing polygon or a conflicting
    # source name leaves the original provider bounds/center in force.
    folder=Path(sys.argv[1])
    archive=folder/"hydro-lakes.zip"
    with archive.open("rb") as handle:
        assert hashlib.file_digest(handle,"sha256").hexdigest()==SOURCES["hydro-lakes"][1]
    target=folder/"hydrolakes"
    target.mkdir(exist_ok=True)
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            if info.filename.lower().endswith((".shp",".shx",".dbf")):
                with z.open(info) as src,(target/Path(info.filename).name).open("wb") as dest:
                    shutil.copyfileobj(src,dest)
    shp=next(target.glob("*.shp"))
    by_cell=defaultdict(list)
    pending=[c for c in choices if c["value"] and c["value"] not in found]
    candidates=defaultdict(list)
    for c in pending:
        by_cell[math.floor(c["lon"]),math.floor(c["lat"])].append(c)
    with shapefile.Reader(str(shp),encoding="latin1") as records, shp.open("rb") as raw, mmap.mmap(raw.fileno(),0,access=mmap.ACCESS_READ) as mapped:
        index=shp.with_suffix(".shx").read_bytes()
        for i,(offset,_) in enumerate(struct.iter_unpack(">II",memoryview(index)[100:])):
            w,s,e,n=struct.unpack_from("<4d",mapped,offset*2+12)
            left,right,bottom,top=map(math.floor,[w,e,s,n])
            possible=(pending if (right-left+1)*(top-bottom+1)>len(pending) else
                      [c for x in range(left,right+1) for y in range(bottom,top+1) for c in by_cell.get((x,y),[])])
            for c in possible:
                if not (w<=c["lon"]<=e and s<=c["lat"]<=n):continue
                poly=shape(records.shape(i).__geo_interface__)
                if poly.contains(Point(c["lon"],c["lat"])):
                    row=records.record(i)
                    candidates[c["value"]].append((row["Hylak_id"],row["Lake_name"],poly))
    for c in pending:
        entries=candidates[c["value"]]
        if len(entries)!=1:continue
        id_,name,poly=entries[0]
        source_name=folded(name).removeprefix("lake").removesuffix("reservoir")
        target_name=folded(c["label"]).removeprefix("lake").removesuffix("reservoir")
        if source_name and source_name!=target_name:continue
        poly=compact(make_valid(poly),0.001)
        if poly.geom_type not in ("Polygon","MultiPolygon") or not poly.is_valid:continue
        found[c["value"]]={"name":name or c["label"],"source":"HydroLAKES v1.0","hylakId":id_,
            "match":"Provider center inside one named lake" if name else "Provider center inside one unnamed lake",
            "bounds":list(poly.bounds),"geometry":mapping(poly)}

def lakes():
    choices=json.loads((DATA/"access.json").read_text(encoding="utf-8"))["profiles"]["c3s_lake_water_level"]["options"][0]["choices"]
    source=[]
    aliases={"leman":"lakegeneva"}
    for f in reader("lakes10").iterShapeRecords():
        prop=f.record.as_dict()
        names={folded(prop.get(k)) for k in ("name","name_en","name_alt","label","name_fr","name_es","name_ru","name_pt")}
        names |= {n.removeprefix("lake").removesuffix("reservoir") for n in list(names)}
        source.append((names,shape(f.shape.__geo_interface__),prop.get("name") or prop.get("name_en")))
    sea=next(p for p in polygons(shape(reader("ocean10").shape(0).__geo_interface__)) if p.covers(Point(50,42)))
    assert sea.area<50 and sea.bounds[0]>46
    source.append(({"caspian"},sea,"Caspian Sea"))
    found={}
    for c in choices:
        if not c["value"] or "lat" not in c:continue
        key=folded(c["label"]); center=Point(c["lon"],c["lat"])
        matches=[(g,n) for names,g,n in source if (key in names or aliases.get(key) in names) and g.distance(center)<0.25]
        if len(matches)!=1:continue
        geom,name=matches[0]
        prepared=compact(make_valid(geom),0.001)
        if prepared.geom_type not in ("Polygon","MultiPolygon") or not prepared.is_valid:continue
        found[c["value"]]={"name":name,"geometry":mapping(prepared),"bounds":list(prepared.bounds)}
    assert all(any(k.endswith("/"+name) for k in found) for name in ["leman","caspian"])
    hydro_lakes(choices,found)
    dump("monitored-lake-outlines.json",{"sources":{k:SOURCES[k] for k in ["lakes10","ocean10","hydro-lakes"]},
        "credit":"HydroLAKES v1.0, Messager et al. (2016), https://doi.org/10.1038/ncomms13603, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/. Natural Earth is public domain.",
        "processing":"Natural Earth 1:10m outlines matched by name and representative coordinate within 0.25 degrees, including Lake Geneva (Leman) and the isolated Caspian polygon from Natural Earth ocean. Additional HydroLAKES polygons contain the provider center uniquely and have a matching or unlisted name. All outlines simplified at 0.001 degree and rounded to 0.0001 degree. Geographic screening only; verify the altimetry track and dates.","lakes":found})

if __name__ == "__main__":
    jurisdictions()
    lakes()
