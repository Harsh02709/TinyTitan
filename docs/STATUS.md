# Development status

- ZIP32 Store/DEFLATE and .harsh v1 support verified downloads, bounded disk jobs, selective restoration and tree ZIP export. See docs/DISK.md. The v1 layout and native CLI are unchanged.
- Follow the README build sequence. Linux GCC 14 release CTests and Node 24 native/WASM and Python ZIP interchange passed. Chromium at /TinyTitan/ tested downloads, permission errors, interrupted work, damaged files and directory operations using real origin-private storage with a substituted picker. Native OS pickers and Windows remain untested.
- Next, extend the benchmark in web/app.ts and web/worker.ts and prepare offline caching and Pages. The Pages URL returns HTTP 404.
