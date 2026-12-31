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
- `test archive` decodes every block and checks both block and file CRC32.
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

## Safety and limits

[The writer](../native/archive.cpp) reads up to 1 MiB per block and calls
the same codec used in WebAssembly. Before publishing an archive it decodes
each block and compares every byte with the original file. The reader
builds a bounded index of offsets and lengths, then revisits those offsets
one block at a time. Memory grows with names and block count. The native
limits are 16 GiB of total decoded data, 1,000,000 blocks, 10,000 entries
and 50,000 paths counting implied directories. Use `list` before extracting
an unfamiliar archive.

[Path checks](../native/paths.cpp) split names on slashes and insert
components into a tree keyed by Unicode case folding and NFC normalization.
A second spelling of the same key is rejected, as is a file with children.
Paths allow up to 64 components, 255 UTF-8 bytes per component and
1,024 bytes overall. Links, device names, traversal and non-portable names
are unsupported. Filesystem limits may be stricter.

Both operations stage their result beside the requested destination.
A no-replace rename publishes completed output. Existing destinations and
filesystems without this rename capability cause a failure. Errors return
a nonzero exit code. An abrupt termination can leave a hidden
`.tinytitan-*` staging directory. Check for incomplete data before deleting
it. Linux is the tested platform.
