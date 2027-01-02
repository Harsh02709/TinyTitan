# Comparing ZIP and .harsh

Open **More tools → Benchmark** and choose **Run benchmark** for the default 10 MB game
log. Choose **Choose file** to replace the sample with a local file of up to
1,000,000,000 bytes, including an empty file. This uses one browser worker.
Both writers receive exactly the same input under the fixed path `input.bin`.
The path keeps archive header sizes comparable across inputs and avoids
putting a private filename into the test archives.

The benchmark measures size and speed without changing the source or
making smaller media copies. Use **Compress** to save an archive. To match
the comparison in Compress, **Maximum** runs the internal Ultra setting
for each writer. The JSON export records the internal preset name.

## What the numbers mean

- **Preparation** measures input generation once, including temporary writes
  when needed. A custom file already exists, so preparation only checks the
  file reference and size. Actual reads count toward the timed operations.
- **Compress** runs the usual [ZIP](ZIP.md) or [.harsh](CODEC.md) writer,
  including preset selection, headers, output writes and finalization.
  The first use of the WebAssembly codec includes loading it. The archive
  size is the number of bytes in the resulting file, including all overhead.
- **Extract with CRC** includes reopening the archive, parsing metadata,
  decompressing each chunk and checking integrity. Restored chunks go to
  the comparator. The test does not write a separate restored file.
- **Compare bytes** measures the time to re-read the corresponding parts of
  the input and compare all restored bytes. The [comparator](../web/roundtrip.ts)
  reads one source window of up to 1 MiB at a time. A 10 MB file takes ten
  source reads even if DEFLATE emits thousands of small chunks. It checks
  four bytes at a time, then every trailing byte, including across window
  boundaries. Any read, checksum, length or byte mismatch stops the run and
  suppresses the entire report.
- **Round trip** adds the previous three stages. **Full run** includes shared
  preparation and every timed trial, excluding worker startup, reserving
  temporary file handles, final cleanup and report rendering. Timing uses
  `performance.now()`. Throughput divides original decimal MB by stage
  seconds. Empty input has no percentage or rate. A zero-duration stage
  has no rate.

Run one, three or five rounds. ZIP goes first in odd rounds, .harsh first in
even rounds. There is no unreported warm-up. For repeated runs the table
shows the median of each metric separately. Median stage times need not add
up to median total time. **Export JSON** saves individual trials and summary
values. Negative savings indicate growth. The export includes byte counts,
timings, generation settings and methods, omitting paths, payloads and device
identifiers. Compare results from the same device with the same settings and
similar load. Browser memory usage is omitted because a reliable whole-job
peak is unavailable.

## Reproducible samples

Generator version 1 in [benchmark-data.ts](../web/benchmark-data.ts) uses
250,000-byte pages. Choose 10,000,000, 100,000,000 or 1,000,000,000 bytes.
Every run resets a 32-bit xorshift generator to `0x54495441`. Each draw
XORs the state with itself shifted left 13, then unsigned right 17, then left
5, retaining 32 bits after each step. Return the unsigned state. ASCII text
lines span page boundaries and the final line can end mid-record.

| Input | Generation rule |
| --- | --- |
| Game event logs | Advance 1–18 ticks. Select a player out of 64. Move, pick up an item, hit another player or heal. The zone rotates every 1,800 ticks. |
| Repeating text | Deliberately repeat `The quick brown fox jumps over the lazy dog.` followed by LF. |
| Source code | Numbered scoring functions with varying numeric constants. |
| Structured records | JSON lines with a sequential ID, station, temperature and validity flag. |
| Pseudorandom bytes | Use the low eight bits of one draw per byte. |
| Already compressed | Concatenate valid gzip members, one per page. fflate 0.8.4 compresses 320,000 six-bit samples at level 6 with a zero timestamp. Each member includes a TT extra subfield with pseudorandom bytes to fill the page exactly. |
| All zeros | Fill every byte with zero. This is an extreme high-repetition case. |

Inputs through 100 MB use browser blobs and in-memory archive output.
Larger runs require writable origin-private storage and Web Locks. A large
generated input is streamed into temporary storage once. The archives then
reuse one temporary file sequentially. Allow about 3 GB of free space for
a 1 GB trial, including possible write staging. Space and time depend on
the data and browser. A custom input is read directly. **Cancel** terminates
the worker and releases temporary files. Leaving the tool cancels the run.

Run `npm test` to verify generator fixtures, gzip decoding with Node's zlib,
statistics and sanitized exports. After building the site, run
`npm run browser -- tests/benchmark.spec.ts` to check both archive writers,
repeated local-file measurements, downloads and cancellation.
