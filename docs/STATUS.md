# Development status

- ZIP32 and .harsh v1 support verified downloads, disk output, path search and integrity checks. All browser block sizes interoperate with the native reader. Versioned Backup compares adjacent snapshots and restores selected paths to a verified ZIP or a fresh folder. The .ttbackup layout is unchanged.
- Use the build and test commands in README.md. Linux GCC 14 release and sanitizer CTests passed. Node 24 passed 43 tests and Chromium passed 25. Firefox 151 and WebKit 26.5 passed snapshot search and ZIP restore checks at emulated widths. Offline checks cover both formats with the server stopped.
- Linux Chromium verified both 1 GB game log archives and restored 1 GB mixed-data trees using real browser storage with a substituted picker. See docs/LARGE.md. The Linux CLI restored 4 GiB + 1 byte from compressed and independent Store archives. See docs/COMPARISON.md for command benchmarks.
- Windows x64 CI passed Check integrity, the desktop round trip, Explorer registration checks and portable package validation. Explorer integration requires opt-in. Native dialogs, drag-and-drop and menu behavior still need hands-on Windows testing.
- GitHub Pages is unavailable (HTTP 404). Select GitHub Actions as the Pages source and run the manual release on main as described in docs/OFFLINE.md.
- Next, preserve empty folders with the read-only directory picker in web/backup.ts and cover cancellation in tests/backup.spec.ts.
