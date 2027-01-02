// Verify exactly what will be served at the Pages project root.
import { notices } from './notices.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'

const root = 'dist/TinyTitan/'
const assets = [
  'app.js', 'box.svg', 'codec.wasm', 'fflate.txt', 'icon.svg',
  'index.html', 'manifest.webmanifest', 'notices.txt', 'optimize.js', 'style.css', 'sw.js', 'worker.js'
]
const files = await readdir(root, { withFileTypes: true })
assert.deepEqual(files.map(f => f.name).sort(), assets)
const sw = await readFile(root + 'sw.js', 'utf8')
for (const file of files) {
  assert(file.isFile(), 'Only regular files belong in the site.')
  const data = await readFile(root + file.name)
  assert(data.length > 0)
  if (file.name !== 'sw.js') {
    const hash = createHash('sha256').update(data).digest('base64')
    assert(sw.includes(`"${file.name}":"sha256-${hash}"`), 'Stale offline asset: ' + file.name)
  }
  assert.doesNotMatch(data.toString(), /sourceMappingURL=|\/(?:workspace|home|Users)\/|[A-Z]:\\Users\\/i)
  if (file.name === 'codec.wasm') {
    const module = new WebAssembly.Module(data)
    assert.deepEqual(WebAssembly.Module.imports(module), [])
    assert.deepEqual(WebAssembly.Module.exports(module).map(e => e.name).sort(),
      ['decode', 'encode', 'input_buffer', 'memory', 'output_buffer'])
  }
}
const manifest = JSON.parse(await readFile(root + 'manifest.webmanifest', 'utf8'))
assert.equal(manifest.scope, './')
assert.equal(manifest.start_url, './')
assert.deepEqual(await readFile(root + 'fflate.txt'), await readFile('node_modules/fflate/LICENSE'))
assert.equal(await readFile(root + 'notices.txt', 'utf8'), await notices())
console.log('Checked', files.length, 'static files including WebAssembly and offline integrity.')
