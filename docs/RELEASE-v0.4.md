# Climate-Hazard Dataset Inventory v0.4

Version 0.4 retains all 71 records from v0.3 and adds SPEI-GD v2. The catalog now contains 72 records across nine hazard groups. Use the [quick start](../README.md#try-a-guided-case) to try a case or screen your own site.

## What changed

- **Five guided plots.** Inspect Ahr Valley scene counts, The Battery water levels, Buffalo Bayou daily flows, Salina’s 180-day SPEI and Nairobi daily rainfall in **Site check → Guided case studies**. Choose **How to reproduce this plot** for the source steps or **Download plot CSV** for the plotted rows. [Reproduce the grid extracts](development.md#reproduce-the-grid-extracts) separately with Python. The app asks before replacing a checked custom site, even if you have yet to keep a result.

- **Compare kept results.** [Choose any two saved results](../README.md#compare-kept-results) to review their details. Compatible station previews support synchronized plots, differences and CSV download. The Battery case includes both original six-minute series. View the same storm tide relative to two different zeros, then swap the order.

- **Read gaps and flags.** Symbols below each plot distinguish absent observations, reported missing values, failed quality checks, traces and multi-day totals. Inspect the cursor for the original flags. The CSV includes expected slots within regular previews, even if both stations lack a reading. Empty differences stay blank. The app never invents a cadence for irregular observations.

- **Check the station and reference.** For NOAA CO-OPS, a change of product or datum clears the preview. Retrieve the new readings before choosing **Keep observation preview**. The directory has a separate save action. NOAA water levels display to 0.001 m. USGS comparisons show available drainage areas, retain real negative flows and use ft³/s in all three comparison unit labels.

- **Station searches.** The map and station list keep locations whose listed records fall outside the project dates. Results distinguish stations inside or on a boundary, stations outside it within a buffer and stations within a point radius. A provider can return several rows for one station. The location count uses each station ID once. A search with more pages, an error or unknown dates cannot confirm zero matches.
- **Record availability.** USGS checks individual daily mean discharge series. GHCN-Daily searches all dates and checks the selected weather elements locally. NOAA CO-OPS checks the selected product, period and datum. GRDC uses the years in the imported catalogue, and SNOTEL uses listed station operating dates. These are metadata checks. The station CSV and JSON include the date check for each listed location. Verify actual readings and gaps separately.

- **Drought and storage.** Choose daily mean discharge, actual evapotranspiration, regional terrestrial water-storage anomaly or the Standardized Precipitation Evapotranspiration Index (SPEI). For SPEI-GD v2, choose a 5-, 30-, 90-, 180- or 360-day window. The [1982–2025 archive](https://zenodo.org/records/24197933) is separate from restricted v1. [Checks at two U.S. grid cells](evidence/spei/v2-early-1982.json) found missing values for some windows in early 1982. Verify the fitting reference and local coverage before comparing index values.
- **Rainfall.** The daily MRMS request starts on Pass 1. Pass 2 arrives later and can include more gauge reports. For a retrospective study, look for Pass 2 and verify the available files. Choose one 24-hour total per day at a consistent end time. For [NLDAS-2 Rainf](https://docserver.gesdisc.eosdis.nasa.gov/public/project/hydrology/NLDAS2_README.pdf#page=22), sum 24 valid, non-overlapping hourly amounts ending at 01 through 23 UTC and 00 UTC the following day for a UTC calendar day.
- **Streamflow.** The ratio divides USGS total drainage area by unbuffered polygon area. The station’s contributing area appears separately where reported. Areas are shown in mi² and km². Check the actual flow paths and regulation before transferring a record or estimating local runoff.
- **Satellite floods.** Results group files by acquisition and flag missing companion layers. Check the time relative to the flood peak, the native pixel, exclusions and reference water. A listed tile can have no data at the project point.
- **Coastal water levels.** The Battery example shows the [1983–2001 tidal datum epoch](https://tidesandcurrents.noaa.gov/benchmarks/8518750.html). New tidal summaries retain an epoch when NOAA reports it for the matching station and lists the chosen datum. A station-specific offset can change with the epoch.
- **Shared inputs.** Comparisons and kept results identify documented dependencies by edition. A missing relationship leaves independence unresolved. The Nairobi case shows how CHIRPS v3 Final SAT and RNL distribute the same rainfall total over 1–5 June 2020. It compares catalog methods without measuring rainfall at the site.

## Opening a v0.3 project

1. Keep the original file. In v0.4, choose **Site check** → **Share or reopen a project** → **Open project file** and select the project JSON.
2. Review the dates, footprint, hazard and measurement. The app screens the inputs again, so automatic selections can change. **Kept results** preserves historical summaries and distinguishes saved shared-input guidance from current guidance when they differ.
3. Check the boundary note. For a USGS hydrologic unit (HUC), the app uses the saved polygon and reconstructs available metadata from the project. It checks the identifier and geometry against a known fingerprint or a fresh provider lookup where possible. Other saved attributes remain as reported. A compact HUC link can require USGS access.
4. Choose **Save reopenable project** or **Download project file** and use a new filename. Use v0.4 to reopen it. Version 0.3 can drop new measurement choices and cannot open projects selecting SPEI-GD v2.

New projects can keep the selected station preview, including flags, for offline comparison. The app checks the saved readings against the summary and a SHA-256 checksum when reopening. Store the original provider response and provenance separately. Links and recent projects retain inputs only.

If the browser does not provide SHA-256, the app explains when only a summary was kept. Use HTTPS or the [local preview](../README.md) on localhost and retrieve the readings again. To reopen a project that already contains readings, use the original file in a context that can check the checksum.

Older summaries remain readable. Where the original response checksum and metadata match a bundled example, the comparison identifies readings drawn from that example. Otherwise retrieve the preview and keep it again to plot it. A new retrieval may reflect provider revisions. The [screening evidence JSON](../README.md#save-or-share-a-project) records the screening for review and cannot reopen a project.

### If a project is too large to save

The limit is **8 MiB of compact UTF-8 JSON**. Older formatted area files up to 16 MiB can open if their compact content fits. Added guidance can push a previously valid project over the save limit.

Keep the original and leave unsaved results open. In **Kept results**, use **Remove** only for items already preserved in another project file. Save the smaller project under a new name and verify it in a second tab. Reopen the original for each remaining subset. Keep every file needed to reconstruct the review.

## Sources and reuse

The [original code and catalog prose](../README.md#sources-attribution-and-corrections) have separate licenses. Provider data, maps, boundaries and libraries retain their own terms. Version 0.4 uses the [same global basin edition](../data/global-basin-edition.json) as v0.3. The [basin notice](../basins/v1/NOTICE.txt) separates the GRDC acknowledgment from the Inventory’s BasinATLAS credits. The notice and project exports credit Bernhard Lehner, Simon Linke and Michele Thieme for the [HydroATLAS v1.0 deposit](https://doi.org/10.6084/m9.figshare.9890531), describe the modifications and link to the component terms and warranty disclaimer. Check the terms for the specific geometry and fields before redistribution.
