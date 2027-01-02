# TinyTitan

[Open TinyTitan](https://harsh02709.github.io/TinyTitan/)

A local-first file and folder compressor. Choose files, drop a directory or try
the sample. The browser builds a ZIP or .harsh archive, reads it back and compares the restored
bytes before offering a download. Use Extract to search paths and download
selected files. **Check integrity** reads their contents and validates CRC-32
without writing output. No service receives the input.

## Choose a compression level

- **Fast** prioritizes speed. Choose ZIP for sharing or .harsh for TinyTitan.
- **Balanced** is the default. It spends more time looking for repeated data.
- **Maximum** builds and verifies both formats on the same files. TinyTitan
  selects .harsh only if it is smaller than ZIP or ZIP exceeds a size limit.
  ZIP wins a tie. [How the comparison works](docs/DISK.md#maximum)

**Preserve original quality** starts on. ZIP and .harsh can save very little
on a photo or video that already uses compression. For smaller images, clips,
PDFs or Office files, turn this option off, adjust quality and review the
[smaller copies](docs/COPIES.md) before archiving. Keep the originals.
An archive made from copies restores those copies exactly.

For a split TinyTitan archive, use **Extract → Open parts**. Choose
`volumes.txt` and all numbered parts together, in any order. You can also
drop the folder. See [split archive limits and recovery](docs/DISK.md#open-a-split-archive).

## Back up a project

**More tools → [Versioned Backup](docs/BACKUP.md)** keeps snapshots together in one
`.ttbackup` file. Unchanged chunks share space after a full byte comparison.
Search each version, see what changed and restore selected items as a
verified ZIP or to a fresh folder on supported browsers. Try **Three game
builds** to see a rename, deletion and one-byte edit. The limits are 32 versions,
4,096 total entries and 64 MiB of input across all versions.

## Compare and work offline

Open **More tools → [Benchmark](docs/BENCHMARK.md)** to measure ZIP and .harsh
on identical bytes. Run one, three or five rounds on a local file or a
repeatable sample, then export the measurements as JSON. Each round checks
all restored bytes. The default is a 10 MB synthetic game log. The separate
[local command comparison](docs/COMPARISON.md) runs the CLI, Python ZIP
and an installed copy of 7-Zip on the same generated inputs.

Wait for **Ready offline** in Help before disconnecting. Reopen the same
address to use the app. See [offline storage and updates](docs/OFFLINE.md).

## Windows desktop

Drag files or folders into [TinyTitan for Windows](docs/WINDOWS.md), choose
one archive or a batch, then select an unused destination. The desktop
application uses the same local `.harsh` tool as the CLI. **Check integrity**
verifies one or several archives without extracting files. Keep the packaged
executables and ICU libraries together. Use the website for ZIP.

## Develop and test

Use Node.js 24 with npm, Python 3.10 or newer, CMake 3.20+, a C++20 compiler,
ICU development headers, Clang and LLD with wasm32 support. Debian 13 packages
include `build-essential python3 cmake libicu-dev clang lld`. From the repository root run

```sh
npm ci
npm run wasm
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
ctest --test-dir build --output-on-failure
npm test
npm run build
npx playwright install chromium
npm run browser
npm run check:site
npm run preview
```

Open `http://127.0.0.1:4173/TinyTitan/`. Only `dist/TinyTitan/` contains the
static site. After a [Pages release](docs/OFFLINE.md#publish), run
`npm run check:live` to check the public site online and offline.
Use `CHROMIUM_PATH` to test an existing Chromium executable. For larger
checks, see the [1 GB browser tests](docs/LARGE.md) and the [native 4 GiB
boundary test](docs/NATIVE.md#build-and-check).

For general sharing use ZIP. For .harsh, recipients need TinyTitan. The
[native CLI](docs/NATIVE.md) can create, list, verify, extract and benchmark
these archives offline. Use [split and join](docs/NATIVE.md#split-and-rejoin-an-archive)
to transfer a large archive in smaller parts. For several independent archives, try
`batch-compress`, `batch-extract` and `test` with multiple paths. See the
[Windows x64 instructions](docs/NATIVE.md#windows-build) for packaged builds.

The [v1 format](docs/FORMAT.md) and [shared C++20
codec](docs/CODEC.md) describe a complete example from bytes to tokens and back.
The browser loads the same block codec as freestanding WebAssembly.

See [ZIP support](docs/ZIP.md) for the byte layout, supported methods, presets
and limits. Use a browser with raw DEFLATE streams. Downloads are limited to
256 MiB. Directory drops preserve empty folders. The standard folder input can
omit them. Individual downloads keep the basename only.
Use **Restore to folder** or **Save tree as ZIP** for folders. See
[browser disk output](docs/DISK.md) for limits and recovery.

Made By Harsh Khatri ([Harsh02709](https://github.com/Harsh02709))
