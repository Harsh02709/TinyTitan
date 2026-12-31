# Local command comparison

[compare.py](../native/compare.py) runs TinyTitan, Python ZIP and an optional
installed copy of 7-Zip. It generates a fresh synthetic file and checks the
restored tree and every byte after each trial. It accepts no personal files.

Build the [native CLI](NATIVE.md) and use Python 3.9 or newer with zlib.
Run from the repository root with about 40 MB free beside the CLI.

```sh
python3 -B native/test_compare.py build/tinytitan
python3 native/compare.py build/tinytitan --dataset code
python3 native/compare.py build/tinytitan --rounds 3 --rss > build/comparison.json
```

Omit `--rss` outside Linux or when GNU `time` is unavailable. On Windows,
substitute `build/Release/tinytitan.exe` for the executable. The script
looks for `7zz`, then `7z`, on PATH. Missing tools and legacy p7zip ports
are omitted from the 7-Zip comparison. Check the JSON `tools` section for
versions and settings. A failed command or byte mismatch stops the run
before a report is printed.

## Reading the results

Each input contains 10,000,000 bytes from the [browser v1 generator](BENCHMARK.md#reproducible-samples).
Choose `code` (numbered synthetic functions), `random` (seeded pseudorandom
bytes) or `zeros` (deliberate repetition). The default runs all three.
The generator resets its seed to `0x54495441` for each sample. Tests check
the same 500,000-byte CRC-32 fixtures as the browser tests.

- **TinyTitan** runs the Balanced preset. The CLI decodes and compares
  the new archive before publishing it, so creation includes that extra pass.
- **Python zipfile** runs `python -I -m zipfile` with the default zlib
  DEFLATE level. This is independent of the site's fflate encoder.
- **7-Zip** creates a 7z archive with LZMA2 at level 5 and file times
  disabled. Both creation and extraction request a single thread. These
  settings use different search and memory budgets from the other tools.

Preparation measures writing the generated file once per sample. Choose
one, three or five rounds with `--rounds`. The first tool rotates each round.
Each command's elapsed time includes startup and disk I/O. Speed uses
original decimal MB per second. Optional peak resident memory in KiB comes
from GNU time's `%M` for each command and excludes the Python harness.
Total time covers creation, extraction and the separate byte comparison.
Temporary file cleanup falls outside the timings. Negative savings mean
the archive grew. Medians are computed separately for each metric.

## Example measurements

A Linux x64 run used the release build of TinyTitan 0.1.0, Python 3.12.14
with zlib 1.3.2 and 7-Zip 25.01. All 27 restorations matched the original.
The table gives three-round medians on a shared machine with other work
running. Timings reflect that load. Peak memory is for creation only.

| Input | Tool | Archive bytes | Create ms | Extract ms | Compare ms | Create peak KiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Code | TinyTitan | 1,157,721 | 514.6 | 207.8 | 3.6 | 5,136 |
| Code | Python zipfile | 1,047,597 | 440.3 | 334.5 | 8.8 | 10,240 |
| Code | 7-Zip | 843,617 | 11,729.8 | 211.4 | 3.6 | 125,280 |
| Random | TinyTitan | 10,000,179 | 943.8 | 125.4 | 6.2 | 8,976 |
| Random | Python zipfile | 10,003,171 | 500.7 | 214.4 | 5.2 | 10,240 |
| Random | 7-Zip | 10,000,732 | 8,864.4 | 123.2 | 6.1 | 125,336 |
| Zeros | TinyTitan | 219 | 248.8 | 110.9 | 7.7 | 4,496 |
| Zeros | Python zipfile | 9,848 | 283.9 | 233.6 | 7.0 | 10,368 |
| Zeros | 7-Zip | 1,635 | 631.8 | 139.9 | 9.3 | 125,276 |

7-Zip produced the smallest source archive. TinyTitan's run-length encoding
was especially effective on the all-zero case. Every archive grew on the
pseudorandom data. The synthetic workloads and differing verification costs
limit what these figures say about other inputs.
