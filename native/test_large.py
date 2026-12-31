"""Optional 64-bit file and archive offset test. Run on a local scratch disk."""

from pathlib import Path
from shutil import disk_usage
from struct import pack
from subprocess import run
import sys
from tempfile import TemporaryDirectory
from time import monotonic
from zlib import crc32

BLOCK = 1 << 20
SIZE = (1 << 32) + 1


def stored_archive(source, target):
    """Build a raw v1 archive independently, so even its offsets cross 4 GiB."""
    name = source.name.encode()
    with source.open('rb') as data, target.open('xb') as out:
        out.write(b'HARSH\x1a\x01\x00')
        header = pack('<BH', 1, len(name)) + name + pack('<Q', SIZE)
        out.write(header)
        metadata, payload = crc32(header), 0
        zeros = bytes(BLOCK)
        while chunk := data.read(BLOCK):
            descriptor = pack('<III', len(chunk), len(chunk) + 1, crc32(chunk))
            metadata = crc32(descriptor, metadata)
            payload = crc32(chunk, payload)
            out.write(descriptor + b'\x00')
            if chunk == zeros:
                out.seek(BLOCK, 1)
            else:
                out.write(chunk)
        checksum = pack('<I', payload)
        out.write(checksum)
        out.write(pack('<BIIQ', 255, 1, crc32(checksum, metadata), out.tell()))


def restore(tool, archive, source):
    start = monotonic()
    with TemporaryDirectory(dir=source.parent) as tmp:
        dest = Path(tmp) / 'out'
        run([tool, 'extract', archive, dest], check=True)
        with source.open('rb') as original, (dest / source.name).open('rb') as copy:
            while chunk := original.read(BLOCK):
                if chunk != copy.read(len(chunk)):
                    raise ValueError('Restored data differs')
            if original.tell() != SIZE or copy.read(1):
                raise ValueError('Incorrect length')
        print(f'{archive.stat().st_size} archive bytes, {SIZE} bytes compared '
              f'in {monotonic() - start:.2f} s', flush=True)


def volume_round_trip(tool, archive, source):
    width = (1 << 31) - 1
    joined = source.parent / 'joined.harsh'
    with TemporaryDirectory(dir=source.parent) as tmp:
        parts = Path(tmp) / 'set'
        run([tool, 'split', str(width), archive, parts], check=True)
        sizes = [p.stat().st_size for p in sorted(parts.glob('part-*'))]
        if sizes != [width, width, archive.stat().st_size - 2 * width]:
            raise ValueError('Unexpected volume lengths')
        run([tool, 'join', parts, joined], check=True)
        with archive.open('rb') as expected, joined.open('rb') as actual:
            while chunk := expected.read(BLOCK):
                if chunk != actual.read(len(chunk)):
                    raise ValueError('Reassembled archive differs')
            if actual.read(1):
                raise ValueError('Trailing archive bytes')
        print(f'{sizes} bytes per part, reassembled archive matches', flush=True)
    restore(tool, joined, source)


def main(tool, volumes=False):
    space = 17 if volumes else 13
    if disk_usage(tool.parent).free < space << 30:
        raise SystemExit(f'Allow {space} GiB free in the build directory for this test.')
    with TemporaryDirectory(dir=tool.parent) as tmp:
        root = Path(tmp)
        source = root / 'boundary.bin'
        with source.open('xb') as f:
            for boundary in (BLOCK, 1 << 31, 1 << 32):
                f.seek(boundary - 1)
                f.write(b'XY')
        packed, raw = root / 'packed.harsh', root / 'raw.harsh'
        if not volumes:
            run([tool, 'compress', '--preset', 'fast', packed, source], check=True)
            restore(tool, packed, source)
        stored_archive(source, raw)
        if volumes:
            volume_round_trip(tool, raw, source)
        else:
            restore(tool, raw, source)


if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.argv[2:] not in ([], ['--volumes']):
        raise SystemExit('Usage: test_large.py tinytitan [--volumes]')
    main(Path(sys.argv[1]).resolve(strict=True), len(sys.argv) == 3)
