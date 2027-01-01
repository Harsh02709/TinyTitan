# Native TinyTitan

The CLI reads and writes TinyTitan archives (`.harsh`). It works offline.
Use the browser for ZIP.

## Build and check

On Linux, install a C++20 compiler, CMake 3.20 or newer, ICU development
headers and libraries, and Python 3.9 or newer for tests. On Debian or
Ubuntu the packages are `build-essential cmake libicu-dev python3`.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel 2
ctest --test-dir build --output-on-failure
build/tinytitan version
```

To check for invalid memory access and undefined behavior with GCC on Linux,
use a separate directory.

```sh
cmake -S . -B build-check -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_CXX_FLAGS="-O1 -g -fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer -fno-pie -no-pie"
cmake --build build-check --parallel 2
ctest --test-dir build-check --output-on-failure
```

For a separate 64-bit size and offset check, allow 13 GiB free in the build
directory and run `python3 native/test_large.py build/tinytitan`. This
optional test generates 4 GiB plus one byte of zeros with markers crossing
the 1 MiB, 2 GiB and 4 GiB boundaries. It compares every restored byte from
both a Fast archive and an independent stored archive whose payload and
footer offsets cross 4 GiB. The temporary files are removed on normal exit.
The compression ratio reflects the deliberately repetitive input.

For a separate [volume test](#split-and-rejoin-an-archive), allow 17 GiB free
and run `python3 native/test_large.py build/tinytitan --volumes`. It builds the
independent stored archive, splits it at 2,147,483,647-byte intervals and
compares every reassembled byte. It then extracts the reassembled archive and
compares the restored file against the 4 GiB + 1 byte original.

### Windows build

A successful [Windows workflow](../.github/workflows/windows.yml) on
`main` provides a `TinyTitan-Windows-x64` artifact for seven days. Extract
the whole ZIP to a trusted folder. The package uses the 64-bit Visual C++
runtime and includes ICU 78.1 with its license. These builds are unsigned.

Use the Visual Studio 2022 Developer PowerShell with the C++ desktop
workload, CMake, Python 3 and vcpkg. Set `VCPKG_ROOT` to the vcpkg checkout.
From the project root, run

```powershell
& "$env:VCPKG_ROOT/vcpkg.exe" install icu:x64-windows
cmake -S . -B build -G "Visual Studio 17 2022" -A x64 "-DCMAKE_TOOLCHAIN_FILE=$env:VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake"
cmake --build build --config Release --parallel 2
ctest --test-dir build -C Release --output-on-failure
./build/Release/tinytitan.exe version
```

Keep the ICU DLLs beside the executable. The CLI accepts Unicode arguments
and uses wide Windows console output for entry names. Redirected listings
use UTF-8. The MSVC manifest opts into long paths on systems that already
support them. Use short source and destination roots where limits apply.

## Round trip

This example uses a new temporary directory so repeated runs leave earlier
results intact.

```sh
tool="$PWD/build/tinytitan"
example=$(mktemp -d)
cd "$example"
printf 'abc' > a.txt
"$tool" compress tiny.harsh a.txt
"$tool" list tiny.harsh
"$tool" test tiny.harsh
"$tool" extract tiny.harsh restored
cmp a.txt restored/a.txt
"$tool" benchmark --preset maximum a.txt
```

The literal bytes `61 62 63` use stored mode. The payload is four bytes
with its leading mode byte. Headers, the UTF-8 path, checksums and footer
bring the archive to 61 bytes. The [fixture](../tests/golden.hex) records
the complete example in hexadecimal. [CLI tests](../native/test_cli.py)
build the same bytes using Python's binary packing and CRC32 functions.

## Inputs and results

- `compress [--preset NAME] new.harsh input...` accepts files and named
  folders. Each root keeps its base name. Recursive scans include dotfiles
  and empty folders. The CLI sorts paths by UTF-8 bytes. It preserves file
  bytes and names. It omits permissions, modification times, ownership and
  extra metadata. Keep the source tree unchanged during the operation.
- `list archive` validates structure, paths and metadata and prints each
  entry's type, byte length and name. It skips payloads.
- `test archive...` decodes every block and checks both block and file CRC32
  without writing output. The first failure stops the batch. The Windows
  desktop app runs this command for [Check integrity](WINDOWS.md#get-started).
  A checksum can detect damage. Anyone able to edit the archive can also
  recalculate checksums.
- `extract archive new-directory` checks metadata first, then writes a
  fresh tree while checking each payload. Use a trusted parent directory
  with enough disk space. Keep the original archive until you check the
  restored files.
- `benchmark [--preset NAME] input...` runs a single local round using a
  temporary archive. Preparation includes the directory scan. Compression
  includes file reads, encoding and output. Decode includes archive reads,
  parsing and checksum verification. Comparison measures reopening and
  rereading the originals and comparing their bytes in memory. Speeds use
  decimal MB of source data per second. Total time ends before cleanup.

Presets are `fast`, `balanced` (default), `maximum`, `ultra` and `automatic`
(`auto`). See [block encoding](CODEC.md) for search limits and selection.

## Process separate archives together

Use `compress` to bundle several inputs in **one** archive. To make a
separate archive per input, use `batch-compress [--preset NAME] new-folder
input...`. Restore each archive into its own subfolder with
`batch-extract new-folder archive...`. Continue the temporary example above
with a text file and a folder that contain the same filename.

```sh
mkdir art
printf 'level two' > art/a.txt
"$tool" batch-compress --preset fast packed a.txt art
"$tool" test packed/a.txt.harsh packed/art.harsh
"$tool" batch-extract unpacked packed/a.txt.harsh packed/art.harsh
cmp a.txt unpacked/a.txt/a.txt
cmp art/a.txt unpacked/art/art/a.txt
```

The outer subfolder takes the archive's filename with a final `.harsh`
removed when present. The inner tree preserves the original names. The CLI
checks each archive's signature regardless of extension. Duplicate, unsafe
or overlong output names stop the job. Choose different input basenames or
run separate batches. Both batch commands publish the entire new folder
only after all checks pass. A failure in a later input leaves the requested
destination absent.

## Split and rejoin an archive

Use the CLI when one archive exceeds a transfer or media size limit.
`split PART_BYTES archive.harsh new-folder` makes a volume set from an
existing archive. Transfer the whole set, including `volumes.txt`. Collect
all parts in a dedicated folder with no other files, then use
`join parts-folder new.harsh` to recreate the archive outside that folder.
Keep the input unchanged during each command. Allow disk space for a
complete copy. Recipients can also [open the parts in the browser](DISK.md#open-a-split-archive)
and restore files directly from sets up to 4 GiB.

Try the [61-byte example](#round-trip) with four parts of 16, 16, 16 and
13 bytes. For a larger transfer, use `104857600` for 100 MiB parts.

```sh
"$tool" split 16 tiny.harsh pieces
"$tool" join pieces joined.harsh
cmp tiny.harsh joined.harsh
"$tool" extract joined.harsh from-pieces
cmp a.txt from-pieces/a.txt
```

The [implementation](../native/volumes.cpp) preserves the v1 archive byte
for byte. A boundary can fall inside a block or header. It streams data
in 256 KiB buffers and checks the closed output against the input bytes.
Both commands also decode and check the complete archive before publishing.
A missing, truncated or damaged part stops the join. Replace the affected
part from the same original set and retry. Keep the originals until the
transfer and restoration have been verified. There is no redundancy for
reconstructing missing data.

### Volume layout

- `part-0001` through at most `part-4096` contain consecutive raw archive
  bytes. Each part has the requested length except for a possibly shorter
  final part. The length must be from 1 to 4,294,967,295 bytes.
- `volumes.txt` is ASCII, capped at 65,536 bytes. Its first line contains
  four tab-separated fields, `TTVOLUMES`, `1`, total archive bytes and
  requested part bytes. One line per part follows in ascending order,
  containing its CRC-32 as an unsigned decimal integer. All numbers use
  decimal digits without signs or leading zeros. Each line ends in LF.
- The number of parts is the archive size divided by the requested length,
  rounded up. The reader derives part names from this count. No paths are
  read from the manifest. Extra entries and links are rejected. Checksums
  detect accidental corruption and provide no authentication.

## Safety and limits

[The writer](../native/archive.cpp) reads up to 1 MiB per block and calls
the same codec used in WebAssembly. Before publishing an archive it decodes
each block and compares every byte with the original file. The reader
builds a bounded index of offsets and lengths, then revisits those offsets
one block at a time. Memory grows with names and block count. The native
limits are 16 GiB of total decoded data, 1,000,000 blocks, 10,000 entries
and 50,000 paths counting implied directories. Multi-archive commands share
these limits across the batch. Use `list` before extracting an unfamiliar
archive.

[Path checks](../native/paths.cpp) split names on slashes and insert
components into a tree keyed by Unicode case folding and NFC normalization.
A second spelling of the same key is rejected, as is a file with children.
Paths allow up to 64 components, 255 UTF-8 bytes per component and
1,024 bytes overall. Links, device names, traversal and non-portable names
are unsupported. Filesystem limits may be stricter.

Commands that produce files stage their result beside the requested destination.
A no-replace rename publishes completed output. Existing destinations and
filesystems without this rename capability cause a failure. Errors return
a nonzero exit code. An abrupt termination can leave a hidden
`.tinytitan-*` staging directory. Check for incomplete data before deleting
it. The CLI test suite runs on Linux and Windows x64.
