# Browser checks at 1 GB

These optional Chromium tests use the production site at `/TinyTitan/`. Each
test processes exactly 1,000,000,000 bytes and can take several minutes.
Allow at least 4 GB of free storage, close other demanding applications and
keep the machine awake. Each test has a 20-minute timeout. The ordinary
browser suite leaves these tests out.

Follow the [build instructions](../README.md#develop-and-test) through
`npm run build` and install Playwright Chromium or set `CHROMIUM_PATH`.
Run from the project root in a POSIX shell.

```sh
TINYTITAN_LARGE=1 npm run browser -- tests/large.spec.ts --workers=1
```

Add `-g benchmark` for just the comparison, or `-g "folder round trip"` for
just compression and restoration. The tests use a new temporary Chromium
profile per case, so private-browsing storage quotas do not apply. Browser
and operating system limits still apply. Closing the profile removes its
test files.

## Benchmark

The first test starts a one-round [game log benchmark](BENCHMARK.md) with
Balanced effort. The site generates the input incrementally, measures both
archive formats and compares every restored byte. The test checks the exported
JSON for the expected input, disk storage, successful verification, archive
byte counts and consistent timings. The export is attached to the Playwright
result. Keep a copy from `test-results/` before running Playwright again if
you want to compare runs. Performance depends on the browser, system and
other activity during the run.

## Folder restoration

The other two tests exercise **Compress to folder** and **Restore to folder**
with ZIP and .harsh. They replace the operating system folder dialog with
handles to Chromium's origin-private file system. Chromium handles file
reads, writes, worker transfers and quotas. These tests do not exercise a
native folder dialog or the permission prompt for an external drive.

The input folder contains an empty subfolder and a binary file. Each of the
1,000 pieces starts with 300,000 pseudorandom bytes from the same xorshift
sequence as the benchmark, starting at `0x54495441` and continuing across
pieces. The remaining 700,000 bytes repeat the zero-based piece number
modulo 251. This mix exercises both incompressible data and long runs. The
test requires the saved archive itself to exceed the 256 MiB download cap.

After the app verifies and restores the saved archive, the test regenerates
one piece at a time, checks every byte of both source and restored files
and inspects the directory structure. The test prints actual archive sizes.
All three tests check for leftover staging files. Passing these cases gives
evidence for these inputs and this browser only. See [disk limits](DISK.md)
before selecting a larger archive.
