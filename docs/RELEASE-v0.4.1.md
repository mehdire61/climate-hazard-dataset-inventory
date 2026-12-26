# Climate-Hazard Dataset Inventory v0.4.1

This maintenance update keeps the v0.4 catalog, screening weights, basin edition and saved project format. The build identifier in a new export distinguishes the running app from earlier copies of the catalog.

## Decisions affected

- **Finding a weather station.** An empty NOAA search can miss reporting stations. Recheck a previous exclusion with the NOAA location file or a known station ID. A location alone establishes neither a weather element nor its dates. Results from populated search boxes remain available even if other boxes are empty.
- **Comparing reporting.** Review the dates beside each count. No reply, an empty reply or unrelated elements leave the count unresolved. A failed repeat check clears an older count. A delayed availability check cannot overwrite a newer manual search. A multi-day trace retains its NOAA flag and stays separate from daily amounts.
- **Using discharge.** USGS previews show the highest reported daily mean, its date and flags, and gaps in the preview. A daily mean cannot establish an instantaneous flood peak. Compare the gauge drainage area with the unbuffered polygon to understand scale. Check flow paths and regulation before drawing conclusions about local runoff.
- **Checking station periods.** The USGS directory excludes explicitly non-daily series even when the parameter and statistic match. It interprets daily series boundaries on the station calendar and preserves the source timestamps in the station JSON. If an earlier Pacific search excluded a station by one day, repeat the search and check the daily observations.
- **Reading water levels.** The Battery plot identifies the six-minute and high/low products and their different peak times. The original station readings, flags and conversions are unchanged.
- **Screening areas near complex lakes.** Validating the bundled Balbina Reservoir outline can take longer on slower devices. The app now completes the topology check without dropping islands or interrupting the shortlist because of elapsed time. Upload limits are unchanged.
- **Screening large areas for design rainfall.** State checks skip polygon parts that cannot intersect a state. A positive-area intersection is still required. Parts outside the state still count when determining whether coverage is partial.

## Soil moisture archive check

The [COMBINED v09.2 catalog record](https://catalogue.ceda.ac.uk/uuid/d4e66299f5054129b8076fb7502949e1/) ends on 31 December 2024. Section 3.2 of the [ESA CCI user guide](https://zenodo.org/records/19565425) says 2023 in the text. Table 1 says 2024 and lists 16,864 days. On 26 December 2026, the 47 [CEDA annual directories](https://data.ceda.ac.uk/neodc/esacci/soil_moisture/data/daily_files/COMBINED/v09.2/) listed one distinct daily filename for each of the 16,863 calendar dates from 1 November 1978 through 31 December 2024. This supports the existing catalog dates. Check valid pixels and quality flags separately.

## Reopening and reproducing

Keep a copy of the original project. Open it through **Site check → Share or reopen a project**. Historical observations and summaries stay attached to their original build. Updated labels help interpret older summaries. A fresh station query can return revised provider data. Save to a new filename.

The optional Salina and Nairobi scripts retry transient failures within fixed limits and still verify source ranges and hashes. Keep the scripts together with `grid_http.py`. A rebuild preserves the previous page if replacement fails. See the [reproduction and test guide](development.md).
