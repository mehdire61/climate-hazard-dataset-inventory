# Climate-Hazard Dataset Inventory v0.4

Find historical climate and water datasets for a site or watershed. Compare what they measure, when and where they apply, which inputs they share and how to obtain them. Version 0.4 includes **72 records in nine overlapping hazard groups** and 321 linked evidence entries.

[Open the public inventory](https://mehdire61.github.io/climate-hazard-dataset-inventory/) · [Run this version locally](#run-this-version-locally) · [What changed and how to open v0.3 projects](docs/RELEASE-v0.4.md)

Mehdi Rezaeianzadeh created and maintains the inventory. Public links open the version on GitHub Pages. Check the version in the page header. [Browse the dataset directory](https://mehdire61.github.io/climate-hazard-dataset-inventory/datasets/) · [Sitemap](https://mehdire61.github.io/climate-hazard-dataset-inventory/sitemap.xml)

## Try a guided case

In **Site check**, expand **Guided case studies** and choose a case. Use **Show interpretation** or **Download case JSON** without changing your project. Save your work before choosing **Open case project**, which replaces your current site. Review the example in **Kept results**. All four cases work offline.

To share a preview, append the case fragment to the address of a v0.4 page the recipient can reach.

| Case | What to check | URL fragment |
| --- | --- | --- |
| Ahr Valley, Germany | Which satellite files describe the same acquisition during the July 2021 flood? | `#site-check?case=ahr` |
| The Battery, New York | Why does the same storm tide have two reported heights? | `#site-check?case=battery` |
| Salina, Kansas | How far back does a 180-day drought index for June 2012 reach? | `#site-check?case=salina` |
| Nairobi, Kenya | Why can two daily rainfall products agree on a five-day total but differ by day? | `#site-check?case=nairobi` |

## Screen a site

1. In **Site check**, set the dates and choose a point, a named boundary or a polygon you upload. Select **Check site**.
2. Choose a hazard and, where available, the measurement you need. The shortlist explains which datasets may fit and what you still need to verify.
3. Inspect a station series or provider file. Check units, time intervals, missing values, quality flags and any vertical datum. A catalog match alone cannot confirm valid observations at your site.
4. Choose **Keep this result** to record a summary, source links, footprint and optional note. Save the project before leaving the page.

For U.S. watersheds, the app offers USGS hydrologic units from HUC2 through HUC12. The global picker includes 520 GRDC major basins and BasinATLAS level 5 and 6 polygons. A unit containing your site can differ from the drainage area upstream of a gauge. For an outlet-specific study, obtain a delineation from StreamStats or NLDI and upload the polygon. Large, detailed basins can take longer on their initial screening. [Basin editions and acknowledgments](basins/v1/NOTICE.txt)

**Read station counts in two steps.** First, check how many distinct station locations fall in the boundary, outside it within the buffer, or in the point radius. Then check which listed records overlap your dates for the selected measurement. A station can appear on the map even when none of its listed periods overlap. A matching period can still have missing days. Review the observations and quality flags before using the data.

For USGS streamflow, the directory covers stations with a listed daily mean discharge series. A gauge can report continuous readings after its listed daily series ends. Use **Continuous flow, stage and annual peaks at USGS** to inspect those products separately.

Compare the unbuffered polygon with the station’s total drainage area. The app also shows the contributing area when USGS supplies it. The two station areas can differ. Check upstream inflows, storage, diversions and tidal effects before applying a gauge record to a project. [How to interpret the measurements](docs/RELEASE-v0.4.md#what-changed)

## Browse and compare

In **Inventory**, search and filter records or compare two to four editions by measurement, scale, shared inputs and terms. If two products use the same gauges or model inputs, agreement may reflect that common source. An unverified relationship leaves independence unresolved.

- [Open the GHCN-Daily record](https://mehdire61.github.io/climate-hazard-dataset-inventory/#inventory?record=ghcn_daily)
- [Compare CHIRPS, IMERG and GPCC](https://mehdire61.github.io/climate-hazard-dataset-inventory/#inventory?compare=chirps_v3_daily_rnl,gpm_imerg_final_v07b,gpcc_monthly_v2025)
- [Compare ERA5 and ERA5-Land water-balance fields](https://mehdire61.github.io/climate-hazard-dataset-inventory/#inventory?compare=era5_single_level_water_balance,era5_land_water_balance)

## Save or share a project

To reopen a check, use **Save reopenable project** under **Kept results** or **Download project file** under **Share or reopen a project**. In **Site check**, use **Share or reopen a project** → **Open project file** to load the saved JSON. Keep the original when moving between versions.

| File or link | What it contains |
| --- | --- |
| `inventory-project.json` | Reopenable inputs and the summaries you kept, including notes, source links, original footprints and saved shared-input guidance. Station results contain summary statistics and flag information. |
| **Export screening evidence (JSON)** | A separate audit record of the current screening, rules, sources, kept summaries and any active observation preview. The project reader accepts only project files. |
| Station downloads | Save the original provider response or available CSV separately for individual readings. Use **Download sources and request details** to retain provenance. Check the file units, which can differ from the displayed units. |
| **Download screening brief (HTML)** | A standalone, printable report with screening results, kept summaries and shared inputs. |
| **Download screening results (CSV)** | One row per screened product, plus rows for kept products outside the current selection. Some cells contain structured JSON. |
| **Create project link** | Screening inputs only. A local preview link works only where that preview is reachable. |

Review coordinates, boundaries and notes before sharing. [Project size limits and migration guidance](docs/RELEASE-v0.4.md#opening-a-v03-project)

Saved projects can contain a complete boundary. Check [the source terms for that layer](basins/v1/NOTICE.txt) before redistributing polygons, project files or copies of the app. The code and catalog licenses cover only the original work identified below.

## Run this version locally

Keep the whole checkout or extracted folder together. Open `index.html` directly or run `python preview.py` with Python 3.10+ for a local preview. On Windows with Python installed, double-click **Start preview.cmd**. The catalog, saved examples and bundled boundaries work offline. Live station checks, provider archives, USGS boundary lookups and optional map detail use the network.

For the full local checks, use Python 3.11+ and Node.js 22+. The development guide includes focused tests, a comparison of hand-authored HTML, and instructions for verifying a handoff ZIP. [Development checks](docs/development.md)

```sh
python scripts/check_basin_assets.py
python build.py
python -B -m unittest discover -s tests -p "*_test.py"
node --test "tests/*.test.cjs"
```

The repository includes sample-file inspections for [SNOTEL](docs/evidence/snotel/receipts.json), [SNODAS](docs/evidence/snodas/receipt.json), [JRC flood depths](docs/evidence/jrc-flood/receipt.json), [GLEAM](docs/evidence/gleam/receipt.json) and [SPEI-GD v2](docs/evidence/spei/v2-sample.json). The [archived v0.3 verification guide](docs/verification-v0.3.html) describes the earlier build.

## Sources, attribution and corrections

The original code is licensed under MIT. Retain the copyright and license notice with copies or substantial portions of the software. [MIT license](LICENSE)

The original catalog prose is licensed under CC BY 4.0. Credit **Mehdi Rezaeianzadeh, Climate-Hazard Dataset Inventory**, link to the source and license, and indicate any changes when sharing or adapting the text. Project JSON and printable briefs carry this attribution. [Original catalog](https://mehdire61.github.io/climate-hazard-dataset-inventory/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Each provider sets the terms for its datasets and linked files. Bundled libraries, map tiles, basin geometry, station extracts and upstream text retain their source terms. The reference map uses OpenFreeMap, OpenMapTiles and OpenStreetMap contributors. Simplified lake outlines come from Natural Earth (public domain) and HydroLAKES v1.0 ([Messager et al., 2016](https://doi.org/10.1038/ncomms13603), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). [Map credits](docs/BASEMAP.md) · [Map data license](data/offline-basemap-LICENSE.txt) · [Monitored lake sources](data/monitored-lake-outlines.json) · [Basin notices](basins/v1/NOTICE.txt) · [Bundled libraries](vendor/)

For a correction, include the product ID, the field in question and a link to supporting provider evidence. [Report a dataset correction](https://github.com/mehdire61/climate-hazard-dataset-inventory/issues/new?template=dataset-correction.yml)
