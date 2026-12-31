# Development status

- ZIP32 and .harsh v1 support verified downloads, disk output, path search and integrity checks. All browser block sizes interoperate with the native reader. Versioned Backup compares adjacent snapshots and restores selected paths to a verified ZIP or a fresh folder. The read-only folder picker preserves empty directories. The .ttbackup layout is unchanged.
- Use the build and test commands in README.md. Linux GCC 14 release and sanitizer CTests passed. Node 24 passed 44 tests and Chromium passed 28. Firefox 151 and WebKit 26.5 each passed seven backup checks including offline selective restore. Phone widths are emulated. Offline checks cover both formats with the server stopped.
- Linux Chromium verified both 1 GB game log archives and restored 1 GB mixed-data trees using real browser storage with a substituted picker. See docs/LARGE.md. See docs/COMPARISON.md for command benchmarks.
- Native split and join preserve the v1 archive bytes. Linux passed the volume tests including independent parts, malformed inputs, links and existing outputs. The Linux CLI restored 4 GiB + 1 byte from compressed and independent Store archives. See docs/NATIVE.md for the optional volume test.
- Windows x64 CI passed Check integrity, the desktop round trip, Explorer registration checks and portable package validation. Explorer integration requires opt-in. Native dialogs, drag-and-drop and menu behavior still need hands-on Windows testing.
- GitHub Pages is disabled (HTTP 404). Select GitHub Actions as the Pages source and run the manual release on main as described in docs/OFFLINE.md.
- Next, verify the Windows dialogs, folder permissions and drag-and-drop on a desktop using docs/WINDOWS.md and native/windows/desktop.cpp. Volume commands are CLI-only.
