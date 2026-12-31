# Development status

- ZIP32 and .harsh v1 support verified downloads, bounded disk jobs and selective restoration. Benchmark compares both archives on the same bytes. Offline use caches only app assets. Versioned Backup stores shared chunks inside a self-contained v1 archive and restores each snapshot as a verified ZIP. See docs/BACKUP.md for limits.
- Follow README.md for build and test commands. Linux GCC 14 release and sanitizer CTests, Node 24 and Chromium at /TinyTitan/ passed. WebKit on Linux restored both formats and a backup. Directory tests substitute a picker over real origin-private storage. Native OS pickers remain untested.
- The Pages workflow runs tests on pushes to main and pull requests. Manual release requires an administrator to set the Pages source to GitHub Actions. Pages is disabled and the project URL returns HTTP 404. See docs/OFFLINE.md.
- Source verification uses 1 MiB reads. Archive checks now cover Unicode case collisions, Unix ZIP link metadata and bounded output for tiny .harsh blocks. The .harsh v1 fixture remains compatible.
- The CLI also handles batch-compress, batch-extract and multi-archive test with shared limits. Linux release and ASan/UBSan CTests passed. Windows Server 2022 x64 CI built and tested the CLI package. Linux restored 4 GiB + 1 byte from compressed and independently stored archives.
- ZIP reports full-file selection and CRC passes. Browser tests wait for route changes before choosing files.
- Extract searches paths and checks selected CRCs without output. Advanced .harsh block sizes interoperate with native v1. Linux Chromium checked 1 GB generated logs with both formats and restored both mixed-data trees. Reproduce with docs/LARGE.md.
- Next, build and exercise the Windows desktop application in Windows CI.
