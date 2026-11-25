"""Independently compare packaged footprints, parent units and shared divides with provider data."""
import argparse
import base64
from collections import defaultdict
from functools import lru_cache
import gzip
import json
from pathlib import Path

import numpy as np
import shapefile
import shapely
from shapely.affinity import translate
from shapely.geometry import MultiPolygon, Polygon, shape


def asset(folder, key):
    text = (folder / (key + '.js')).read_text(encoding='utf8').strip()
    prefix = 'SiteGlobalBasins.receive(' + json.dumps(key) + ','
    assert text.startswith(prefix) and text.endswith(');')
    return json.loads(text[len(prefix):-2])


def decode(record):
    kind, layout, blob = record
    flat = np.frombuffer(gzip.decompress(base64.b64decode(blob)), dtype='u1')
    interleaved = flat.reshape(16, -1).T.copy().view('<u8').reshape(-1, 2)
    xy = np.bitwise_xor.accumulate(interleaved, axis=0).view('<f8')
    polygons = []
    offset = 0
    for part in layout:
        rings = []
        for count in part:
            rings.append(xy[offset:offset + count])
            offset += count
        polygons.append(Polygon(rings[0], rings[1:]))
    assert offset == len(xy)
    return polygons[0] if kind == 'Polygon' else MultiPolygon(polygons)


def polygons(g):
    if g.geom_type == 'Polygon':
        yield g
    else:
        for child in getattr(g, 'geoms', ()):
            yield from polygons(child)


def reference(raw):
    if raw.is_valid:
        return raw
    fixed = shapely.make_valid(raw, method='linework')
    return fixed if fixed.geom_type in ('Polygon','MultiPolygon') else shapely.union_all(list(polygons(fixed)))


def verify(args):
    parent_shapes = defaultdict(list)
    selected = {}
    reports = {}
    for layer, expected in [('mrb',520), ('l5',4734), ('l6',16397)]:
        rows = json.loads(gzip.decompress(base64.b64decode(asset(args.assets, layer+'-index'))))
        index = {row['id']:row for row in rows}
        assert len(rows) == len(index) == expected
        @lru_cache(maxsize=3)
        def shard(number):
            return asset(args.assets, layer+'-'+str(number))
        if layer == 'mrb':
            features = json.loads(args.grdc.read_bytes())['features']
            source = ((str(f['properties']['MRBID']),shape(f['geometry'])) for f in features)
        else:
            reader = shapefile.Reader(str(args.atlas/('BasinATLAS_v10_lev0'+layer[-1]+'.shp')))
            source = ((str(r.record[0]),shape(r.shape.__geo_interface__))
                      for r in reader.iterShapeRecords(fields=['HYBAS_ID']))
        summary = dict(features=0, equalFootprints=0, meridianAdjusted=0, maxMeridianSymmetricDifferenceFraction=0,
                       maxMeridianBoundaryDeviationDegrees=0, parentWitnesses=0, providerParentExceptions=0)
        # NEXT_DOWN can include virtual links. Only shared linear divides count as adjacency.
        pairs = [(r['id'],str(r['fields']['NEXT_DOWN'])) for r in rows[::101]
                 if str(r['fields'].get('NEXT_DOWN')) in index] if layer=='l6' else []
        endpoints = {key for pair in pairs for key in pair}
        for key, raw in source:
            row = index[key]
            prepared = decode(shard(row['shard'])[key])
            assert prepared.is_valid, key
            if shapely.equals_exact(raw, prepared, 0) and raw.is_valid:
                ref = raw
                summary['equalFootprints'] += 1
            else:
                ref = reference(raw)
                if raw.bounds[2] > 180 or raw.bounds[0] < -180:
                    # Source longitudes at these seven units are on the positive side.
                    assert raw.bounds[0] > 0, key
                    unwrapped = shapely.union_all([translate(p,xoff=360) if p.bounds[2]<0 else p for p in polygons(prepared)])
                    fraction = ref.symmetric_difference(unwrapped).area / ref.area
                    deviation = shapely.hausdorff_distance(ref.boundary,unwrapped.boundary)
                    assert fraction < 1e-8 and deviation < 2.1e-10, (key,fraction,deviation)
                    summary['maxMeridianSymmetricDifferenceFraction'] = max(summary['maxMeridianSymmetricDifferenceFraction'],fraction)
                    summary['maxMeridianBoundaryDeviationDegrees'] = max(summary['maxMeridianBoundaryDeviationDegrees'],deviation)
                    summary['meridianAdjusted'] += 1
                else:
                    assert shapely.equals(ref,prepared), key
                    summary['equalFootprints'] += 1
            fields = row['fields']
            if layer=='l5':
                parent_shapes[fields['PFAF_ID']].append((ref,prepared))
            if layer=='l6':
                candidates = parent_shapes[fields['PFAF_ID']//10]
                witness = prepared.representative_point()
                original = any(r.covers(witness) for r,p in candidates)
                release = any(p.covers(witness) for r,p in candidates)
                assert original == release, ('parent membership changed',key)
                summary['parentWitnesses'] += 1
                summary['providerParentExceptions'] += int(not original)
                if key in endpoints:
                    selected[key] = (ref,prepared)
            summary['features'] += 1
        if layer != 'mrb':
            reader.close()
        if pairs:
            shared = 0
            for child,downstream in pairs:
                a,p = selected[child]
                b,q = selected[downstream]
                before = a.boundary.intersection(b.boundary)
                after = p.boundary.intersection(q.boundary)
                assert before.equals(after), ('shared divide changed',child,downstream)
                shared += int(before.length > 0)
            summary.update(sampledDownstreamPairs=len(pairs),sharedLinearDivides=shared)
        assert summary['features'] == expected
        reports[layer] = summary
        print(layer,summary,flush=True)
    args.report.write_text(json.dumps(reports, indent=2)+'\n',encoding='utf8')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for arg in ('assets','grdc','atlas','report'):
        parser.add_argument('--'+arg,type=Path,required=True)
    verify(parser.parse_args())
