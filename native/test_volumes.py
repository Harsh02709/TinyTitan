"""Check the CLI volume layout with an independent writer and CRC-32 reader."""

from pathlib import Path
from random import Random
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zlib import crc32

EXE = Path(sys.argv.pop(1)).resolve()
GOLDEN = bytes.fromhex((Path(__file__).resolve().parents[1] / 'tests/golden.hex').read_text())


def volumes(data, width):
    parts = {f'part-{i:04d}': data[pos:pos + width]
             for i, pos in enumerate(range(0, len(data), width), 1)}
    header = f'TTVOLUMES\t1\t{len(data)}\t{width}\n'
    checks = ''.join(f'{crc32(piece)}\n' for piece in parts.values())
    parts['volumes.txt'] = (header + checks).encode('ascii')
    return parts


def tree(folder):
    return {p.relative_to(folder).as_posix(): None if p.is_dir() else p.read_bytes()
            for p in folder.rglob('*')}


class Volumes(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.archive = self.root / 'input.harsh'
        self.archive.write_bytes(GOLDEN)
        self.parts = self.root / 'parts'
        self.output = self.root / 'joined.harsh'

    def cli(self, *args, fails=False):
        result = subprocess.run([EXE, *args], cwd=self.root, capture_output=True, timeout=40)
        self.assertEqual(result.returncode, 1 if fails else 0, result.stderr)
        self.assertFalse(list(self.root.rglob('.tinytitan-*')))

    def write_parts(self, files):
        self.parts.mkdir()
        for name, contents in files.items():
            (self.parts / name).write_bytes(contents)

    def reject_join(self):
        self.cli('join', self.parts, self.output, fails=True)
        self.assertFalse(self.output.exists())

    def test_round_trip(self):
        project = self.root / 'खेल'
        (project / 'empty').mkdir(parents=True)
        (project / '🎮.bin').write_bytes(Random(73).randbytes((1 << 20) + 97))
        (project / '.prefs').write_bytes(b'')
        expected = tree(project)
        packed = self.root / 'project.harsh'
        self.cli('compress', packed, project)
        data = packed.read_bytes()
        width = 131071
        self.cli('split', str(width), packed, self.parts)
        self.assertEqual(tree(self.parts), volumes(data, width))
        self.cli('join', self.parts, self.output)
        self.assertEqual(self.output.read_bytes(), data)
        restored = self.root / 'restored'
        self.cli('extract', self.output, restored)
        self.assertEqual(tree(restored / project.name), expected)
        self.assertEqual(tree(project), expected)
        self.assertEqual(packed.read_bytes(), data)

    def test_widths(self):
        for width in (1, len(GOLDEN) - 1, len(GOLDEN), 4294967295):
            target = self.root / str(width)
            self.cli('split', str(width), self.archive, target)
            self.assertEqual(tree(target), volumes(GOLDEN, width))
        for width in ('0', '-1', '+2', '03', ' 4', '5 ', '6B', '4294967296', '9' * 30):
            self.cli('split', width, self.archive, self.parts, fails=True)
            self.assertFalse(self.parts.exists())
        sample = self.root / 'sample'
        sample.write_bytes(Random(47).randbytes(8192))
        self.cli('compress', 'large.harsh', sample)
        self.assertGreater((self.root / 'large.harsh').stat().st_size, 4096)
        self.cli('split', '1', 'large.harsh', self.parts, fails=True)
        self.assertFalse(self.parts.exists())

    def test_independent_set_and_existing_outputs(self):
        files = volumes(GOLDEN, 10)
        self.write_parts(files)
        self.cli('join', self.parts, self.parts / 'joined.harsh', fails=True)
        self.cli('join', 'parts/', 'parts/../parts/new.harsh', fails=True)
        self.assertEqual(tree(self.parts), files)
        self.cli('join', self.parts, self.output)
        self.assertEqual(self.output.read_bytes(), GOLDEN)
        self.output.write_bytes(b'keep')
        self.cli('join', self.parts, self.output, fails=True)
        self.cli('split', '8', self.archive, self.parts, fails=True)
        self.assertEqual(self.output.read_bytes(), b'keep')
        self.assertEqual(tree(self.parts), files)

    def test_bad_parts(self):
        files = volumes(GOLDEN, 10)
        self.write_parts(files)
        first, second = self.parts / 'part-0001', self.parts / 'part-0002'
        second.unlink()
        self.reject_join()
        for bad in (files[second.name][:-1], files[second.name] + b'x', bytes(10)):
            second.write_bytes(bad)
            self.reject_join()
        first.write_bytes(files[second.name])
        second.write_bytes(files[first.name])
        self.reject_join()
        first.write_bytes(files[first.name])
        second.write_bytes(files[second.name])
        for extra in ('part-0008', 'unexpected'):
            path = self.parts / extra
            path.write_bytes(b'extra')
            self.reject_join()
            path.unlink()

    def test_manifest(self):
        files = volumes(GOLDEN, 10)
        self.write_parts(files)
        index = self.parts / 'volumes.txt'
        index.unlink()
        self.reject_join()
        valid = files[index.name]
        header, rest = valid.split(b'\n', 1)
        for bad in (b'', valid[1:], valid[:-1], valid + b'0\n', valid + b'\0',
                    valid.replace(b'\t61\t', b'\t061\t'), valid.replace(b'\t61\t', b'\t62\t'),
                    valid.replace(b'\t1\t', b'\t2\t'), valid.replace(b'\t10\n', b'\t0\n'),
                    valid.replace(b'\t10\n', b'\t010\n'), header + b'\n0' + rest,
                    header + b'\n4294967296\n' + rest.split(b'\n', 1)[1],
                    b'TTVOLUMES\t1\t18446744073709551616\t10\n' + rest,
                    b'TTVOLUMES\t1\t4097\t1\n' + b'0\n' * 4097, b'x' * 65537):
            with self.subTest(length=len(bad)):
                index.write_bytes(bad)
                self.reject_join()

    def test_swapped_set_with_valid_inner_archive(self):
        # An independent, valid archive of equal length must fail the old part checks.
        (self.root / 'a.txt').write_bytes(b'xyz')
        self.cli('compress', 'other.harsh', 'a.txt')
        other = (self.root / 'other.harsh').read_bytes()
        self.assertEqual(len(other), len(GOLDEN))
        files = volumes(other, 10)
        files['volumes.txt'] = volumes(GOLDEN, 10)['volumes.txt']
        self.write_parts(files)
        self.reject_join()

    def test_invalid_inner_archive(self):
        damaged = GOLDEN.replace(b'abc', b'xyz')
        self.archive.write_bytes(damaged)
        self.cli('split', '10', self.archive, self.parts, fails=True)
        self.assertFalse(self.parts.exists())
        self.write_parts(volumes(damaged, 10))  # Correct part CRCs, wrong block CRC.
        self.reject_join()

    def test_links(self):
        self.write_parts(volumes(GOLDEN, 10))
        for name in ('part-0002', 'volumes.txt'):
            real, link = self.root / name, self.parts / name
            link.rename(real)
            try:
                link.symlink_to(real)
            except OSError:
                self.skipTest('Symlink creation unavailable')
            self.reject_join()
            link.unlink()
            real.rename(link)
        alias = self.root / 'alias'
        alias.symlink_to(self.parts, target_is_directory=True)
        for name in ('alias', 'alias/', 'alias/.'):
            self.cli('join', name, self.output, fails=True)
            self.assertFalse(self.output.exists())


if __name__ == '__main__':
    unittest.main()
