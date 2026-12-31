# TinyTitan

A local-first file and folder compressor. Choose files, drop a directory or try
the sample. The browser builds a ZIP, reads it back and compares the restored
bytes before offering a download. Use Extract to inspect paths, check CRC-32
and download selected files. No service receives the input.

## Develop and test

Use Node.js 24 with npm, and Python 3.10 or newer. From the repository root run

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run browser
npm run preview
```

Open `http://127.0.0.1:4173/TinyTitan/`. Only `dist/TinyTitan/` contains the
static site. Use `CHROMIUM_PATH` to test an existing Chromium executable.

See [ZIP support](docs/ZIP.md) for the byte layout, supported methods, presets
and limits. Use a browser with raw DEFLATE streams. Downloads are limited to
256 MiB. Directory drops preserve empty folders. The standard folder input can
omit them. Individual downloads keep the basename only.

Made By Harsh Khatri ([Harsh02709](https://github.com/Harsh02709))
