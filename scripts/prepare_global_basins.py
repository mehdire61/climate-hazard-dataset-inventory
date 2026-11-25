"""Prepare losslessly packed, individually qualified static boundary assets.

Requires Python 3.11+, NumPy, pyshp, pyproj and Shapely 2.1+, plus Node.
Use the publisher files identified by basins/v1/sources.json. Supply an empty
output directory. A failed feature prevents publication of a complete edition.
"""
import argparse
import base64
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import subprocess

import numpy as np
from pyproj import Geod
import shapefile
import shapely
from check_basin_assets import asset_receipt
from shapely.affinity import translate
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ('HYBAS_ID','PFAF_ID','MAIN_BAS','NEXT_DOWN','SUB_AREA','UP_AREA','COAST','ENDO')
GEOD = Geod(ellps='WGS84')
CONFIG = {'mrb': ('2020', 520), 'l5': ('1.0', 4734), 'l6': ('1.0', 16397)}


def compact(value):
    return json.dumps(value, separators=(',', ':'), ensure_ascii=True, allow_nan=False)


def file_hash(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle,'sha256').hexdigest()


def parts(geometry):
    if geometry.geom_type == 'Polygon':
        return [geometry]
    return [p for child in getattr(geometry,'geoms',[]) for p in parts(child)]


def polygonal(geometry):
    polygons = parts(geometry)
    if not polygons:
        raise ValueError('Source has no polygonal area')
    if geometry.geom_type in ('Polygon','MultiPolygon'):
        return geometry
    return shapely.multipolygons(polygons) if len(polygons)>1 else polygons[0]


def prepare(raw):
    operations = []
    working = raw
    if raw.bounds[0] < -180 or raw.bounds[2] > 180:
        # Some source meridian vertices lie 1.00045e-10 degrees beyond 180.
        # Retain actual cross-meridian islands and move only the sub-mm seam.
        points = shapely.get_coordinates(raw)
        near = (np.abs(np.abs(points[:, 0]) - 180) <= 2e-10) & (np.abs(points[:, 0]) != 180)
        if near.any():
            points[near, 0] = np.copysign(180, points[near, 0])
            working = shapely.set_coordinates(raw, points)
            operations.append('Aligned vertices within 0.0000000002° of the antimeridian to the meridian (under 0.023 mm).')
    clean = shapely.remove_repeated_points(working, tolerance=0)
    if shapely.get_num_coordinates(clean) != shapely.get_num_coordinates(raw):
        operations.append('Consecutive duplicate vertices removed.')
    if not clean.is_valid:
        clean = shapely.make_valid(clean, method='linework')
        operations.append('GEOS linework repair preserved the polygonal footprint.')
    result = polygonal(clean)
    if clean.geom_type == 'GeometryCollection':
        operations.append('Zero-area line or point remnants excluded from the screening area.')
    if not result.is_valid or result.is_empty:
        raise ValueError('Invalid polygonal reference')
    # Each part is the full polygonal component of the source interpretation.
    # At the dateline, clip on the meridian then translate the outside fragment.
    w,s,e,n=result.bounds
    if s < -90 or n > 90 or w < -181 or e > 181:
        raise ValueError('Unexpected source coordinates')
    if w < -180 or e > 180:
        # Perform the inverse translation to verify that clipping did not lose area.
        split=[]
        for lo,hi,shift in [(-540,-180,360),(-180,180,0),(180,540,-360)]:
            section=result.intersection(box(lo,-90,hi,90))
            split.extend((p,shift) for p in parts(section) if not p.is_empty and p.area>0)
        restored=shapely.union_all([p for p,_ in split])
        delta=restored.symmetric_difference(result).area
        if delta > 1e-12*max(1,result.area):
            raise ValueError('Dateline split changed the source footprint')
        result=shapely.union_all([translate(p,xoff=shift) if shift else p for p,shift in split])
        operations.append('Split at the antimeridian and wrapped the exterior fragment to WGS84.')
    if not result.is_valid:
        raise ValueError('Prepared geometry failed GEOS')
    return result,operations


def pack(geometry):
    layout=[]; rings=[]
    for polygon in parts(geometry):
        lengths=[]
        for ring in (polygon.exterior,*polygon.interiors):
            xy=shapely.get_coordinates(ring).astype('<f8',copy=False)
            lengths.append(len(xy));rings.append(xy)
        layout.append(lengths)
    points=np.vstack(rings)
    bits=points.view('<u8').copy()
    bits[1:] = bits[1:] ^ bits[:-1]
    planes=bits.view('u1').reshape((-1,16)).T.tobytes()
    encoded=base64.b64encode(gzip.compress(planes,compresslevel=3,mtime=0)).decode('ascii')
    return [geometry.geom_type,layout,encoded],hashlib.sha256(points.tobytes()).hexdigest()


def ring_area(ring):
    xy=shapely.get_coordinates(ring)
    return abs(GEOD.polygon_area_perimeter(xy[:,0],xy[:,1])[0])


def ellipsoid_area(geometry):
    return sum(ring_area(p.exterior)-sum(ring_area(h) for h in p.interiors) for p in parts(geometry))


def country_lookup():
    data=json.loads((ROOT/'data/country-boundaries.json').read_bytes())
    members=[];codes=[]
    for feature in data['features']:
        for part in parts(shape(feature['geometry'])):
            members.append(part);codes.append(feature['properties']['id'])
    tree=shapely.STRtree(members)
    def lookup(geom):
        return sorted({codes[i] for p in parts(geom) for i in tree.query(p,predicate='intersects')})
    return lookup


def source_rows(layer,args):
    if layer=='mrb':
        for feature in json.loads(args.grdc.read_bytes())['features']:
            props=feature['properties'];name=props['RIVERBASIN']
            yield str(props['MRBID']),name,{'MRBID':props['MRBID']},props['SUM_SUB_AREA'],shape(feature['geometry'])
    else:
        filename=args.atlas/('BasinATLAS_v10_lev0'+layer[-1]+'.shp')
        with shapefile.Reader(str(filename)) as reader:
            for rec in reader.iterShapeRecords(fields=list(FIELDS)):
                fields=rec.record.as_dict()
                yield str(fields['HYBAS_ID']),'',fields,fields['SUB_AREA'],shape(rec.shape.__geo_interface__)


def save_asset(out,key,data):
    (out/(key+'.js')).write_bytes(('SiteGlobalBasins.receive('+compact(key)+','+compact(data)+');\n').encode())


def build_layer(layer,args):
    lookup=country_lookup();index=[];failures=[];chunk={};size=0;sequence=0
    max_area_delta=0;largest=(0,'');operations=Counter()
    command=['node',str(ROOT/'scripts/check_basin_geometry.cjs')]
    with subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf8',bufsize=1) as checker:
        try:
            for seq,(key,name,fields,area,raw) in enumerate(source_rows(layer,args),1):
                if args.sample and key not in args.sample:continue
                try:
                    geometry,ops=prepare(raw)
                    asset,coordinate_hash=pack(geometry)
                    checker.stdin.write(compact({'asset':asset,'coordinateHash':coordinate_hash})+'\n');checker.stdin.flush()
                    answer=json.loads(checker.stdout.readline())
                    if 'error' in answer:raise ValueError(answer['error'])
                    if ops:
                        before=ellipsoid_area(raw);after=ellipsoid_area(geometry)
                        delta=abs(before-after)/max(before,1)
                        max_area_delta=max(max_area_delta,delta)
                        if delta>1e-7:raise ValueError('Ellipsoidal area drift beyond 0.00001%: '+str(delta))
                    else:
                        if not shapely.equals_exact(raw,geometry,0):raise ValueError('Unreported geometry change')
                    largest=max(largest,(answer['vertices'],key))
                    for op in ops:operations[op]+=1
                    if chunk and size+len(asset[2])>600000:
                        save_asset(args.out,layer+'-'+str(sequence),chunk);chunk={};size=0;sequence+=1
                    chunk[key]=asset;size+=len(asset[2])
                    bounds=list(geometry.bounds)
                    boxes=[list(p.bounds) for p in parts(geometry)] if bounds[2]-bounds[0]>180 else [bounds]
                    index.append(dict(id=key,name=name,fields=fields,areaKm2=area,countries=lookup(geometry),boxes=boxes,
                                      sha256=answer['sha256'],shard=sequence,processing=' '.join(ops) or 'Original polygon coordinates.'))
                except (ValueError,shapely.GEOSException) as exc:
                    failures.append({'id':key,'name':name,'error':str(exc)})
                if seq%4000==0:print(layer,seq,'checked;',len(failures),'outstanding',flush=True)
        finally:
            checker.stdin.close()
    if chunk:save_asset(args.out,layer+'-'+str(sequence),chunk)
    index.sort(key=lambda r:(r['name'].casefold(),r['id']))
    assert len({r['id'] for r in index})==len(index)
    if not args.sample:assert len(index)+len(failures)==CONFIG[layer][1]
    text=compact(index).encode()
    save_asset(args.out,layer+'-index',base64.b64encode(gzip.compress(text,mtime=0)).decode())
    report={'qualified':len(index),'failures':failures,'shards':sequence+1,'sha256':hashlib.sha256(text).hexdigest(),
            'largestVertices':largest[0],'largestId':largest[1],'operations':dict(operations),'maxRelativeAreaDelta':max_area_delta}
    (args.out/(layer+'-audit.json')).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
    print(layer,len(index),'qualified;',len(failures),'outstanding',flush=True)
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--grdc',type=Path,required=True);parser.add_argument('--atlas',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--sample',nargs='+',help='Specific feature IDs for a development run.')
    args=parser.parse_args();args.out.mkdir(parents=True,exist_ok=True)
    if any(args.out.iterdir()):raise SystemExit('Choose an empty staging directory.')
    receipts=json.loads((ROOT/'basins/v1/sources.json').read_bytes())
    assert file_hash(args.grdc)==receipts['grdc']['sha256']
    for filename,digest in receipts['atlas']['files'].items():assert file_hash(args.atlas/filename)==digest
    # Each layer uses its own independent Node validator and static output files.
    with ThreadPoolExecutor(max_workers=3) as pool:
        reports=dict(zip(CONFIG,pool.map(lambda layer:build_layer(layer,args),CONFIG)))
    if any(r['failures'] for r in reports.values()):raise SystemExit('Review the per-layer outstanding features before releasing.')
    edition={'revision':'v1','assets':asset_receipt(args.out),'layers':{k:{'edition':CONFIG[k][0],'count':v['qualified'],'sha256':v['sha256']} for k,v in reports.items()}}
    (args.out/'edition.json').write_text(json.dumps(edition,indent=2)+'\n',encoding='utf8')


if __name__=='__main__':main()
