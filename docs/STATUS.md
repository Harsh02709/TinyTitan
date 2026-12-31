# Development status

- ZIP32 Store/DEFLATE and .harsh v1 work in Chromium. Both compare every restored byte before download. The C++20 CLI supports v1, including the independent golden fixture.
- Follow the README build sequence. Linux GCC 14 release and sanitizer CTests passed. Node 24 tested Python ZIP interchange and byte-identical native/WASM archives in all five shared presets. Chromium tested downloads, cancellation and corrupt archives at /TinyTitan/. Other browsers and Windows remain untested.
- Next, add bounded disk output and directory extraction in `web/worker.ts` and `web/app.ts`. Downloads currently use up to 256 MiB of payload and restore individual files only.
- GitHub Pages is disabled.
