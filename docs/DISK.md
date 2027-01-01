# Browser storage and recovery

Choose **Compress to folder** or **Restore to folder** where available. Select
a parent folder and grant read/write access. TinyTitan creates a new, randomly
named subfolder for each result. A folder picker can also read empty
directories. The fallback file input can omit those directories. Dropping a
folder in a browser with directory entry support preserves them.

## Limits

Downloads have a 256 MiB cap on both input (selected decoded files for
extraction) and generated output, including headers. The browser may need
several copies. Select fewer items if memory runs low. **Extract selected**
offers individual files by basename. **Save tree as ZIP** builds and checks
a Store ZIP containing the selected paths, including empty directories.

Disk jobs cap input or selected decoded bytes at 4 GiB. This is a safety
budget. Available storage, browser support and archive limits can reduce it.
ZIP32 also requires each file and the archive to be smaller than 4,294,967,295
bytes. Both formats allow up to 10,000 entries. Only select high-expansion
files if you expect their listed sizes and have enough free space.

## Open a split archive

Choose **Extract → Open parts** for a [TinyTitan volume set](NATIVE.md#split-and-rejoin-an-archive).
Select `volumes.txt` and every file from `part-0001` through the last part
in the same file chooser. Order does not matter. Alternatively, drop all
the files or the folder that contains them. Keep one set per folder with
no unrelated files or nested directories. For an ordinary ZIP or .harsh
file, use **Choose archive**.

A worker checks the manifest, filenames and lengths first, then reads up to
1 MiB at a time to check each part's CRC-32. It builds a single file view
over the numbered parts and validates the inner v1 archive's directory.
No joined file is written to your device. Leave the parts in place until
you finish. If a part is missing or damaged, replace it from the original
set and select the whole set again.

Passing the part checks confirms that the pieces match the manifest. To
check the files inside, use **Check integrity** or restore the selected
paths. The usual output limits apply. The browser accepts up to 4,096
parts totalling at most 4 GiB before extraction. For larger sets, or to
save a standalone .harsh file, use the native `join` command.

## Check an archive without saving

In **Extract**, search relative paths across all pages. Filtering leaves your
selection unchanged. The count includes any selected items hidden by the
filter. **Select only matches** replaces the selection across all pages.

**Check integrity** decodes up to 4 GiB of selected items in a worker and
discards each chunk after checking it. This works without a folder picker.
A successful check means the selected entries match their embedded checksums.
To verify a backup against the originals, compare the restored bytes too.
If a payload fails, try checking other entries separately.

## Check before use

The worker writes a new archive in chunks to origin-private storage. It awaits
each write, closes and reopens the file, then compares all decoded bytes with
the original inputs. It copies the verified archive to the destination and
compares the saved copy byte by byte. Allow space for both copies. A page lock
keeps active temporary files out of stale-file cleanup. A new visit retries
cleanup after abnormal termination.

Restoration validates the index again, checks the selection against the
previous listing and decodes every selected file through its checksum before
creating the output tree. A second pass writes one file at a time. The worker
reopens each saved file and checks length and CRC-32. Directory entries are
independent items. Selecting a file also creates any implied parents.

The browser does not provide atomic creation of an entire folder tree.
TinyTitan checks each destination before creating it and never intentionally
reuses an existing folder or file. Use a trusted destination and avoid editing
it concurrently. After an interruption, check for incomplete output. Keep
any pre-existing files. TinyTitan leaves the destination for inspection to
avoid deleting files another program might have added. Keep originals until
verification succeeds.
