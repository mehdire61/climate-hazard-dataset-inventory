# Climate-Hazard Dataset Inventory v0.4 development

Find historical climate and water datasets for a project location, period and measurement. This v0.4 branch contains **72 records in nine overlapping hazard groups** and 321 linked evidence entries. Each record describes what the product measures, its coverage, its limitations and how to obtain it. The public v0.3 release is the baseline for the practitioner trial. [Open the public inventory](https://mehdire61.github.io/climate-hazard-dataset-inventory/)

Mehdi Rezaeianzadeh created and maintains the inventory. The dataset directory lists the original providers and gives each catalog record a public page you can find and share. [Browse the dataset directory](https://mehdire61.github.io/climate-hazard-dataset-inventory/datasets/) · [Sitemap](https://mehdire61.github.io/climate-hazard-dataset-inventory/sitemap.xml)

## Screen a site

1. Choose **Site check**, enter project dates and select a point, a named boundary or a polygon you upload.
2. Choose a hazard. Precipitation, temperature, flood and coast, snow, and drought also offer a measurement chooser. The shortlist explains why each product fits and which coverage questions remain.
3. Inspect a station series or a provider file where available. Check units, dates, gaps, quality flags and any vertical datum before using the data. A matching catalog footprint alone establishes geographic eligibility.
4. Choose **Keep this result** to preserve what you checked, with its source, geographic footprint and an optional analyst note. Kept results identify documented shared inputs and repeated station observations.

For U.S. watersheds, the app offers USGS hydrologic units from HUC2 through HUC12. The global picker includes 520 GRDC major basins and BasinATLAS level 5 and 6 polygons. A unit containing your site can differ from the drainage area upstream of a gauge. For an outlet-specific study, obtain a delineation from StreamStats or NLDI and upload the polygon. Large, detailed basins can take longer on their initial screening. [Basin editions and acknowledgments](basins/v1/NOTICE.txt)

## Browse, compare and hand off

In **Inventory**, search and filter records, or compare two to four editions by measurement, scale, source dependence and terms. Public links open the version published on GitHub Pages.

- [Open the GHCN-Daily record](https://mehdire61.github.io/climate-hazard-dataset-inventory/#inventory?record=ghcn_daily)
- [Compare CHIRPS, IMERG and GPCC](https://mehdire61.github.io/climate-hazard-dataset-inventory/#inventory?compare=chirps_v3_daily_rnl,gpm_imerg_final_v07b,gpcc_monthly_v2025)
- [Compare ERA5 and ERA5-Land water-balance fields](https://mehdire61.github.io/climate-hazard-dataset-inventory/#inventory?compare=era5_single_level_water_balance,era5_land_water_balance)

| Handoff | What travels with it |
| --- | --- |
| Save reopenable project | Open this JSON file in Site Check to inspect historical observations, flags, source links, dates, footprints and the shared-input guidance saved with the project offline. |
| Export screening evidence (JSON) | A machine-readable account of the current screening, its rules, provider sources and kept results. |
| Printable HTML brief | A standalone, readable account of the project, screening results, kept evidence and shared inputs. |
| Screening CSV | One row per screened product in the applied hazard, with structured audit data embedded as JSON. Extra rows carry kept results from outside that selection. A boundary acknowledgment can repeat across rows. |
| Project link | The screening inputs. Send the project JSON to share kept observations and analyst notes. |

## Run this version locally

Keep the whole checkout or extracted folder together. On Windows, double-click **Start preview.cmd**. On other systems with Python 3.10 or later, run `python preview.py` from this directory. You can also open `index.html` directly. The catalog, saved examples and bundled boundaries work offline. Live station checks, provider archives and optional online map detail use the network.

For the full local checks, use Python 3.11+ and Node.js 22+. The development guide includes focused tests, a comparison of hand-authored HTML, and instructions for verifying a handoff ZIP. [Development checks](docs/development.md)

```sh
python scripts/check_basin_assets.py
python build.py
python -B -m unittest discover -s tests -p "*_test.py"
node --test "tests/*.test.cjs"
```

The repository includes sample-file inspections for [SNOTEL](docs/evidence/snotel/receipts.json), [SNODAS](docs/evidence/snodas/receipt.json), [JRC flood depths](docs/evidence/jrc-flood/receipt.json) and [GLEAM](docs/evidence/gleam/receipt.json). The November 25 review guide records the checks and limits of that earlier build. [Archived verification guide](docs/verification-v0.3.html)

## Sources, attribution and corrections

The original code is licensed under MIT. Retain the copyright and license notice with copies or substantial portions of the software. [MIT license](LICENSE)

The original catalog prose is licensed under CC BY 4.0. Credit **Mehdi Rezaeianzadeh, Climate-Hazard Dataset Inventory**, link to the source and license, and indicate any changes when sharing or adapting the text. Project JSON and printable briefs carry this attribution. [Original catalog](https://mehdire61.github.io/climate-hazard-dataset-inventory/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Each provider sets the terms for its datasets and linked files. Bundled libraries, map tiles, basin geometry, station extracts and upstream text retain their source terms. The reference map uses OpenFreeMap, OpenMapTiles and OpenStreetMap contributors. The monitored lake outlines credit HydroLAKES v1.0, Messager et al. (2016), under CC BY 4.0. [Map credits](docs/BASEMAP.md) · [Map data license](data/offline-basemap-LICENSE.txt) · [Monitored lake sources](data/monitored-lake-outlines.json) · [Basin notices](basins/v1/NOTICE.txt) · [Bundled libraries](vendor/)

For a correction, include the product ID, the field in question and a link to supporting provider evidence. [Report a dataset correction](https://github.com/mehdire61/climate-hazard-dataset-inventory/issues/new?template=dataset-correction.yml)
