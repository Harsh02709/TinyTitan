# TinyTitan block coding

Each block is independent. The enclosing archive supplies the compressed length
(including the mode byte), decoded length and integrity checks. An empty file has
no blocks. Decoded length is 1 through 1,048,576 bytes. A stored block can be at
most one byte larger than its decoded length.

The first byte selects a representation.

| Tag | Payload |
| --- | --- |
| 0 | Exactly the declared number of raw bytes |
| 1 | Runs of equal bytes |
| 2 | Fixed-width LZ77 symbols with extra bits |
| 3 | Canonical Huffman code lengths followed by LZ77 symbols with extra bits |

A run stores a positive length followed by one data byte. Length uses minimal
unsigned LEB128, at most three bytes. Each byte gives seven count bits, starting
with the low seven. Bit 7 means another byte follows. For example, `01 80 04 2a`
restores 512 copies of `2a`.

## LZ77 tokens

Read bits most significant first, starting at the high bit of the next byte.
The first alphabet has 266 symbols. Values 0–255 emit one literal byte.
For a match, decode the remaining fields in this order.

1. Subtract 256 from the first symbol to get class `l` in 0–9.
2. Read `l` bits as `u`. Match length is `2 + 2^l + u` (3–1,025).
3. Read a distance symbol `d` in 0–15.
4. Read `d` bits as `v`. Distance is `2^d + v` (1–65,535).

Reading zero bits gives zero. Copy one byte at a time from the given distance
behind the write position, advancing after each byte. This permits overlapping
matches. Stop exactly at the declared decoded length. Remaining bits in the
final byte must be zero. Extra bytes, missing bits, unknown symbols, a distance
before the start of this block or an overrun of either buffer are errors.

**Fixed codes.** First symbols use nine bits, distance symbols four bits.

**Canonical codes.** Tag 3 starts with 266 four-bit widths in first-symbol order
followed by 16 four-bit widths in distance order. These occupy 141 bytes, high
nibble first. Zero means unused. Assign codes in order of increasing width, then
increasing symbol. Start at zero. After each assignment increment the code and,
when the next width increases, shift left by the difference. Require a complete
prefix tree for each alphabet with two exceptions. A single used symbol has
width one and code 0. A distance alphabet with no used symbols is allowed for
literal-only data. Extra bits are always verbatim.

## Worked block

The bytes for `abcabcabc` become `02 30 98 8c 70 20 60`. The fixed stream holds
three literals and a match of length 6 at distance 3, followed by five zero
padding bits.

```text
001100001 001100010 001100011 100000010 00 0001 1 00000
    a         b         c        258    u    d  v  pad
```

The first match copy produces `abcabc`. Its next three reads use the bytes just
written and complete the block. Reproduce this vector from the repository root
with `cmake -S . -B build && cmake --build build --target codec_test && ctest --test-dir build -R '^codec$' --output-on-failure`.
The test also constructs canonical streams by hand.

## Choosing a representation

The encoder scans runs, then hashes triples of bytes into a table of the most
recent positions. Each position points to the previous position in the same
bucket via a circular array. Entries beyond the window are never followed.
A search compares actual bytes and keeps the longest match. The window resets
between blocks. Both hash tables contain 65,536 32-bit entries each.

The table lists engine presets. Browser **Maximum** uses **Ultra** for
.harsh and [compares the result with ZIP](DISK.md#maximum). The [native
CLI](NATIVE.md) exposes Maximum and Ultra separately.

| Engine preset | Match search |
| --- | --- |
| Fast | One candidate per position, early fallback on low sample repetition |
| Balanced | Up to 16 candidates |
| Maximum | Up to 64 candidates |
| Ultra | Try Balanced, Maximum and a 256-candidate parse with one-byte lookahead for matches shorter than 32 bytes. Keep the smallest result |
| Automatic | Sample three regions and select a depth as described below |

Fast and Automatic sample blocks of at least 8,192 bytes. They count exact
triple hits in a direct-mapped table across 1 KiB at the beginning, middle and
end. With at most three hits, skip LZ77. Otherwise Automatic uses Fast below
460 hits, Maximum above 2,150 hits and Balanced in between or on small blocks.
Sampling can miss compressible sections. A winning run stream of five bytes
or fewer ends the search early.

For each parse, count symbols and extra bits. Construct a Huffman tree by
joining the two least frequent roots until one remains. If the depth exceeds
15, halve all nonzero weights rounding up and try again. The size comparison
includes tables, padding and the mode byte. Raw wins ties with compressed forms.
The archive and block headers can still make the result larger than the input.

For block length *n* and search depth *k*, greedy parsing costs O(*n k*) since
the longest match advances by at least the length examined for each candidate.
Lookahead adds a bounded extra search at short matches. Huffman construction
uses a quadratic scan over a fixed alphabet on each pass. The decoder takes
linear time. The codec uses two bounded I/O buffers, at most one four-byte token
per input byte and the hash tables. The WebAssembly build reserves 8 MiB of
linear memory for the entire instance. It has no imports. Use one call at a
time and copy results out before reusing a buffer.

Only consume decoded bytes after a successful return and integrity check.
Bit damage can yield a structurally valid stream with different content.
