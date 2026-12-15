"""Exercise the optional grid commands offline without third-party packages."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
NAIROBI = 'check-nairobi.py'
SALINA = 'extract_salina.py'


class GridScripts(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.cwd = Path(folder.name)

    def cli(self, script, *args):
        result = subprocess.run(
            [sys.executable, '-I', '-S', ROOT / 'scripts' / script, *args],
            cwd=self.cwd, capture_output=True, text=True, timeout=15)
        self.assertNotIn('Traceback', result.stderr)
        return result

    def test_help_does_not_require_netcdf4(self):
        for script in (NAIROBI, SALINA):
            with self.subTest(script=script):
                result = self.cli(script, '--help')
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(script, result.stdout)

    def test_no_arguments_from_outside_inventory_gives_dependency_hint(self):
        for script in (NAIROBI, SALINA):
            with self.subTest(script=script):
                result = self.cli(script)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('python -m pip install netCDF4', result.stderr)
        self.assertEqual(list(self.cwd.iterdir()), [])

    def test_nairobi_honors_an_explicit_relative_manifest(self):
        manifest = self.cwd / 'custom manifest.json'
        for state in ('missing', 'invalid', 'valid'):
            with self.subTest(state=state):
                if state == 'invalid':
                    manifest.write_text('{', encoding='utf8')
                if state == 'valid':
                    manifest.write_bytes((ROOT / 'data/cases/nairobi-native.json').read_bytes())
                result = self.cli(NAIROBI, manifest.name)
                self.assertNotEqual(result.returncode, 0)
                expected = ('python -m pip install netCDF4' if state == 'valid'
                            else 'Cannot read Nairobi manifest custom manifest.json')
                self.assertIn(expected, result.stderr)
