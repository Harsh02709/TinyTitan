import { build } from 'esbuild'
import { copyFile, mkdir, rm } from 'node:fs/promises'

const outdir = 'dist/TinyTitan'
await rm(outdir, { recursive: true, force: true })
await mkdir(outdir, { recursive: true })
for (const asset of ['index.html', 'icon.svg', 'box.svg', 'codec.wasm']) {
  await copyFile('public/' + asset, outdir + '/' + asset)
}
await copyFile('node_modules/fflate/LICENSE', outdir + '/fflate.txt')
await build({
  entryPoints: ['web/app.ts', 'web/worker.ts', 'web/style.css'],
  outdir, bundle: true, minify: true, target: 'es2022', format: 'esm'
})
