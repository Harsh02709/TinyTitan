# Offline use and Pages

Open the site over HTTPS or on localhost. Wait until **Help** says **Ready
offline**, then reopen the same address when disconnected. Private browsing,
storage limits or browser eviction can affect availability. Keep a separate
copy of your archives.

The build writes a service worker scoped to the directory containing
`index.html`. Its cache name includes that scope and a hash of the worker and
the application assets. Installation downloads a fixed list of scripts, styles,
images, HTML, manifest, third-party notice and WebAssembly. Each request has an
integrity digest. A failed download or mismatched release leaves the previous
installation in place. Files selected by the user and generated archives never
enter this cache.

An update waits until the previous version's tabs close. **Help** reports a
waiting update. Finish current jobs, save results and close every TinyTitan tab
before reopening. Activation removes older versions of this site's cache.
**Help → Reset local app data** unregisters the worker and clears the app
cache, theme preference and unused temporary files. Reopen online for a fresh
installation.

## Verify locally

After the [README build steps](../README.md), run
`npm run browser -- tests/offline.spec.ts`. The tests use Chromium with the
production build under `/TinyTitan/`. They check offline hash navigation, ZIP
and .harsh round trips, downloaded bytes, cache contents, reset, a mismatched
asset and an update with a tab still open.

## Publish

The [Pages workflow](../.github/workflows/pages.yml) tests pull requests into
`main`, pushes to `main` and manual runs. The build has read-only source access.
Only a passing build of `main` can upload the contents of `dist/TinyTitan/` for
deployment. A separate job checks the Pages source before publishing.

For initial setup, a repository administrator selects **Settings → Pages →
Build and deployment → Source → GitHub Actions**. Run **Test and publish
TinyTitan** on `main` from the Actions tab. With Pages enabled, later pushes to
`main` run automatically. Confirm the deployment job succeeds, then repeat an
online and offline round trip at its published URL.
