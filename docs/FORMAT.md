# TinyTitan Archive v1

A `.harsh` archive is an eight-byte header, zero or more entries and a
17-byte footer. Integer fields are unsigned and little-endian. Byte offsets
start at zero. No padding or trailing data is allowed. File contents, relative
paths and directory entries are preserved. Times, owners, links and filesystem
permissions are omitted.

## Layout

| Field | Bytes | Value |
| --- | ---: | --- |
| Signature | 6 | `48 41 52 53 48 1a` (ASCII `HARSH` then hex `1a`) |
| Version | 1 | 1 |
| Flags | 1 | 0 |

Read the next byte as an entry type or the footer marker. Repeat the following
record for each file and directory.

| Entry field | Bytes | Value |
| --- | ---: | --- |
| Type | 1 | 1 for a regular file, 2 for a directory |
| Name length | 2 | Path length in bytes |
| Name | variable | UTF-8 relative path without trailing slash or terminator |
| Size | 8 | Decoded byte count, zero for a directory |
| Blocks | variable | Stop when the sum of decoded lengths equals Size |
| Entry CRC | 4 | CRC-32 of all decoded bytes in order |

An empty file or directory has no blocks and an entry CRC of zero. For each
block, read a 12-byte descriptor followed immediately by its encoded payload.

| Block field | Bytes | Value |
| --- | ---: | --- |
| Raw length | 4 | 1–1,048,576 and at most the remaining decoded size |
| Packed length | 4 | 2 through raw length + 1, including the tag |
| Block CRC | 4 | CRC-32 of this block's decoded bytes |
| Payload | packed length | One representation tag followed by encoded data |

[Block coding](CODEC.md) defines the tags, bit order, run lengths, match
tokens, Huffman tables and termination rules. Every block starts with an empty
history. The writer normally fills 1 MiB blocks and ends with the remainder.
In the browser, **Advanced settings** can also use 64 KiB or 256 KiB
blocks. This changes the frequency of history resets and the number of
block headers. The codec's fixed 8 MiB WebAssembly allocation stays the
same. A reader must accept shorter blocks anywhere. The Store preset forces tag 0.
Other presets use the shared encoder, which can also select tag 0. Preset
choices require no decoder settings.

| Footer field | Bytes | Value |
| --- | ---: | --- |
| Marker | 1 | `ff` |
| Count | 4 | Number of explicit entries, including directories |
| Metadata CRC | 4 | CRC-32 over every entry, excluding block payloads |
| Offset | 8 | Absolute byte offset of the footer marker |

CRC-32 uses the reflected polynomial `edb88320`, initial register `ffffffff`
and final XOR `ffffffff`. The metadata checksum covers the concatenation of
entry types, path lengths, names, sizes, block descriptors and entry CRCs in
archive order. Skip every payload including its tag, and exclude the archive
header and footer. These checks detect accidental corruption. They cannot
authenticate an archive or protect against deliberate changes.

## Reading safely

Validate the signature, version and flags before reading entries. Reject
unknown values. Check lengths against remaining bytes before seeking, copying
or allocating. Keep offsets and sizes as unsigned 64-bit values or check their
range before converting them. The browser reads 64-bit fields with BigInt
and uses exact numeric offsets within its checked budget. Only bounded block
lengths cross into the WebAssembly codec.

Build the directory in memory from a metadata pass. Compute successive block
offsets by adding 12 and the validated packed length. Check the count, metadata
CRC, offset and exact end of input. This layout lets writers emit archives
without seeking and readers decode only selected entries. A directory listing
does not check payload integrity. Verify block lengths and CRCs on decode,
then compare the final entry CRC before accepting the restored file. Any
mismatch, unsupported field, invalid code, missing byte or surplus data fails
the operation. A later incompatible layout needs a new version number.

The browser groups adjacent small, CRC-checked blocks into chunks of up to
64 KiB for downloads and disk writes. A stream of one-byte blocks therefore
needs only one output chunk per 65,536 bytes. Larger blocks pass through
individually. Consumers must still read to the end for the file CRC.

The reference implementations enforce the following bounds.

- At most 10,000 entries, 50,000 nodes including implied directories,
  1,000,000 blocks and 16 GiB of total decoded data. Browser job limits
  can be lower.
- Each path has 1–1,024 bytes and at most 64 nonempty components of 1–255
  bytes each. Use `/` exclusively as a separator. Reject dot components,
  trailing dots and spaces, control and bidirectional control characters,
  Windows device names and characters forbidden in portable paths.
- Paths are unique. Keep original spelling, including Unicode, and reject
  case or normalization collisions and file/directory conflicts. Implied
  parents may have explicit directory entries. Compare paths according to
  the host's Unicode and filesystem constraints before creating output.
  For example, `ẞ/a` and `ss/b` conflict because their parent directories
  differ only in Unicode case folding.

## Golden example

[The 61-byte fixture](../tests/golden.hex) holds `a.txt` containing exactly
`61 62 63`. The entry begins at offset 8. At offset 24 its block descriptor
gives raw length 3, packed length 4 and CRC `352441c2`. The payload at 36 is
`00 61 62 63`. The entry CRC at 40 matches the block CRC. At 44 the footer
records one entry, metadata CRC `4a640d6e` and offset 44.

After building the CLI and WebAssembly module, run `npm test` from the
repository root to check the fixture and cross-runtime archive bytes.
`ctest --test-dir build --output-on-failure` also checks an independent
Python writer against the fixture and the native decoder.
