"""Compare the hand-authored HTML in two inventory builds."""
import argparse
import ast
import difflib
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
ELEMENT = re.compile(r'(<(script|style|pre)\b[^>]*>).*?(</\2>)', re.DOTALL)
ELEMENT_ID = re.compile(r'\s+id="([^"]+)"')


def page_shell(page, builder):
    # Read the manifest from the same revision as the page without executing that revision.
    declaration = next((node for node in ast.parse(builder).body if isinstance(node, ast.Assign)
                        and any(isinstance(target, ast.Name) and target.id == "PAGE_ASSETS" for target in node.targets)), None)
    if declaration is None:
        return page
    tags = {key: entry[0] for key, entry in ast.literal_eval(declaration.value).items()}
    tags.update({"inventory-data": "script", "reference-map-data": "script", "bundled-notices": "pre"})

    def keep_shell(match):
        element_id = ELEMENT_ID.search(match[1])
        if element_id and tags.get(element_id[1]) == match[2]:
            return match[1] + match[3]
        return match[0]

    return ELEMENT.sub(keep_shell, page)


def read_shell(ref):
    def read(name):
        if ref is None:
            return (ROOT / name).read_text(encoding="utf-8")
        return subprocess.check_output(["git", "cat-file", "blob", f"{ref}:{name}"], cwd=ROOT).decode("utf-8")

    return page_shell(read("index.html"), read("build.py")).splitlines(keepends=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", nargs="?", default="HEAD", help="Git revision to compare from (default: HEAD)")
    parser.add_argument("target", nargs="?", help="Git revision to compare to (default: working tree)")
    args = parser.parse_args()
    diff = difflib.unified_diff(read_shell(args.base), read_shell(args.target),
                                f"{args.base}/index.html", f"{args.target or 'working tree'}/index.html")
    sys.stdout.buffer.writelines(line.encode("utf-8") for line in diff)
