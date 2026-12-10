# Development checks

Run these commands from a Git checkout, at the repository root. The build and unit checks use Python 3.11+ and Node.js 22+.

## While editing

Choose the test that exercises the behavior you changed.

| Change | Focused check |
| --- | --- |
| USGS hydrologic unit lookup or geometry selection | `node --test tests/wbd.test.cjs` |
| Land, lake or country coverage | `node --test tests/area-screening.test.cjs tests/global-basins.test.cjs` |
| NOAA CO-OPS station searches and retries | `node --test tests/coops-ui-state.test.cjs tests/providers.test.cjs` |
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

Rebuild after changing an embedded source. Run the full suite on the resulting commit. The build job checks the basin asset digest, rebuilds the page and deferred assets, checks their Git diff, and runs all Python and Node unit tests. The independent Chromium job runs the inventory, global-basin, measurement, availability and practitioner browser suites against the checked-in page at the same commit. Use a successful result from **both jobs** when reviewing the branch. [Validation workflow](../.github/workflows/ci.yml)

## Package a handoff

Use the checkout and its local preview for routine reviews. Create a ZIP when a recipient needs an archive or a check needs to exercise the packaged form. From the exact tested commit, choose a new output filename.

```sh
git archive --format=zip --prefix=Climate_Inventory/ --output=../inventory-handoff.zip HEAD
python -B scripts/verify_handoff.py ../inventory-handoff.zip HEAD
```

The verifier reads the completed archive, checks its commit and file list, and compares the contents of every file with the corresponding Git blob. It also accepts a ZIP produced by `git archive` without a directory prefix. For an offline handoff check, open the extracted `Climate_Inventory/index.html`. For a subpath check, run `python -m http.server 8000 --bind 127.0.0.1` from the extraction parent and open `http://127.0.0.1:8000/Climate_Inventory/#site-check`.
