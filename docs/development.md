# Development checks

Run these commands from a Git checkout, at the repository root. The build and unit checks use Python 3.11+ and Node.js 22+.

## While editing

Choose the test that exercises the behavior you changed.

| Change | Focused check |
| --- | --- |
| USGS hydrologic unit lookup or geometry selection | `node --test tests/wbd.test.cjs` |
| Land, lake or country coverage | `node --test tests/area-screening.test.cjs tests/global-basins.test.cjs` |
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
```

The inventory suite also covers flood scene metadata, gauge and polygon areas, and project handoffs. To check [v0.4 migration](RELEASE-v0.4.md#opening-a-v03-project), open a copy of a v0.3 project. Compare its kept summaries and recorded guidance with the original, then save to a new filename and reopen. Check the current shortlist separately. A successful test run establishes software behavior within the tested cases. Assess provider coverage and scientific suitability separately.

## Verify the guided cases

The [guide](../data/cases/guide.json) and four project JSON files are embedded at build time. Each project retains its original build, retrieval dates, summaries and source references. Reopening refreshes the catalog screening. Review any changes to kept evidence separately from changes to the current catalog.

The practitioner browser suite opens the guide, disconnects the network, checks all four projects and verifies that cancelling a replacement preserves existing work. To check a cold offline start, disconnect first, open the local `index.html` and choose **Guided case studies**.

- **Ahr.** The [saved scene](../data/cases/ahr.json) includes a STAC request. For each of the 27 records returned at capture, count links for the six keys in `profiles.cems_gfm.assetKeys` in [access.json](../data/access.json). Counting distinct URLs yields 136 files across 162 links. All 27 scenes use one reference-water URL. Other provider layers are outside this count.
- **The Battery.** The [two summaries](../data/cases/battery.json) carry the request URLs, response hashes and peak timestamps. Compare the 480 six-minute values for each requested datum. Subtract 3.501 m from 4.284 m only for the recorded station and instant.
- **Salina.** The [saved request](../data/cases/salina.json) uses a 180-day accumulation. The separate 30-day sample in the catalog addresses a different time and location.
- **Nairobi.** The [comparison](../data/cases/nairobi.json) records both editions and the shared five-day input. Check the [producer’s daily method](https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/readme.txt) before drawing conclusions from agreement.

## Package a handoff

Use the checkout and its local preview for routine reviews. Create a ZIP when a recipient needs an archive or a check needs to exercise the packaged form. From the exact tested commit, choose a new output filename.

```sh
git archive --format=zip --prefix=Climate_Inventory/ --output=../inventory-handoff.zip HEAD
python -B scripts/verify_handoff.py ../inventory-handoff.zip HEAD
```

The verifier reads the completed archive, checks its commit and file list, and compares the contents of every file with the corresponding Git blob. It also accepts a ZIP produced by `git archive` without a directory prefix. For an offline handoff check, open the extracted `Climate_Inventory/index.html`. For a subpath check, run `python -m http.server 8000 --bind 127.0.0.1` from the extraction parent and open `http://127.0.0.1:8000/Climate_Inventory/#site-check`.
