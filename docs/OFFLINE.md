# Offline use and Pages

Open the site over HTTPS or on localhost. Wait until **Help** says **Ready
offline**, then reopen the same address when disconnected. Private browsing,
storage limits or browser eviction can affect availability. Keep a separate
copy of your archives.

The build writes a service worker scoped to the directory containing
`index.html`. Its cache name includes that scope and a hash of the worker and
the application assets. Installation downloads a fixed list of scripts, styles,
images, HTML, manifest, third-party notices and WebAssembly. Each request has an
integrity digest. After writing, the worker reads back each cache entry before
accepting the installation. A failed download, missing file or mismatched
release leaves the previous installation in place. Files selected by the user
and generated copies or archives never enter this cache. The cache includes
the separate copy worker. Video and image support still depends on the
browser's installed codecs and APIs.

At startup and when you return to Help, the app asks the active worker to check
its own cache again. If any file is missing, or if the worker cannot confirm
availability, Help reports that the offline copy is unavailable. Reopen
online. If that fails, finish your work, reset local app data and reload.

An update waits until the previous version's tabs close. **Help** reports a
waiting update. Finish current jobs, save results and close every TinyTitan tab
before reopening. Activation removes older versions of this site's cache.
**Help → Reset local app data** unregisters the worker and clears the app
cache, theme preference and unused temporary files. Reopen online for a fresh
installation.

## Verify locally

After the [README build steps](../README.md), run
`npm run browser -- tests/offline.spec.ts`. The tests use the
production build under `/TinyTitan/`. They stop a temporary HTTP server,
reload the site and compare downloaded bytes after ZIP and .harsh round trips.
They also create, download and reopen a versioned backup offline, restore
one changed file and check the downloaded ZIP with a separate reader. Other
cases cover cache contents, a lost write, eviction, reset, a mismatched asset
and an update with a tab still open.

## Publish

The [Pages workflow](../.github/workflows/pages.yml) tests pull requests,
pushes to `main` and manual runs. Source access is read-only during the build.
`npm run check:site` verifies the twelve static files, offline digests, WebAssembly
exports, manifest paths and third-party notices. Only `dist/TinyTitan/` goes
into the Pages artifact. It contains the project root, so the deployed URL
has just one `/TinyTitan/` prefix.

1. The [public site](https://harsh02709.github.io/TinyTitan/) already uses
   GitHub Actions. For initial setup, a repository administrator selects
   **Settings → Pages → Build and deployment → Source → GitHub Actions**.
2. In **Actions → Test and publish TinyTitan → Run workflow**, select `main`,
   check **Publish the tested site to GitHub Pages** and run the workflow.
   Pushes and pull requests only run the tests.
3. Check the deployment job. It requires a passing build, the current tip of
   `main` and an existing workflow-based Pages configuration. It never enables
   Pages or changes the source. If the branch moved, start a fresh run.
4. Open the deployment URL. Try the sample as ZIP and .harsh, download both,
   reopen each in Extract and compare the restored text. Wait for **Ready
   offline** in Help, disconnect, reload and repeat.

### Check a public release

With Node.js 24, run `npm ci` and `npx playwright install chromium` as in
the [README](../README.md). Set `CHROMIUM_PATH` to use an existing Chromium
executable instead. After deployment, run `npm run check:live`. This separate
check contacts the public TinyTitan site using a fresh browser context and
the built-in sample only.

The check downloads ZIP and .harsh archives, reopens each in Extract and
compares the restored files byte for byte. It checks the eleven cached app
assets and repeats both round trips after an offline reload. It fails on
unexpected network requests, page errors or mismatched contents.
