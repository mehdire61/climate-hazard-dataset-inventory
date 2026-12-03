"""Guard the authored-page diff and exact-commit archive verification."""
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

from scripts.review_page_shell import page_shell
from scripts.verify_handoff import verify


class DevelopmentTools(unittest.TestCase):
    def test_shell_keeps_authored_text_and_tags_across_generated_edits(self):
        builder = 'PAGE_ASSETS = {"app": ("script", "src/app.js")}'
        generated = '<script id="app">first build</script>'
        authored = '<button>Check site</button><script>siteHelp()</script><style>button{color:teal}</style>'
        page = generated + '<script id="inventory-data" type="application/json">{}</script>' + authored
        expected = '<script id="app"></script><script id="inventory-data" type="application/json"></script>' + authored
        self.assertEqual(page_shell(page, builder), expected)
        self.assertEqual(page_shell(page.replace("first build", "second build"), builder), expected)
        self.assertIn("aria-label", page_shell(page.replace('id="app"', 'id="app" aria-label="tools"'), builder))
        self.assertIn("Apply", page_shell(page.replace("Check site", "Apply"), builder))
        notices = '<pre id="bundled-notices">one &amp; two</pre><pre>authored</pre>'
        self.assertEqual(page_shell(notices, builder), '<pre id="bundled-notices"></pre><pre>authored</pre>')
        self.assertEqual(page_shell(page, "OLD_BUILD = True"), page)

    def test_handoff_checks_commit_file_list_and_blobs_with_or_without_a_prefix(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            def git(*args):
                return subprocess.check_output(["git", *args], cwd=root)

            git("init", "-q")
            files = {"index.html": b"page", "data.bin": b"\x00\xff\x89"}
            for name, contents in files.items():
                (root / name).write_bytes(contents)
            git("add", "--", *files)
            git("-c", "user.name=Inventory test", "-c", "user.email=inventory@example.invalid",
                "-c", "commit.gpgSign=false", "commit", "-qm", "Synthetic handoff fixture")
            commit = git("rev-parse", "HEAD").decode().strip()
            archive = root / "handoff.zip"
            for prefix in ("", "Climate_Inventory/"):
                with self.subTest(prefix=prefix):
                    git("archive", "--format=zip", f"--prefix={prefix}", "-o", str(archive), commit)
                    self.assertEqual(verify(archive, commit, root), (commit, len(files)))

            for case, comment, members in (
                ("wrong commit", b"0" * len(commit), files),
                ("same-size edit", commit.encode(), {**files, "data.bin": b"\x00\xfe\x89"}),
                ("missing file", commit.encode(), {"index.html": files["index.html"]}),
                ("extra file", commit.encode(), {**files, "other.txt": b""}),
            ):
                with self.subTest(case=case):
                    with zipfile.ZipFile(archive, "w") as bundle:
                        bundle.comment = comment
                        for name, contents in members.items():
                            bundle.writestr(name, contents)
                    with self.assertRaises(ValueError):
                        verify(archive, commit, root)
