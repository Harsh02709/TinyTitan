# Development status

- ZIP32 and .harsh v1 support verified downloads, bounded disk jobs and selective restoration. Benchmark compares both archives on the same bytes. Offline use caches only app assets. Versioned Backup stores shared chunks inside a self-contained v1 archive and restores each snapshot as a verified ZIP. See docs/BACKUP.md for limits.
- Follow README.md for build and test commands. Linux GCC 14 release and sanitizer CTests, Node 24 and Chromium at /TinyTitan/ passed. WebKit on Linux restored both formats and a backup. Directory tests substitute a picker over real origin-private storage. Native OS pickers and Windows remain untested.
- The Pages workflow runs tests on pushes to main and pull requests. Manual release requires an administrator to set the Pages source to GitHub Actions. Pages is disabled and the project URL returns HTTP 404. See docs/OFFLINE.md.
- Next, reduce source reads in web/roundtrip.ts and expand archive safety tests.
