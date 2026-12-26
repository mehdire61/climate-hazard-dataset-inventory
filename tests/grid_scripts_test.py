"""Exercise the optional grid commands offline without third-party packages."""
from hashlib import sha256
from importlib import import_module
from io import BytesIO, StringIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, call, patch
from urllib.error import HTTPError, URLError

from scripts.grid_http import RangeReader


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


def reply(data=b'ab', status=206, span='bytes 1-2/4'):
    response = BytesIO(data)
    response.status = status
    response.headers = {'Content-Range': span}
    return response


def http_error(status, wait=''):
    return HTTPError('https://example.invalid', status, 'test', {'Retry-After': wait}, BytesIO())


class GridRequests(unittest.TestCase):
    def setUp(self):
        self.sleep = self.enterContext(patch('time.sleep'))
        self.enterContext(patch('sys.stderr', StringIO()))
        self.opener = Mock()

    def read(self):
        return RangeReader(self.opener, timeout=30).read('https://example.invalid/data', 1, 2, 4)

    def test_respects_retry_after_seconds_and_http_date(self):
        self.opener.side_effect = [http_error(429, '5'), http_error(429, 'Thu, 01 Jan 1970 00:00:07 GMT'), reply()]
        with patch('time.time', return_value=0):
            self.assertEqual(self.read(), b'ab')
        self.assertEqual(self.sleep.call_args_list, [call(5), call(7)])

    def test_read_timeout_closes_and_retries_the_same_range(self):
        interrupted = reply()
        interrupted.read = Mock(side_effect=TimeoutError('read timed out'))
        self.opener.side_effect = [interrupted, reply()]
        self.assertEqual(self.read(), b'ab')
        self.assertTrue(interrupted.closed)
        self.sleep.assert_called_once_with(1)
        for args, kwargs in self.opener.call_args_list:
            self.assertEqual(args[0].get_header('Range'), 'bytes=1-2')
            self.assertEqual(kwargs['timeout'], 30)

    def test_stops_after_three_attempts(self):
        self.opener.side_effect = [http_error(503, 'invalid'), URLError(TimeoutError()), ConnectionResetError()]
        with self.assertRaisesRegex(OSError, '3 attempts'):
            self.read()
        self.assertEqual(self.sleep.call_args_list, [call(1), call(2)])

    def test_long_server_wait_and_permanent_errors_stop_immediately(self):
        for error in (http_error(429, '61'), http_error(404)):
            with self.subTest(status=error.code):
                self.opener.reset_mock()
                self.opener.side_effect = error
                with self.assertRaises(OSError):
                    self.read()
                self.opener.assert_called_once()
                self.sleep.assert_not_called()

    def test_rejects_wrong_range_before_reading_the_body(self):
        for response in (reply(status=200), reply(span='bytes 1-2/5')):
            with self.subTest(status=response.status):
                self.opener.reset_mock()
                self.opener.return_value = response
                response.read = Mock()
                with self.assertRaisesRegex(ValueError, 'Range mismatch'):
                    self.read()
                response.read.assert_not_called()
                self.opener.assert_called_once()
                self.sleep.assert_not_called()

    def test_both_sources_use_paced_identified_requests_and_reject_bad_hashes(self):
        with patch.dict(sys.modules, {'netCDF4': None}):
            salina = import_module('scripts.extract_salina')
            nairobi = import_module('scripts.check-nairobi')
        item = {'start': 1, 'bytes': 2, 'sha256': sha256(b'ab').hexdigest()}
        url = nairobi.base + nairobi.daily.format('sat')
        ranges = [[1, 1, sha256(b'a').hexdigest()], [2, 1, sha256(b'b').hexdigest()]]
        receipt = {'sat': {'url': url, 'fileSize': 4, 'ranges': ranges}}
        self.opener.side_effect = [reply(), reply(b'ax'), reply(b'ax')]
        reader = RangeReader(self.opener, timeout=30)
        self.assertEqual(salina.read_block(item, 4, None, reader), b'ab')
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            salina.read_block(item, 4, None, reader)
        with tempfile.TemporaryDirectory() as tmp, patch('subprocess.run'):
            target = Path(tmp) / 'tiny.nc'
            with self.assertRaisesRegex(ValueError, 'Source bytes changed'):
                nairobi.fetch('sat', target, receipt, RangeReader(self.opener, timeout=45))
            self.assertEqual(target.read_bytes(), bytes(4))
        self.sleep.assert_called_once_with(0.5)
        requests = [args[0] for args, _ in self.opener.call_args_list]
        self.assertEqual([r.full_url for r in requests], [salina.URL, salina.URL, url])
        for req in requests:
            self.assertEqual(req.get_header('User-agent'), 'Climate-Hazard-Dataset-Inventory/0.4')
            self.assertEqual(req.get_header('Accept-encoding'), 'identity')
