# Development status

- ZIP32 Store/DEFLATE and .harsh v1 support verified downloads, bounded disk output, tree ZIPs and selective folder restoration. Benchmark compares both archives on the same bytes and exports JSON. Offline use caches only app assets and defers updates while tabs remain open.
- Follow README.md for build and test commands. Linux GCC 14 release CTests, Node 24 native/WASM and Python ZIP interchange and Chromium at /TinyTitan/ passed. Disk tests substitute a picker over real origin-private storage. Native OS pickers and Windows remain untested.
- Next, connect versioned backups in web/app.ts and web/worker.ts and finish the Pages workflow. The Pages URL returns HTTP 404.
