# Development status

- ZIP32 and .harsh v1 support verified downloads, bounded disk jobs, searchable paths and CRC checks without output. All browser block sizes interoperate with the native reader. Versioned Backup stores shared chunks inside one self-contained archive.
- Follow README.md for commands. Linux GCC 14 release and sanitizer CTests passed. Node 24 and Chromium passed the full suite. Firefox 151 and WebKit 26.5 passed compatible tests, including offline ZIP and .harsh restores with the server stopped. Help checks cached assets before reporting readiness.
- Linux Chromium restored both 1 GB mixed-data trees using real browser storage with a substituted picker. See docs/LARGE.md. The Linux CLI restored 4 GiB + 1 byte from compressed and independent Store archives.
- Windows x64 CI passed the desktop round trip and registration check. The new Check integrity action and malformed registry value cases cross-compiled with MinGW. Test these with the Windows workflow. Explorer actions require opt-in. Native dialogs, drag-and-drop and menu behavior still need hands-on Windows testing.
- GitHub Pages remains disabled (HTTP 404). Select GitHub Actions as the Pages source and run the manual release on main as described in docs/OFFLINE.md.
- The web results bound rounded percentages for tiny changes and near-total savings. The independent command benchmark in native/compare.py checks TinyTitan, Python ZIP and optional 7-Zip. See docs/COMPARISON.md for timings and limitations.
- Next, make individual versions easier to inspect and restore in web/backup.ts.
