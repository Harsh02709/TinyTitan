import { notices } from './notices.mjs'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'

const outdir = 'dist/TinyTitan'
await rm(outdir, { recursive: true, force: true })
await mkdir(outdir, { recursive: true })
const assets = ['index.html', 'icon.svg', 'box.svg', 'codec.wasm', 'manifest.webmanifest']
for (const asset of assets) {
  await copyFile('public/' + asset, outdir + '/' + asset)
}
await copyFile('node_modules/fflate/LICENSE', outdir + '/fflate.txt')
await writeFile(outdir + '/notices.txt', await notices())
await build({
  entryPoints: ['web/app.ts', 'web/worker.ts', 'web/optimize.ts', 'web/style.css'],
  outdir, bundle: true, minify: true, target: 'es2022', format: 'esm'
})

// Only these published assets can enter the offline cache. Pin the bytes so a
// partially propagated release cannot replace a working installation.
const hashes = {}
for (const asset of [...assets, 'fflate.txt', 'notices.txt', 'optimize.js', 'style.css', 'app.js', 'worker.js']) {
  const data = await readFile(outdir + '/' + asset)
  hashes[asset] = 'sha256-' + createHash('sha256').update(data).digest('base64')
}
const source = await readFile('scripts/sw.js', 'utf8')
const manifest = JSON.stringify(hashes)
const version = createHash('sha256').update(source).update(manifest).digest('hex')
await writeFile(outdir + '/sw.js', source.replace('__VERSION__', version).replace('__ASSETS__', manifest))
