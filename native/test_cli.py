"""Exercise the command line against independent format vectors."""

import os
from pathlib import Path
from random import Random
from struct import pack
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zlib import crc32

EXE = Path(sys.argv.pop(1)).resolve()
GOLDEN = bytes.fromhex((Path(__file__).resolve().parents[1] / 'tests/golden.hex').read_text())


def archive(*entries):
    """Independent writer. Each record groups metadata around one stored block."""
    output = bytearray(b'HARSH\x1a\x01\x00')
    crc = 0
    for before, payload, after in entries:
        output.extend(before + payload + after)
        crc = crc32(before + after, crc)
    return bytes(output) + pack('<BIIQ', 255, len(entries), crc, len(output))


def entry(name, data=b'', kind=1):
    path = name.encode() if isinstance(name, str) else name
    info = pack('<BH', kind, len(path)) + path + pack('<Q', len(data))
    if data:
        info += pack('<III', len(data), len(data) + 1, crc32(data))
    return info, b'\0' + data if data else b'', pack('<I', crc32(data))


def tree(folder):
    return {p.relative_to(folder).as_posix(): None if p.is_dir() else p.read_bytes()
            for p in folder.rglob('*')}


class Cli(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.input = self.root / 'input.bin'
        self.out = self.root / 'output'

    def cli(self, *args, fails=False):
        result = subprocess.run([EXE, *args], cwd=self.root, timeout=40,
                                capture_output=True, encoding='utf-8')
        self.assertEqual(result.returncode, 1 if fails else 0, result.stderr)
        self.assertFalse(list(self.root.glob('.tinytitan-*')))
        return result.stdout

    def test_version(self):
        self.assertIn('Made By Harsh Khatri (Harsh02709)', self.cli('version'))
        self.cli('compress', '--preset', 'missing', 'archive', 'file', fails=True)

    def test_golden(self):
        self.assertEqual(archive(entry('a.txt', b'abc')), GOLDEN)
        self.input.write_bytes(GOLDEN)
        self.assertIn('a.txt', self.cli('list', self.input))
        self.assertIn('checksums passed', self.cli('test', self.input))
        self.cli('extract', self.input, self.out)
        self.assertEqual(tree(self.out), {'a.txt': b'abc'})
        self.cli('compress', 'packed', self.out / 'a.txt')
        self.assertEqual((self.root / 'packed').read_bytes(), GOLDEN)

    def test_roundtrip(self):
        source = self.root / 'assets'
        (source / 'empty').mkdir(parents=True)
        (source / 'खेल' / '🎮').mkdir(parents=True)
        (source / 'खेल' / '🎮' / 'a.bin').write_bytes(bytes(range(256)))
        (source / 'a.bin').write_bytes(b'')
        (source / '.prefs').write_bytes(b'\xff')
        (source / ('x' * 200 + '.tar.gz')).write_bytes(b'\xab' * (2**20 + 1))
        self.input.write_bytes(Random(88).randbytes(2**20 + 128))
        expected = tree(source)
        for preset in ('fast', 'balanced', 'maximum', 'ultra', 'automatic'):
            packed, restored = self.root / preset, self.root / (preset + '.out')
            self.cli('compress', '--preset', preset, packed, self.input, 'assets/')
            self.cli('test', packed)
            self.assertIn('assets/खेल/🎮/a.bin', self.cli('list', packed))
            self.cli('extract', packed, restored)
            self.assertEqual(tree(restored / 'assets'), expected)
            self.assertEqual((restored / 'input.bin').read_bytes(), self.input.read_bytes())
        self.assertEqual(tree(source), expected)
        self.assertIn('Verified against originals', self.cli('benchmark', source))
        self.assertNotIn('%', self.cli('benchmark', source / 'a.bin'))

    def test_batch(self):
        first = self.root / '🎮.txt'
        first.write_bytes(b'level 1' * 1000)
        project = self.root / 'खेल'
        (project / 'empty').mkdir(parents=True)
        (project / first.name).write_bytes(b'level 2')
        expected = tree(project)
        # The batch output is inside a source. Never include staged data.
        packed = project / 'archives'
        result = self.cli('batch-compress', '--preset', 'maximum', packed, first, 'खेल/')
        self.assertIn('Verified against originals', result)
        a, b = packed / '🎮.txt.harsh', packed / 'खेल.harsh'
        self.assertEqual(set(packed.iterdir()), {a, b})
        self.cli('compress', '--preset', 'maximum', 'reference', first)
        self.assertEqual(a.read_bytes(), (self.root / 'reference').read_bytes())
        self.assertIn('checksums passed', self.cli('test', a, b))
        self.cli('batch-extract', self.out, a, b)
        self.assertEqual(tree(self.out / '🎮.txt'), {'🎮.txt': first.read_bytes()})
        self.assertEqual(tree(self.out / 'खेल' / 'खेल'), expected)
        self.cli('batch-compress', packed, first, fails=True)
        self.cli('batch-extract', self.out, a, b, fails=True)
        self.assertEqual(tree(self.out / 'खेल' / 'खेल'), expected)
        self.assertEqual(a.read_bytes(), (self.root / 'reference').read_bytes())

    def test_batch_rollback(self):
        self.input.write_bytes(GOLDEN)
        damaged = bytearray(GOLDEN)
        damaged[37] ^= 1  # Alter a payload byte but keep the valid metadata.
        bad = self.root / 'bad.harsh'
        bad.write_bytes(damaged)
        self.assertNotIn('passed', self.cli('test', self.input, bad, fails=True))
        self.cli('batch-extract', self.out, self.input, bad, fails=True)
        self.cli('batch-compress', self.out, self.input, 'missing', fails=True)
        self.assertFalse(self.out.exists())
        self.assertEqual(self.input.read_bytes(), GOLDEN)
        self.assertEqual(bad.read_bytes(), damaged)

    def test_batch_names(self):
        self.input.write_bytes(GOLDEN)
        nested = self.root / 'nested'
        nested.mkdir()
        other = nested / 'INPUT.bin'
        other.write_bytes(GOLDEN)
        for verb in ('batch-extract', 'batch-compress'):
            self.cli(verb, self.out, self.input, other, fails=True)
            self.cli(verb, self.out, fails=True)
        for name in ('...harsh', '..harsh', '.harsh', 'input.bin.harsh'):
            path = nested / name
            path.write_bytes(GOLDEN)
            self.cli('batch-extract', self.out, self.input, path, fails=True)
        self.assertFalse(self.out.exists())

    def test_batch_limits(self):
        self.input.write_bytes(archive(*(entry(str(i)) for i in range(10_000))))
        other = self.root / 'other'
        other.write_bytes(GOLDEN)
        self.cli('test', other, self.input, fails=True)
        self.cli('batch-extract', self.out, other, self.input, fails=True)
        self.assertFalse(self.out.exists())

    def test_parents(self):
        self.input.write_bytes(archive(entry('a/b/c', b'yes'), entry('a', kind=2)))
        self.cli('extract', self.input, self.out)
        self.assertEqual(tree(self.out), {'a': None, 'a/b': None, 'a/b/c': b'yes'})

    def test_exclusive(self):
        self.input.write_bytes(GOLDEN)
        self.out.mkdir()
        keep = self.out / 'a.txt'
        keep.write_bytes(b'keep')
        self.cli('extract', self.input, self.out, fails=True)
        self.cli('compress', keep, self.input, fails=True)
        self.cli('compress', self.input, self.input, fails=True)
        self.assertEqual(keep.read_bytes(), b'keep')
        self.assertEqual(self.input.read_bytes(), GOLDEN)

    @unittest.skipIf(os.name == 'nt', 'Requires permission to create symlinks')
    def test_symlinks(self):
        self.input.write_bytes(GOLDEN)
        link = self.root / 'link'
        link.symlink_to(self.input)
        self.cli('compress', self.out, link, fails=True)
        self.cli('extract', self.input, link, fails=True)
        self.cli('list', link, fails=True)
        self.cli('batch-extract', self.out, link, fails=True)
        fifo = self.root / 'pipe'
        os.mkfifo(fifo)
        self.cli('test', fifo, fails=True)
        self.assertFalse(self.out.exists())
        self.assertEqual(self.input.read_bytes(), GOLDEN)

    def reject(self, data):
        self.input.write_bytes(data)
        self.cli('extract', self.input, self.out, fails=True)
        self.assertFalse(self.out.exists())

    def test_paths(self):
        for name in ('', '../leak', 'a/../b', './f', 'a//f', '/file', 'x/', 'a\\b',
                     'C:/x', 'file:stream', 'com1.old', 'LPT²', 'nUL .txt', 'prn',
                     'CONIN$', 'a.', 'a ', 'x\0y', 'a\u202eb', b'\xed\xa0\x80',
                     b'a\xff', b'\xc0\xaf', 'z' * 256, 'x/' * 64 + 'x',
                     '/'.join(['y' * 205] * 5)):
            self.reject(archive(entry(name)))
        self.assertFalse((self.root / 'leak').exists())
        for a, b in [('x', 'x'), ('a', 'a/b'), ('a/b', 'a'), ('a/B', 'A/c'),
                     ('STRASSE', 'Straße'), ('\u00e9', 'e\u0301')]:
            self.reject(archive(entry(a), entry(b)))
        self.reject(archive(entry('dir', kind=2), entry('dir', kind=2)))

    def test_damage(self):
        for length in range(len(GOLDEN)):
            self.reject(GOLDEN[:length])
        for index in range(len(GOLDEN)):
            changed = bytearray(GOLDEN)
            changed[index] ^= 1
            self.reject(changed)
        self.reject(GOLDEN + b'x')
        self.reject(archive(entry('x', kind=3)))
        self.reject(archive(entry('x', b'data', kind=2)))
        before, data, after = entry('x', b'abc')
        self.reject(archive((before, data, bytes(4))))
        self.reject(archive((before[:-4] + bytes(4), data, after)))
        self.reject(archive(entry('valid', b'ok'), (before, b'\xffabc', after)))

    def test_limits(self):
        for size in (2**34 + 1, 2**64 - 1):
            self.reject(archive((pack('<BHcQ', 1, 1, b'x', size), b'', bytes(4))))
        entries = [entry(str(i)) for i in range(10_001)]
        self.reject(archive(*entries))
        for raw, packed in [(0, 1), (100, 1), (3, 0), (3, 1), (3, 5), (2**20 + 1, 1)]:
            info = pack('<BHcQIII', 1, 1, b'x', 3, raw, packed, 0)
            self.reject(archive((info, b'\0', bytes(4))))
            self.cli('list', self.input, fails=True)


if __name__ == '__main__':
    unittest.main()
