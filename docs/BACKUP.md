# Versioned Backup

Open **Versioned Backup** from Compress. Choose a folder or a group of files
for the first version, then download the `.ttbackup` file. To add a version,
choose the complete folder or group again. Files omitted from that selection
are absent from the new version. **Open backup** loads a previous download.
An update creates a fresh download and never writes to the source. Keep the
earlier file until you have tested the new copy. Leaving the screen clears
any unsaved work.

Choose a version and **Restore as ZIP**. The worker checks file CRCs,
builds a ZIP, reopens it and compares every restored byte before offering
the download. Open the ZIP with a standard extractor or use Extract here.
An imported backup can be checked for damage. It does not prove who wrote
the data. A damaged shared chunk can affect multiple versions.

Relative paths, explicit directories and file contents survive. The basic
folder input can omit empty directories. Drop a directory to include them.
Timestamps, permissions, links and ownership are omitted. This browser
workflow holds bounded data in memory and supports 32 versions, 4,096 total
items and 64 MiB of logical file data across all versions. Actual working
memory includes copies, index data and compression buffers.

## How sharing works

Each file starts a fresh sequence of 65,536-byte pieces with a possibly
shorter last one. For each piece, the writer looks up its CRC-32 and compares
the length and **every byte** against up to eight candidates. Only an exact
match reuses the earlier chunk number. A full bucket can cost sharing, but
never substitutes unequal bytes. The expected work is linear in the input
size. A one-byte edit changes only its own chunk. Insertions can shift later
boundaries and reduce sharing.

Every build decodes all versions and compares their paths, types, sizes and
contents with the inputs. For an update, the previous inputs come from the
checked older backup. The browser also compresses each full snapshot into an
independent Balanced `.harsh` archive, counting its complete encoded size.
The results separate three measurements.

- Reused bytes equal logical bytes minus stored chunk bytes before compression.
- Net codec savings equal stored chunk bytes plus the index size minus the
  size of the final archive including headers.
- The final comparison uses the combined size of the separate archives minus
  the single backup size. Small or different snapshots can make a backup larger.

## Container and recovery

The outer container uses [TinyTitan Archive v1](FORMAT.md) with Balanced
compression. Ordinary v1 readers can extract the index and raw chunks.
The first file is `backup.txt` (at most 2 MiB), followed in order by
`chunks/0`, `chunks/1` and so on. There are at most 5,120 chunks.
The browser rejects a container over 68 MiB.

The index is strict UTF-8. Fields use one tab, lines end in LF and integers
are unsigned decimal without leading zeros. The following example uses
`<TAB>` to mark separators. The first version holds one file containing the
single byte `a`. The second version renames it and adds an empty folder.

```text
TTBACKUP<TAB>1
V
F<TAB>a.txt<TAB>1<TAB>3904355907<TAB>0
V
F<TAB>renamed.txt<TAB>1<TAB>3904355907<TAB>0
D<TAB>empty
```

Each `V` starts a nonempty snapshot. Each `D` declares a directory path.
An `F` contains its relative path, byte count, whole-file CRC-32 and a
comma-separated sequence of chunk numbers. Empty files have zero CRC and
an empty final field. Validate all paths within each snapshot using the
v1 rules. Reject missing or unused chunks, mismatched lengths, unknown
records and excessive logical sizes before reconstructing files. A number
can only reference a raw chunk. No version depends on another version or
on any external file. Concatenate the selected pieces in order and verify
the length and CRC. The reader decodes only the chunks needed for the
chosen version during restore.

## Example

Use **Try three game builds** for a generated track with a rename, a
deletion, a one-byte edit and an exact copy. This deliberately patterned
input uses no external game assets. Run the repeatable tests after the
[usual build](../README.md).

```sh
npx tsx --test tests/backup.test.ts
npm run browser -- tests/backup.spec.ts
```
