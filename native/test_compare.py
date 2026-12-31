"""Smoke tests for the optional local benchmark. Pass the native CLI as argument."""

import json
from pathlib import Path
from statistics import median
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zlib import crc32

import compare

CLI = Path(sys.argv.pop(1)).resolve()


class Comparison(unittest.TestCase):
    def test_browser_fixtures(self):
        # Same two-page vectors as tests/benchmark.test.ts.
        for dataset, crc in [('code', 0x68e7774d), ('random', 0x3daa09c2), ('zeros', 0x389c07b1)]:
            self.assertEqual(crc32(b''.join(compare.sample(dataset, 500_000))), crc)

    def test_broken_restore(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            restored = root / 'restored'
            restored.mkdir()
            original = bytes(1 << 20) + b'end'
            (root / compare.NAME).write_bytes(original)
            for damaged in [original[:-1], original + b'!', original[:-1] + b'x']:
                (restored / compare.NAME).write_bytes(damaged)
                with self.assertRaisesRegex(ValueError, 'bytes differ'):
                    compare.check(root)
            (restored / compare.NAME).write_bytes(original)
            (restored / 'unexpected').touch()
            with self.assertRaisesRegex(ValueError, 'tree mismatch'):
                compare.check(root)

    def test_rounds(self):
        report = compare.compare(CLI, ['code'], 3, size=16_384)
        text = json.dumps(report, allow_nan=False)
        self.assertNotIn(json.dumps(str(CLI.parent))[1:-1], text)
        self.assertNotIn(compare.NAME, text)
        self.assertTrue(report['verifiedAgainstOriginal'])
        sample = report['samples']['code']
        runs = sample['runs']
        self.assertNotEqual(list(runs[0]), list(runs[1]))
        for name in report['tools']:
            values = [run[name]['totalMs'] for run in runs]
            self.assertEqual(sample['median'][name]['totalMs'], median(values))
            for run in runs:
                self.assertEqual(run[name]['savedBytes'] + run[name]['archiveBytes'], 16_384)

    def test_empty_without_7zip(self):
        with patch.object(compare, 'which', return_value=None):
            report = compare.compare(CLI, ['zeros'], 1, size=0)
        self.assertEqual(list(report['tools']), ['TinyTitan', 'Python zipfile'])
        for row in report['samples']['zeros']['median'].values():
            self.assertIsNone(row['savedPercent'])
            self.assertIsNone(row['createMBps'])
            self.assertGreater(row['archiveBytes'], 0)


if __name__ == '__main__':
    unittest.main()
