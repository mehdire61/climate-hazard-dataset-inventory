"""Compare two GRDC shortlist runs and independently measure mask and provider areas."""
import argparse
import base64
import gzip
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

from verify_basin_coverage import asset, decode, polygons


def ring_km2(ring):
    xy = np.deg2rad(shapely.get_coordinates(ring)[:-1])
    longitude, latitude = xy.T
    delta = np.roll(longitude, -1) - np.roll(longitude, 1)
    return float(abs(np.sum(delta * np.sin(latitude))) * (6371.0088 ** 2 / 2))


def spherical_area(geometry):
    return sum(ring_km2(p.exterior) - sum(map(ring_km2, p.interiors)) for p in polygons(geometry))


def verify(root, before_file, after_file):
    assets = root / 'basins/v1'
    countries = json.loads((root / 'data/country-boundaries.json').read_bytes())['features']
    country_shapes = [shape(f['geometry']) for f in countries]
    land = shapely.union_all(country_shapes)
    country_tree = shapely.STRtree(country_shapes)
    lakes = [shape(f['geometry']) for f in json.loads((root / 'data/lake-boundaries.json').read_bytes())['features']]
    tree = shapely.STRtree(lakes)
    before, after = ({r['id']: r for r in json.loads(file.read_bytes())} for file in (before_file, after_file))
    assert len(before) == 520 and before.keys() == after.keys()

    @lru_cache(maxsize=1)
    def shard(layer, number):
        return asset(assets, f'{layer}-{number}')

    details, coverage = [], {}
    for layer in ['mrb', 'l5', 'l6']:
        rows = json.loads(gzip.decompress(base64.b64decode(asset(assets, layer + '-index'))))
        tags = {country for row in rows for country in row['countries']}
        info = dict(features=len(rows), unassigned=sum(not row['countries'] for row in rows),
                    zeroCountryOptions=sum(f['properties']['id'] not in tags for f in countries),
                    providerAreaMoreThan10Percent=[], sourceFloatTails=0)
        # Process each geometry shard once and keep the report in the published index order.
        index_order = {row['id']: i for i, row in enumerate(rows)}
        for row in sorted(rows, key=lambda row: row['shard']):
            key = row['id']
            geometry = decode(shard(layer, row['shard'])[key])
            polygon_km2 = spherical_area(geometry)
            local = row['areaKm2']
            if local > 0 and abs(local - polygon_km2) > 0.1 * local:
                info['providerAreaMoreThan10Percent'].append(dict(id=key, providerAreaKm2=local,
                    screeningAreaKm2=polygon_km2, agreesAtProviderPrecision=layer != 'mrb' and round(polygon_km2, 1) == local))
            if local != round(local, 3):
                info['sourceFloatTails'] += 1
            if layer != 'mrb':
                continue
            outside = geometry.difference(land)
            hits = tree.query(geometry, predicate='intersects')
            lake_overlap = geometry.intersection(shapely.union_all([lakes[j] for j in hits]))
            share = spherical_area(outside.union(lake_overlap)) / polygon_km2
            candidate = after[key]
            assert abs(share - candidate['maskFraction']) < 1e-6, key
            assert (share >= 0.01) == candidate['landPartial'], key
            detail = dict(id=key, name=row['name'], generalizedCoastOverlap=outside.area > 0,
                intersectsMappedLake=bool(len(hits)), geosMaskFraction=share,
                applicationMaskFraction=candidate['maskFraction'], previousTop3=before[key]['top3'], currentTop3=candidate['top3'])
            if candidate.get('outsideFraction') is not None:
                coast, wet = spherical_area(outside) / polygon_km2, spherical_area(lake_overlap) / polygon_km2
                assert abs(coast - candidate['outsideFraction']) < 1e-6 and abs(wet - candidate['lakeFraction']) < 1e-6, key
                assert candidate['limitedLakeRanking'] == (0.01 <= share < 0.05 and coast < 0.01 and share - coast > coast), key
                contacts = sorted(countries[i]['properties']['id'] for i in country_tree.query(geometry, predicate='intersects'))
                detail.update(geosOutsideFraction=coast, geosLakeFraction=wet, countryTags=row['countries'],
                    mappedCountryContacts=contacts, limitedLakeRanking=candidate['limitedLakeRanking'],
                    previousUSDM=before[key].get('usDroughtMonitor'), currentUSDM=candidate['usDroughtMonitor'])
            details.append(detail)
        info['providerAreaMoreThan10Percent'].sort(key=lambda item: index_order[item['id']])
        if layer == 'mrb':
            details.sort(key=lambda item: index_order[item['id']])
        coverage[layer] = info
    return dict(layers=coverage, basins=details)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('before', 'after', 'output'):
        parser.add_argument('--' + arg, type=Path, required=True)
    args = parser.parse_args()
    result = verify(Path(__file__).resolve().parents[1], args.before, args.after)
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8', newline='\n')
    print('Verified', len(result['basins']), 'GRDC drought shortlists and', sum(x['features'] for x in result['layers'].values()), 'basin areas.')
