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
