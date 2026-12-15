"""Reproduce the June 2012 Salina plot with Python 3 and netCDF4.

Run python scripts/extract_salina.py from the inventory, or see --help.
Source: Xuebang Liu, SPEI-GD v2, https://doi.org/10.5281/zenodo.24197933
CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). One cell and month
extracted from the published index. Dates are local calendar dates, not UTC.
"""
import argparse
import csv
import hashlib
from http.client import HTTPException
import io
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen

try:
    import netCDF4
    import numpy as np
except ImportError:
    netCDF4 = None

MANIFEST = Path(__file__).resolve().parents[1] / "data/cases/salina-native.json"
ARCHIVE = "SPEI_180Day_2012_2021.zip"
URL = f"https://zenodo.org/api/records/24197933/files/{ARCHIVE}/content"


def read_block(item, size, cache):
    start, count = item["start"], item["bytes"]
    end = start + count - 1
    if not (0 <= start <= end < size and count <= 131072):
        raise ValueError("Unexpected byte range in the manifest")
    if cache:
        with (cache / str(start)).open("rb") as f:
            data = f.read(count + 1)
    else:
        headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity",
                   "User-Agent": "Climate-Hazard-Dataset-Inventory/0.4"}
        with urlopen(Request(URL, headers=headers), timeout=30) as r:
            if r.status != 206 or r.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                raise ValueError("Zenodo did not return the requested range. Stopped before reading the body.")
            data = r.read(count + 1)
    if len(data) != count or hashlib.sha256(data).hexdigest() != item["sha256"]:
        raise ValueError(f"Length or SHA-256 mismatch at archive byte {start}")
    return data


def reconstruct(path, meta, cache):
    """The 2012 NetCDF member is stored uncompressed within the ZIP."""
    offset, length = meta["payloadStartsAt"], meta["payloadBytes"]
    if not (0 < length < 300_000_000 and len(meta["ranges"]) == 10):
        raise ValueError("Unexpected annual member or range count")
    if cache and (cache / ARCHIVE).is_dir():
        cache = cache / ARCHIVE
    path.touch()
    if os.name == "nt":
        subprocess.run(["fsutil", "sparse", "setflag", str(path)], check=True, capture_output=True)
    with path.open("r+b") as f:
        f.truncate(length)
        for item in meta["ranges"]:
            block = read_block(item, meta["providerFileSize"], cache)
            # Copy only bytes inside the annual member. Other blocks verify the ZIP directory.
            start = item["start"] - offset
            lo, hi = max(0, start), min(length, start + len(block))
            if lo < hi:
                f.seek(lo)
                f.write(block[lo-start:hi-start])


def extract(path, meta):
    with netCDF4.Dataset(path) as ds:
        v, time = ds["spei"], ds["time"]
        if (v.dimensions != ("time", "latitude", "longitude") or v.units != "1"
                or not v.long_name.startswith("180-day ") or time.calendar != meta["calendar"]
                or "Local calendar date" not in time.comment):
            raise ValueError("Check the SPEI edition, window, axes and units")
        lat, lon = ds["latitude"][:], ds["longitude"][:]
        y, x = meta["point"]
        i, j = np.argmin(abs(lat-y)), np.argmin(abs(lon-x))
        cell = [float(lat[i]), float(lon[j])]
        if cell != meta["cell"] or max(abs(cell[0]-y), abs(cell[1]-x)) >= 0.125:
            raise ValueError("Unexpected cell for the Salina point")
        dates = netCDF4.num2date(time[:], time.units, time.calendar)
        idx = [k for k, d in enumerate(dates) if d.year == 2012 and d.month == 6]
        dates = [dates[k].strftime("%Y-%m-%d") for k in idx]
        if dates != [f"2012-06-{day:02d}" for day in range(1, 31)]:
            raise ValueError("Expected each local date in June 2012 exactly once")
        values = v[idx, i, j]
        if np.ma.is_masked(values) or not np.isfinite(values).all():
            raise ValueError("Missing local values. No gaps were filled.")
        rows = [[d, float(n)] for d, n in zip(dates, values)]
        if rows != meta["samples"]:
            raise ValueError("Native values differ from the guided case")
        return rows, cell


def main():
    parser = argparse.ArgumentParser(description="Read the Salina SPEI cell from ten verified Zenodo ranges.")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--cache", type=Path, help="Offline directory of byte blocks named by archive offset")
    source.add_argument("--netcdf", type=Path, help="Offline 2012 SPEI-GD v2 180-day NetCDF file")
    parser.add_argument("--output", type=Path, default=Path("salina-spei-180.csv"))
    args = parser.parse_args()
    if netCDF4 is None:
        raise SystemExit("This script needs netCDF4. Run python -m pip install netCDF4.")
    meta = json.loads(MANIFEST.read_bytes())
    if meta["url"] != URL or meta["windowDays"] != 180 or meta["doi"] != "10.5281/zenodo.24197933":
        raise ValueError("Unexpected source for this case")
    print("SPEI-GD v2   |   Salina, Kansas   |   180 days", flush=True)
    print(meta["member"], flush=True)
    if args.netcdf:
        if not args.netcdf.is_file():
            raise ValueError("Select a local NetCDF file")
        rows, (lat, lon) = extract(args.netcdf, meta)
    else:
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "salina.nc"
            reconstruct(path, meta, args.cache)
            rows, (lat, lon) = extract(path, meta)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["local_date", "spei_180_day", "units", "cell_latitude_deg_north",
                     "cell_longitude_deg_east", "source_doi"])
    writer.writerows([d, v, 1, lat, lon, meta["doi"]] for d, v in rows)
    data = out.getvalue().encode("utf-8")
    if args.output.exists():
        if args.output.stat().st_size != len(data) or args.output.read_bytes() != data:
            raise ValueError("Output file differs. Choose a new path with --output.")
    else:
        with args.output.open("xb") as f:
            f.write(data)
    print(f"Grid center   {lat} N, {-lon} W   |   SPEI is dimensionless")
    print(f"{len(rows)}/30 local dates with finite values   |   All match the guided case")
    for label, (day, value) in [("First", rows[0]), ("Last", rows[-1]), ("Minimum", min(rows, key=lambda r: r[1]))]:
        print(f"{label:8} {day}   {value:.3f}")
    print(f"CSV   {args.output}")
    print(f"Xuebang Liu   |   doi:{meta['doi']}   |   CC BY 4.0")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError, AttributeError, HTTPException, subprocess.SubprocessError) as exc:
        raise SystemExit(f"Extraction stopped. {exc}") from exc
