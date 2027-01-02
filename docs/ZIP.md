# ZIP support

TinyTitan writes single-volume ZIP32 archives. Paths use UTF-8, with a trailing
slash for directory records. Each entry carries CRC-32 of the selected bytes.
The ZIP timestamp is fixed at 1980-01-01. The writer preserves paths and file
contents only. Permissions, ownership and original timestamps are omitted.

The table lists writer settings. **Maximum** in the browser uses the
**Ultra** row for ZIP, then [compares it with .harsh](DISK.md#maximum).
Fast and Balanced use the matching rows.

| Writer setting | Per-file selection |
| --- | --- |
| Store | Copy bytes without compression. |
| Fast | Try level 1 on the first 16 KiB. Store if the result is at least 99% of the sample size, otherwise use level 1. |
| Balanced | DEFLATE level 6. |
| Maximum | DEFLATE level 9. |
| Ultra | Measure level 6 and 9 output including the 16-byte descriptor. Pick the smallest of those and Store, preferring Store on ties, then level 6. |
| Automatic | Sample up to 16 KiB each at the start, middle and end with level 1. Store at 99% or more, use level 1 below 10%, otherwise level 6. Short samples may overlap. |

All presets store empty entries. Presets change effort, and files can grow.
Selection time counts toward compression. Ultra runs two encoders during
selection, retains only byte counts, then writes the chosen encoding.
For files larger than 256 KiB, the worker reports each full-file selection
or Store CRC pass separately before resuming the archive progress meter.

## Data flow

In `web/zip.ts`, the worker reads 256 KiB slices, updates the CRC and feeds
raw DEFLATE through fflate. It waits for the output sink between slices. A
DEFLATE local header defers its CRC and lengths to a signed data descriptor
after the compressed stream. Store makes a separate checksum pass to include
those values in the header and checks for changes while writing. The final
central directory records sizes and offsets for direct entry access.

The reader bounds and parses the central directory before trusting any file
offset. In physical order, the local headers, bodies and descriptors must tile
the region before the directory exactly. Paths and declared sizes must agree.
Special files, conflicting names and alternate Unicode paths are rejected.
This includes link and device metadata in PKWARE Unix and ASi Unix extra
fields, even when it appears in just one header. Empty entries must have a
zero CRC. DEFLATE requires a stream even for an empty file or directory.
The reader accepts valid UTF-8 paths with or without the UTF-8 flag. Legacy
encodings, split archives, encrypted entries, self-extractors, ZIP64 and
methods other than Store and DEFLATE are unsupported.

Entry reads use the browser's `DecompressionStream('deflate-raw')` for DEFLATE.
The reader feeds at most 8 KiB per transform, checks decoded length before
yielding a chunk, and checks final size and CRC at end of stream. Consume each
entry to completion before accepting the data. CRCs detect accidental damage
and provide no authentication. The worker also compares new archives byte for
byte against the selected inputs, including any [approved copies](COPIES.md).

The ZIP layer permits 10,000 entries, a 16 MiB central directory and 1,024
UTF-8 bytes per path excluding the directory marker. Lengths and offsets must
fit below the ZIP64 sentinel (4,294,967,295). Browser download and extraction
budgets can be smaller. See `web/common.ts` and `web/jobs.ts`.

Run `npm test` with Python 3 available. The ZIP tests use Python's `zipfile`
to check both directions, including streamed descriptors and nested Unicode
names, and exercise invalid archives and interrupted writes.
