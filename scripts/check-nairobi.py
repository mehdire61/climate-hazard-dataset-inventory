"""Recheck the CHIRPS v3 Nairobi example with Python 3 and netCDF4.
Run: python check-nairobi.py nairobi-native.json
Fetches 9.83 MB of hashed NetCDF ranges from UCSB. Nothing is uploaded.
The temporary files are sparse subsets, never complete provider datasets.
"""
import hashlib
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen

import netCDF4

base = 'https://data.chc.ucsb.edu/products/CHIRPS/v3.0/'
daily = 'daily/final/{}/netcdf/byMonth/chirps-v3.0.2020.06.days_p05.nc'
pentad = 'pentads/global/netcdf/chirps-v3.0.2020.pentads.nc'
receipt = json.loads(Path(sys.argv[1]).read_bytes())


def check(condition, message):
    if not condition:
        raise ValueError(message)


def fetch(name, target):
    info = receipt[name]
    url = base + (pentad if name == 'pentad' else daily.format(name))
    size = info['fileSize']
    check(url == info['url'] and 0 < size < 900000000, 'Unexpected source')
    target.touch()
    if os.name == 'nt':
        subprocess.run(['fsutil', 'sparse', 'setflag', str(target)], check=True, capture_output=True)
    with target.open('r+b') as f:
        f.truncate(size)
        # Fetch adjacent blocks together, then check each original digest.
        groups = []
        for start, count, digest in info['ranges']:
            check(0 <= start < start + count <= size and count <= 131072, 'Unexpected byte range')
            if not groups or groups[-1][-1][0] + groups[-1][-1][1] != start:
                groups.append([])
            groups[-1].append((start, count, digest))
        for group in groups:
            start = group[0][0]
            end = group[-1][0] + group[-1][1] - 1
            check(end - start < 3 * 1024 * 1024, 'Unexpected transfer size')
            req = Request(url, headers={'Range': f'bytes={start}-{end}', 'Accept-Encoding':'identity'})
            with urlopen(req, timeout=45) as r:
                check(r.status == 206 and r.headers['Content-Range'] == f'bytes {start}-{end}/{size}', 'Range mismatch')
                for offset, count, digest in group:
                    chunk = r.read(count)
                    check(len(chunk) == count and hashlib.sha256(chunk).hexdigest() == digest, 'Source bytes changed')
                    f.seek(offset)
                    f.write(chunk)


def read(name, path):
    is_daily = name != 'pentad'
    with netCDF4.Dataset(path) as nc:
        v, t = nc['precip'], nc['time']
        check(v.dimensions == ('time', 'latitude', 'longitude'), 'Unexpected variable order')
        check(v.units == ('mm/day' if is_daily else 'mm/pentad'), 'Unexpected rainfall units')
        check(v._FillValue == v.missing_value == -9999, 'Unexpected missing-value policy')
        rows = []
        for axis, requested, centre in zip(v.dimensions[1:], (-1.286, 36.817), receipt['cell']):
            coords = nc[axis][:].astype('f8')
            index = int(abs(coords - requested).argmin())
            check(coords[index] == centre and abs(requested - centre) < 0.025, 'Unexpected grid cell')
            rows.append(index)
        dates = [d.strftime('%Y-%m-%d') for d in netCDF4.num2date(t[:], t.units, t.calendar)]
        start = dates.index('2020-06-01')
        stop = dates.index('2020-06-06')
        expected = [f'2020-06-{i:02d}' for i in range(1, 6 if is_daily else 2)]
        check(dates[start:stop] == expected, 'Unexpected dates')
        data = v[start:stop, rows[0], rows[1]]
        check(data.count() == len(expected), 'Missing rainfall')
        values = [float(x) for x in data]
        check(all(math.isfinite(x) and x >= 0 for x in values), 'Invalid rainfall')
        return values


with tempfile.TemporaryDirectory() as tmp:
    results = {}
    for key in ('sat', 'rnl', 'pentad'):
        file = Path(tmp) / (key + '.nc')
        fetch(key, file)
        results[key] = read(key, file)
        print(key.upper(), 'mm:', *results[key], 'total:', math.fsum(results[key]))
    samples = [[f'2020-06-{i+1:02d}', x, y] for i, (x, y) in enumerate(zip(results['sat'], results['rnl']))]
    check(samples == receipt['samples'], 'Daily sample mismatch')
    check(results['pentad'] == [receipt['pentad']['amount']], 'Pentad mismatch')
    print('SAT minus RNL (mm):', math.fsum(results['sat']) - math.fsum(results['rnl']))
