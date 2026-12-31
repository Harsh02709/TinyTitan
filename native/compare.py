"""Compare local archive commands on reproducible samples. See docs/COMPARISON.md."""

import argparse
import json
from pathlib import Path
import re
from shutil import which
from statistics import median
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter
from typing import NamedTuple
import zlib

SEED = 0x54495441
DATASETS = ('code', 'random', 'zeros')
NAME = 'input.bin'


def sample(dataset, size):
    """Match web/benchmark-data.ts v1, including truncation of the last line."""
    state = SEED

    def draw():
        nonlocal state
        state ^= (state << 13) & 0xffffffff
        state ^= state >> 17
        state ^= (state << 5) & 0xffffffff
        return state

    line = 0
    tail = bytearray()
    while size:
        n = min(size, 250_000)
        if dataset == 'code':
            while len(tail) < n:
                text = f'function score{line}(x, y) {{ return x * {1 + draw() % 40} + y - {draw() % 50} }}\n'
                tail.extend(text.encode('ascii'))
                line += 1
            yield tail[:n]
            del tail[:n]
        elif dataset == 'random':
            yield bytes(draw() & 255 for _ in range(n))
        elif dataset == 'zeros':
            yield bytes(n)
        else:
            raise ValueError('Unknown sample')
        size -= n


class Tool(NamedTuple):
    name: str
    version: str
    settings: str
    archive: str
    create: list
    extract: list


def version(banner, product):
    # Keep only the version number. Some tools print paths and machine details.
    match = re.search(re.escape(product) + rb'(?: \(z\))? (\d+(?:\.\d+)+)', banner)
    if not match:
        raise ValueError('Unrecognized tool version')
    return match[1].decode('ascii')


def tools(cli):
    """Each command runs in the sample folder and shares the same original."""
    python = [sys.executable, '-I', '-m', 'zipfile']
    banner = subprocess.check_output([cli, 'version'], stderr=subprocess.DEVNULL, timeout=10)
    yield Tool('TinyTitan', version(banner, b'TinyTitan'), 'Balanced', 'out.harsh',
               [cli, 'compress', '--preset', 'balanced'], [cli, 'extract', 'out.harsh', 'restored'])
    yield Tool('Python zipfile', sys.version.split()[0], 'DEFLATE default, zlib ' + zlib.ZLIB_RUNTIME_VERSION,
               'out.zip', [*python, '-c'], [*python, '-e', 'out.zip', 'restored'])
    seven = which('7zz') or which('7z')
    if seven:
        seven = Path(seven).absolute()
        banner = subprocess.check_output([seven, 'i'], stderr=subprocess.DEVNULL, timeout=10)
        # Older p7zip ports also print a 7-Zip banner.
        if b'p7zip' not in banner.lower():
            yield Tool('7-Zip', version(banner, b'7-Zip'), '7z LZMA2 -mx=5 -mmt=1 -mtm=off',
                       'out.7z', [seven, 'a', '-t7z', '-m0=LZMA2', '-mx=5', '-mmt=1', '-mtm=off'],
                       [seven, 'x', '-mmt=1', '-orestored', 'out.7z'])


def check(root):
    restored = root / 'restored'
    copy = restored / NAME
    if list(restored.iterdir()) != [copy] or copy.is_symlink() or not copy.is_file():
        raise ValueError('Output tree mismatch')
    with (root / NAME).open('rb') as source, copy.open('rb') as result:
        while True:
            data = source.read(1 << 20)
            if data != result.read(1 << 20):
                raise ValueError('Restored bytes differ')
            if not data:
                return


def measure(root, tool, size, rss):
    create = [*tool.create, tool.archive, NAME]
    metrics = {}
    start = perf_counter()
    for stage, command in [('create', create), ('extract', tool.extract)]:
        if rss:
            command = ['time', '-o', 'rss.txt', '-f', '%M', *command]
        before = perf_counter()
        subprocess.run(command, cwd=root, check=True, timeout=600, stdin=subprocess.DEVNULL,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        seconds = perf_counter() - before
        metrics[stage + 'Ms'] = seconds * 1000
        metrics[stage + 'MBps'] = size / 1e6 / seconds if size and seconds else None
        if rss:
            metrics[stage + 'PeakKiB'] = int((root / 'rss.txt').read_text())
    before = perf_counter()
    check(root)
    end = perf_counter()
    packed = (root / tool.archive).stat().st_size
    metrics.update(compareMs=(end - before) * 1000, totalMs=(end - start) * 1000,
                   archiveBytes=packed, savedBytes=size - packed,
                   savedPercent=100 * (size - packed) / size if size else None)
    return metrics


def compare(cli, datasets, rounds, rss=False, size=10_000_000):
    if size < 0 or rounds not in (1, 3, 5):
        raise ValueError('Invalid sample size or rounds')
    engines = list(tools(cli))
    report = dict(generator=1, seed=hex(SEED), rounds=rounds, inputBytes=size, samples={},
                  tools={e.name: dict(version=e.version, settings=e.settings) for e in engines})
    for dataset in datasets:
        with TemporaryDirectory(dir=cli.parent) as folder:
            root = Path(folder)
            start = perf_counter()
            with (root / NAME).open('xb') as source:
                for chunk in sample(dataset, size):
                    source.write(chunk)
            runs = []
            item = dict(preparationMs=(perf_counter() - start) * 1000, runs=runs)
            for i in range(rounds):
                # Rotate first position. Remove each result outside its timed interval.
                first = i % len(engines)
                trial = {}
                for tool in engines[first:] + engines[:first]:
                    trial[tool.name] = measure(root, tool, size, rss)
                    (root / tool.archive).unlink()
                    (root / 'restored' / NAME).unlink()
                    (root / 'restored').rmdir()
                runs.append(trial)
            item['median'] = {
                name: {key: median(r[name][key] for r in runs) if value is not None else None
                       for key, value in metrics.items()} for name, metrics in runs[0].items()
            }
            report['samples'][dataset] = item
    report['verifiedAgainstOriginal'] = True
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cli', type=Path, help='Path to the TinyTitan executable')
    parser.add_argument('--rounds', type=int, choices=(1, 3, 5), default=1)
    parser.add_argument('--dataset', choices=DATASETS, help='Default runs all samples')
    parser.add_argument('--rss', action='store_true', help='Measure command peak RSS using GNU time on Linux')
    args = parser.parse_args()
    if args.rss and (not sys.platform.startswith('linux') or not which('time')):
        parser.error('--rss requires GNU time on Linux')
    try:
        result = compare(args.cli.resolve(), [args.dataset] if args.dataset else DATASETS,
                         args.rounds, args.rss)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    except (OSError, subprocess.SubprocessError):
        raise SystemExit('Comparison failed. Check the command versions, permissions and disk space.') from None
    print(json.dumps(result, indent=2, allow_nan=False))
