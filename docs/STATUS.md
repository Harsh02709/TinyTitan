# Development status

- ZIP32 Store and DEFLATE work in a dedicated worker. Compression compares every decoded byte. Extract validates selected files before individual downloads.
- Run `npm ci && npm test && npm run build && npm run browser` with Node 24, Python 3 and Playwright Chromium installed. Preview with `npm run preview` at /TinyTitan/.
- Tested on Linux with Python zipfile and Chromium at desktop and emulated mobile widths. Other engines and Windows remain untested.
- Next, connect the portable codec to `web/worker.ts` and verify cross-runtime archives. Downloads currently use memory and extraction does not write directories.
- GitHub Pages is disabled.
