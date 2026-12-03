"""Prepare the local Turf 7.4.0 browser bundle from the published turf.min.js.

Download the upstream artifact identified in vendor/manifest.json, then run
python scripts/prepare_turf_vendor.py PATH_TO_UPSTREAM vendor/turf.min.js
"""
import argparse
from hashlib import sha256
from pathlib import Path


UPSTREAM_SHA256 = "5db5dda50210fa0f25394672383ba4a2e6fcde3c9e95ae0e21d62d327fc66d05"
PACKAGED_SHA256 = "82d3deb5a5028ed5944f4f4ea70e9c72e5c2bd42819c68b3319b561ff935b519"
# Each range ends immediately before the next retained declaration or export.
OMISSIONS = (
    ("kinks helper", b"function $a(", b"function tu(",
     "ea7bd40e3a069199e8c1da59f91ba6ca7856ec5f02dba1b47f2b387609ce9be2"),
    ("booleanConcave", b",t.booleanConcave=function(", b",t.booleanContains=",
     "2a321df69ad40d8de4db532c5968ad998ea9b257ed34c1f2cbcabf8bb551d41d"),
    ("kinks", b",t.kinks=function(", b",t.length=tu,",
     "8229194714f64091ce8cd229f1040f2c0ccee9a85de9ad62219155861104778c"),
)


def prepare(upstream):
    if sha256(upstream).hexdigest() != UPSTREAM_SHA256:
        raise ValueError("Expected the published @turf/turf 7.4.0 turf.min.js.")
    result = upstream
    for name, first, following, expected in OMISSIONS:
        if result.count(first) != 1 or result.count(following) != 1:
            raise ValueError(f"Expected unique Turf boundaries for {name}.")
        start = result.index(first)
        end = result.index(following, start)
        if sha256(result[start:end]).hexdigest() != expected:
            raise ValueError(f"Unexpected source bytes for {name}.")
        result = result[:start] + result[end:]
    if sha256(result).hexdigest() != PACKAGED_SHA256:
        raise ValueError("Prepared Turf bundle differs from the pinned release.")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.upstream.resolve() == args.output.resolve():
        parser.error("Choose an output file separate from the upstream input.")
    try:
        packaged = prepare(args.upstream.read_bytes())
    except ValueError as error:
        parser.error(str(error))
    args.output.write_bytes(packaged)
