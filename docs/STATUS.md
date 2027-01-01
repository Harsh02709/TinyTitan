# Development status

- ZIP32 and .harsh v1 support verified downloads, disk output, path search and integrity checks. All browser block sizes interoperate with the native reader. Versioned Backup compares adjacent snapshots and restores selected paths to ZIP or a new folder.
- The CLI splits and rejoins existing v1 archives. Extract → Open parts reads native sets up to 4 GiB. Chromium restored a five-part native archive and matched all 270,532,611 original bytes. The Linux CLI rejoined a three-part archive over 4 GiB and restored all 4,294,967,297 bytes. See docs/DISK.md and docs/NATIVE.md.
- Use README.md for build and test commands. Linux GCC 14 release and sanitizer CTests passed. Node 24 passed 48 tests and Chromium passed 32. Firefox 151 and WebKit 26.5 each passed four split archive checks and seven backup checks including offline selective restore. Phone widths are emulated.
- Linux Chromium verified both 1 GB game log archives and restored both 1 GB mixed-data trees. Folder tests used real browser storage with a substituted picker. See docs/LARGE.md and docs/COMPARISON.md.
- Windows x64 runs five CTests and checks the portable package. The hidden desktop test now simulates a Unicode folder drop, ignores drops during compression, rejects existing destinations, detects corruption and verifies empty-folder restoration.
- [GitHub Pages](https://harsh02709.github.io/TinyTitan/) is live. Chromium matched all 72,704 sample bytes for ZIP and .harsh online and after an offline reload. Repeat with `npm run check:live`. Releases use the [manual workflow](OFFLINE.md#publish).
- Next, verify interactive Windows pickers, permission errors and actual Explorer drag-and-drop on a desktop using docs/WINDOWS.md and native/windows/desktop.cpp.
