# TinyTitan for Windows

The desktop app and its command-line companion create, check and extract local
`.harsh` v1 archives. Use the website for ZIP and versioned backups.

## Get started

Open **Actions → Test Windows tools** in the TinyTitan repository. Choose a
successful run on `main` that includes the desktop app. Download the
`TinyTitan-Windows-x64` artifact and extract the whole ZIP into a trusted
folder. Keep `TinyTitanDesktop.exe`, `tinytitan.exe`, both ICU DLLs and the
ICU license together. The package is unsigned and requires the 64-bit
Visual C++ runtime.

1. Open `TinyTitanDesktop.exe`. Pick **Compress together**, **One archive
   per item**, **Extract archives** or **Check integrity**.
2. Drag files or folders from Explorer into the window. You can also use
   **Add files** and **Add folder**. For extraction or integrity checks,
   add archive files only.
3. For **Check integrity**, click **Check integrity** and wait for the
   result. No preset or destination is needed. The tool decodes every
   block and checks its CRC and the file CRC without writing output. A
   damaged archive stops the check. Try individual archives to isolate a
   problem. Checksums detect accidental damage and cannot prove authenticity.
4. For compression, choose a preset. Balanced is the default. Ultra compares
   several encodings and can take longer.
5. For compression or extraction, use **Browse** to choose a destination.
   Enter a new, unused name.
   **Compress together** adds `.harsh` if needed. The other two actions
   create a new folder. Extracting multiple archives creates a separate
   subfolder for each.
6. Choose **Compress** or **Extract** and wait for the result message.
   The window stays responsive while the companion tool runs. You must
   let the job finish before closing the window.

To open the app with files already selected, pass their paths on the
command line. If all paths end in `.harsh`, extraction is preselected.
Use `--compress`, `--extract` or `--check` before the paths to specify the
action. Opening files this way still requires a button press.

## Optional File Explorer actions

Keep the app in a trusted local folder without percent signs. In TinyTitan,
choose **Explorer... → Enable** to add **Compress with TinyTitan** for a
file or folder and **Extract with TinyTitan** for a `.harsh` file. On
Windows 11, look under **Show more options**. The command opens the app
with one input selected. Use the desktop app directly for a batch.

TinyTitan also becomes an **Open with** choice for `.harsh`. Windows leaves
the current default app in place. Choose your preferred default in Windows
Settings if needed. Only the current Windows account is affected.

Choose **Explorer... → Remove** before moving or deleting the portable folder.
If a different copy has already registered its actions, remove them from
that copy first. If Explorer still shows the old choices, reopen its window.
The registration test uses a temporary registry key outside the shell's
file associations.

## Limits and recovery

The app accepts up to 256 top-level items. Reduce the selection if the
combined paths exceed the Windows command-line limit. A job can include up
to 10,000 entries and 16 GiB of decoded data across all inputs. Archive
entries preserve names, folder structure and file contents. Times, file
permissions and ownership are omitted. Links and reparse points are
unsupported.

The companion tool stages output next to the chosen destination. It checks
new archives against the source bytes and verifies checksums during
extraction. A conflicting name or a failed check stops the whole operation.
Keep originals until you verify the restored files. After a power failure,
check the destination for incomplete `.tinytitan-*` temporary folders.
Keep source and destination folders unchanged during a job.

## Build and check

Follow the Windows build commands in [NATIVE.md](NATIVE.md#windows-build).
The Windows CMake build places the app alongside the CLI. Run the desktop
check separately with

```powershell
ctest --test-dir build -C Release -R 'windows_desktop|explorer_registration' --output-on-failure
```

The desktop check starts a hidden dialog with `--smoke-test`. It sends a
simulated Windows folder drop with Unicode names, checks the selection and
confirms that a second drop is ignored while compression is running. It
checks the archive without a destination and requires a checksum failure
when a damaged copy joins the selection. The dialog must reject existing
archive and folder names. The test then restores the intact archive to a
fresh folder, compares the file bytes, checks the empty subfolder and
cleans up. The registration check uses a temporary registry key.

For a hands-on check, drag a folder from Explorer and repeat with **Add
folder**. Try cancelling both pickers. Choose a destination where you
cannot write and confirm the app reports a failure and leaves the input
intact. Retry in a writable location and verify the restored tree.
