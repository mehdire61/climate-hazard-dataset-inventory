"""Rebuild the Northeast Atlas 14 valid-cell index from NOAA's original ZIP."""
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZipFile

SOURCE = "https://hdsc.nws.noaa.gov/pub/hdsc/data/ne/ne10yr24ha.zip"
SHA256 = "0052ffdb1bbb9e5cfce0bd13372c7b4a61d25b519d79a09076c42a811f6b4cf0"

def main(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA256:
        raise ValueError("Archive differs from the verified NOAA Volume 10 source.")
    with ZipFile(path) as archive, archive.open("ne10yr24ha.asc") as grid:
        header = dict(next(grid).decode().lower().split() for _ in range(6))
        cols, rows = int(header["ncols"]), int(header["nrows"])
        missing = header["nodata_value"].encode()
        valid = []
        for line in grid:
            cells = line.split()
            if len(cells) != cols:
                raise ValueError("Invalid ASCII grid row.")
            # Each pair is a half-open interval of non-NODATA columns in this row.
            runs = []
            for column, cell in enumerate(cells):
                if (cell != missing) != (len(runs) % 2 == 1):
                    runs.append(column)
            if len(runs) % 2:
                runs.append(cols)
            valid.append(runs)
        if len(valid) != rows:
            raise ValueError("Incomplete ASCII grid.")
    index = {"source": SOURCE, "sha256": SHA256, "field": "Volume 10, version 3; 10-year 24-hour precipitation depth",
             "crs": "EPSG:4269", "west": float(header["xllcorner"]), "south": float(header["yllcorner"]),
             "cellDegrees": float(header["cellsize"]), "columns": cols, "rowsNorthToSouth": valid}
    out = Path(__file__).resolve().parents[1] / "data" / "atlas14-ne-footprint.json"
    out.write_bytes((json.dumps(index, separators=(",", ":")) + "\n").encode())

if __name__ == "__main__":
    main(Path(sys.argv[1]))
