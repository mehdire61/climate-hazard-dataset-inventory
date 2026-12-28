# Development checks

Run these commands from a Git checkout, at the repository root. The build and unit checks use Python 3.11+ and Node.js 22+.

## While editing

Choose the test that exercises the behavior you changed.

| Change | Focused check |
| --- | --- |
| USGS hydrologic unit lookup or geometry selection | `node --test tests/wbd.test.cjs` |
| Land, lake or country coverage | `node --test tests/area-screening.test.cjs tests/global-basins.test.cjs` |
| Bundled lake outlines, islands and uploaded boundaries | `node --test tests/lake-altimetry.test.cjs tests/geometry.test.cjs tests/practitioner-screening.test.cjs` |
| NOAA CO-OPS station searches and retries | `node --test tests/coops-ui-state.test.cjs tests/providers.test.cjs` |
| Saved projects, size limits and shared-input history | `node --test tests/project-state.test.cjs tests/kept-results.test.cjs` |
| Guided case evidence and interpretation | `node --test tests/guided-cases.test.cjs` |
| Measurement choices and catalog interpretation | `node --test tests/shortlist.test.cjs tests/catalog-interpretation.test.cjs` |
| Flood scene metadata and companion layers | `node --test tests/stac-access.test.cjs` |
| Rebuilding deferred assets | `python -B -m unittest discover -s tests -p "build_test.py" -k deferred_reference` |

For a change to a visible control, exercise it in the built page and run the corresponding browser suite. The HUC unit suite checks provider queries and geometry handling. The availability browser suite also exercises **Check site**, pending boundaries and retries.

Review the tracked source changes and the authored HTML separately. These commands compare the working tree with the last commit.

```sh
git diff HEAD -- . ":(exclude)index.html" ":(exclude)data/on-demand/**"
python -B scripts/review_page_shell.py HEAD
git diff --stat HEAD -- index.html data/on-demand
```

The shell comparison preserves HTML markup, inline code and styles authored in the page. It removes the bodies that the builder fills from other files. To compare two committed revisions, pass both revisions to each command, for example `python -B scripts/review_page_shell.py HEAD~1 HEAD`.

## Before integration

After changing embedded sources, run the [build and unit checks](../README.md#run-this-version-locally). Review changes to the generated page, deferred assets, dataset pages and sitemap. Repeat the build on the resulting commit and check for unexpected changes.

```sh
git diff --exit-code -- index.html data/on-demand datasets sitemap.xml
git status --short -- data/on-demand datasets sitemap.xml
```

The [validation workflow](../.github/workflows/ci.yml) runs separate build and Chromium jobs on public repositories. Review both results for the same commit. To run the browser checks locally, use the workflow’s version of `playwright-core` and matching Chromium. Start `python -m http.server 8765 --bind 127.0.0.1` in the repository root, then run these commands from a second terminal with `playwright-core` available to Node.

```sh
node tests/inventory-browser.cjs http://127.0.0.1:8765/ chromium
node tests/global-basin-browser.cjs http://127.0.0.1:8765/ chromium
node tests/measurement-browser.cjs http://127.0.0.1:8765/ chromium search
node tests/availability-browser.cjs http://127.0.0.1:8765/ chromium
node tests/practitioner-browser.cjs http://127.0.0.1:8765/ chromium
node tests/reading-browser.cjs http://127.0.0.1:8765/ chromium
node tests/project-map-browser.cjs http://127.0.0.1:8765/ chromium
```

The reading checks exercise all measurement choices, phone shortcuts, project date corrections, recurring gaps, keyboard focus in short and tall dialogs, and fidelity to all 72 catalog records. The project map checks use local assets. The [maintenance review](RELEASE-v0.4.2.md) links the dated provider evidence, including the scope of the file-time and grid checks.

The inventory suite also covers flood scene metadata, gauge and polygon areas, and project handoffs. To check [v0.4 migration](RELEASE-v0.4.md#opening-a-v03-project), open a copy of a v0.3 project. Compare its kept summaries and recorded guidance with the original, then save to a new filename and reopen. Check the current shortlist separately. A successful test run establishes software behavior within the tested cases. Assess provider coverage and scientific suitability separately.

## Verify the guided cases

The [guide](../data/cases/guide.json) and five project JSON files are embedded at build time. Each project retains its original build, retrieval dates, summaries and source references. Reopening refreshes the catalog screening. Review any changes to kept evidence separately from changes to the current catalog.

The Ahr, Battery and Salina projects were captured on `v0.4-75d491e7c0c2fea5`, Nairobi on `v0.4-93ba4a02d8fc0020`. Preserve these identifiers and the original NOAA documentation URL in the Battery project. The guide supplies dated [NOAA station context](https://tidesandcurrents.noaa.gov/benchmarks/8518750.html) separately for matching Battery responses. A new save records the running build.

The practitioner browser suite opens the guide, disconnects the network, checks all five projects and verifies that cancelling a replacement preserves existing work. To check a cold offline start, disconnect first, open the local `index.html` and choose **Guided case studies**.

- **Ahr.** The [saved scene](../data/cases/ahr.json) includes a STAC request. For each of the 27 records returned at capture, count links for the six keys in `profiles.cems_gfm.assetKeys` in [access.json](../data/access.json). Counting distinct URLs yields 136 files across 162 links. All 27 scenes use one reference-water URL. Other provider layers are outside this count. The chart counts scene IDs. To check passes, use the orbitCheck search URL in [the native sample](../data/cases/ahr-native.json). The [Copernicus Data Space STAC](https://documentation.dataspace.copernicus.eu/APIs/STAC.html) search covers Sentinel-1 GRD products over the tile bounds. Match each GFM timestamp to the unique GRD start in the same UTC second. All 27 matches are IW products. Grouping by platform and absolute orbit gives 11 passes. Adjacent [Sentinel-1 slices](https://sentiwiki.copernicus.eu/web/s1-products) on these passes start 25 seconds apart. The common 300 km square output tile cannot establish valid coverage at the selected point.
- **The Battery.** The [two summaries](../data/cases/battery.json) carry the request URLs, response hashes and peak timestamps. Compare all 480 six-minute pairs. The [Sandy report, Table 1b](https://tidesandcurrents.noaa.gov/publications/Hurricane_Sandy_2012_Water_Level_and_Meteorological_Data_Report.pdf#page=11) and saved readings give 4.284 m MLLW at 01:24 UTC on 30 October 2012, or 3.501 m MSL. The [separate high/low product](https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=high_low&application=climate_inventory_review&begin_date=20121029+00%3A00&end_date=20121030+23%3A54&datum=MLLW&station=8518750&time_zone=gmt&units=metric&format=json) lists 4.280 m MLLW at 01:12 UTC. Keep the product, instant and datum together.
- **Houston.** The [Harvey project](../data/cases/houston.json) retains the screening HUC12 shape and six USGS daily means. Verify the original WBD and observation hashes. Keep 25 August empty and the estimated and revised qualifiers on 26–28 August. Its saved inputs were captured on `v0.4-d76e7d32ec09ab23`.
- **Salina.** Count the target day and 179 previous days for the [saved 180-day request](../data/cases/salina.json). The windows ending 1 and 30 June 2012 begin 5 December 2011 and 3 January 2012. The separate 30-day sample in the catalog addresses a different time and location.
- **Nairobi.** The [comparison](../data/cases/nairobi.json) records both editions and the shared five-day input. Check the [producer’s daily method](https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/readme.txt) before drawing conclusions from agreement.

### Reproduce the grid extracts

Choose **Site check → Guided case studies**. All five previews use bundled evidence. Use **Download plot CSV** to inspect the plotted rows. The original Salina and Nairobi projects retain their catalog checks. The plots add point samples that were extracted separately. Opening a project for another location does not run these extractions.

Extract the application ZIP and open a terminal in Climate_Inventory. With Python 3 and netCDF4 installed, the following optional checks request only the byte ranges needed for the saved cells. They compare the downloaded bytes with the recorded SHA-256 hashes. If a source changes, investigate before refreshing the sample.

    python scripts/extract_salina.py
    python scripts/check-nairobi.py

- **Salina.** Xuebang Liu, [SPEI-GD v2](https://doi.org/10.5281/zenodo.24197933), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [sample](../data/cases/salina-native.json) extracts the existing 180-day dimensionless index for the cell around 38.83° N, 97.61° W. The script writes salina-spei-180.csv using local dates and no interpolation. It can use --netcdf with the extracted 2012 member. The 1.25 MB range check does not verify the entire ZIP or recompute the index. The fitting period remains unspecified.
- **Nairobi.** UCSB Climate Hazards Center, [CHIRPS v3 Final](https://www.chc.ucsb.edu/data/chirps3), [data DOI](https://doi.org/10.15780/G2JQ0P). See the [sample and attribution](../data/cases/nairobi-native.json) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). About 9.83 MB across three files verifies two sets of daily values and one five-day amount. Read the native cell containing 1.286° S, 36.817° E. Each daily sum differs from the original five-day amount by less than 0.000001 mm. Rounding to 7.69 mm for display preserves the distinction between a shared total and different daily timing.
- **Ahr Valley.** The [GFM sample](../data/cases/ahr-native.json) holds UTC acquisition times and scene IDs from Copernicus Emergency Management Service. The chart counts the saved search results. It makes no claim about water detected at the point.

Both grid commands use [grid_http.py](../scripts/grid_http.py). Reads are paced and limited to three attempts per range for transient errors. A requested wait longer than 60 seconds stops the command. Unexpected ranges, lengths or hashes stop the check without accepting the changed bytes. Run `python -B -m unittest discover -s tests -p "grid_scripts_test.py"` for offline tests.

## Check station and rainfall metadata

- For GHCN-Daily, separate completed paging from coverage. In a screening export, `providerSearchComplete` describes the provider result and `paginationComplete` describes paging. An empty final box leaves `metadataScreening.complete` false. Retain listed matches from other boxes. Capped parent samples count toward `searchedRecordsTotal` only. Check `emptyTilesTotal`, `searchTilesTotal` and the batch history before interpreting a zero. The optional [NOAA station file](https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt) supplies coordinates without element periods. Its source, retrieval time and SHA-256 when available travel with each location.
- For USGS 00060/00003, the kept keys `Highest quantified value`, `Peak observation time` and `Peak flags` refer to the highest available daily mean in the preview, its USGS date and the flags for that date. In ties, use the first date and its flags. Keep these keys and `Tied maximum` stable for reopening saved series. Use `displayObservationFacts` to render statistic-specific labels. Preserve the USGS date across browser time zones.
- Check the [computation period and UTC bounds](https://api.waterdata.usgs.gov/ogcapi/v1/collections/time-series-metadata/schema?f=html) separately. At USGS-16643100, 00060/00003 returned both daily and water-year metadata. Use only daily periods where specified. USGS [daily observations carry local dates](https://water.code-pages.usgs.gov/dataretrieval/reference/read_waterdata_latest_daily.html). For daily midnight boundaries and the published [standard offsets](https://api.waterdata.usgs.gov/ogcapi/v1/collections/time-zone-codes?f=html) from −12 to +12 hours, an afternoon UTC timestamp corresponds to the next local date. Leave noon UTC and times off the half-hour unresolved. The series JSON retains the original bounds as `sourceStart` and `sourceEnd`. Check the daily service directly because metadata can lag. For [USGS-16855000](https://api.waterdata.usgs.gov/ogcapi/v1/collections/daily/items?f=json&monitoring_location_id=USGS-16855000&parameter_code=00060&statistic_id=00003&time=1970-09-29%2F1970-09-29), the 28 September 1970 14:00 UTC endpoint corresponds to the 29 September daily mean.
- Preserve USGS `drainage_area` and `contributing_drainage_area` separately in square miles. A missing contributing area stays unknown. Multiply the unrounded value by 2.589988110336 for km². For example, [Buffalo Bayou](https://waterdata.usgs.gov/monitoring-location/USGS-08074000/) reports 336 mi² for both fields, while [James River at New Rockford](https://waterdata.usgs.gov/monitoring-location/USGS-06468000/) reports 714 and 279 mi² respectively.
- Check the MRMS variable and the actual archive together. [NOAA’s v12.2 table](https://www.nssl.noaa.gov/projects/mrms/operational/tables.php) lists nominal latencies of 20 and 60 minutes for the two MultiSensor passes. [Earlier versions differed](https://inside.nssl.noaa.gov/mrms/build_timeline/). These timings cannot establish how many gauges contributed to a given grid cell.
- For a UTC day, a backward hourly accumulation includes the hour ending at the following midnight. Compare [NLDAS-2 forcing conventions](https://docserver.gesdisc.eosdis.nasa.gov/public/project/hydrology/NLDAS2_README.pdf#page=22) with each field’s request and its time bounds. Instantaneous fields and running accumulations require different handling.

## Recheck the v0.4.2 candidate

- Compare the [GFED5.1 archive receipts](evidence/access/science/gfed5-archive-review.json) with the [fixed record](https://zenodo.org/records/16794692). The 26, 312 and 21 NetCDF members in the monthly, daily and ecosystem archives exclude macOS metadata. A listed filename does not establish which variables it contains. Compare the stored fields and units after verifying the member digest.

- Inspect [the MRMS sample receipts](evidence/access/mrms-headers.json) for domain, product, time, grid increments and GRIB2 parameter codes. A first file or observed grid spacing cannot establish archive completeness or effective resolution.
- Match the [NRCS response hashes](evidence/snotel/receipts.json) to the uncompressed responses and compare dates on both the station and daily WTEQ records. Keep the station check open where either interval permits a check. Verify the dated provider values separately.
- The [Key West fixture](../tests/fixtures/coops/key-west-msl-2017-03-01.json) is the original [NOAA six-minute MSL response](https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=water_level&application=climate_inventory_review&begin_date=20170301+00%3A00&end_date=20170301+23%3A54&datum=MSL&station=8724580&time_zone=gmt&units=metric&format=json) captured 26 December 2026. SHA-256 `40824d61f96c57559aac36605f341944adfe9fd6d837e09e322f45ce0440420c`. A fresh provider response can change. Compare the status, product and [flag definition](https://api.tidesandcurrents.noaa.gov/api/prod/responseHelp.html) before replacing the fixture.
- Run `node --test tests/access.test.cjs tests/observation-status.test.cjs tests/science-requests.test.cjs tests/catalog-interpretation.test.cjs tests/provider-requests.test.cjs`. Run the complete integration checks above to include the saved steps, comparison, exported brief and USGS peak links.

## Package a handoff

Use the checkout and its local preview for routine reviews. Create a ZIP when a recipient needs an archive or a check needs to exercise the packaged form. From the exact tested commit, choose a new output filename.

```sh
git archive --format=zip --prefix=Climate_Inventory/ --output=../inventory-handoff.zip HEAD
python -B scripts/verify_handoff.py ../inventory-handoff.zip HEAD
```

The verifier reads the completed archive, checks its commit and file list, and compares the contents of every file with the corresponding Git blob. It also accepts a ZIP produced by `git archive` without a directory prefix. For an offline handoff check, open the extracted `Climate_Inventory/index.html`. For a subpath check, run `python -m http.server 8000 --bind 127.0.0.1` from the extraction parent and open `http://127.0.0.1:8000/Climate_Inventory/#site-check`.
