import { readFile } from 'node:fs/promises'

// Ship the upstream terms with the minified copy worker, including its transitive dependencies.
export async function notices() {
  const read = file => readFile('node_modules/' + file, 'utf8')
  const { version } = JSON.parse(await read('mediabunny/package.json'))
  const source = await read('mediabunny/src/index.ts')
  const header = source.match(/^\/\*![\s\S]*?\*\//)?.[0]
  const zlib = (await read('pako/lib/zlib/deflate.js')).match(/\/\/ \(C\)[\s\S]*?source distribution\./)?.[0]
  if (!header || !zlib) throw Error('Missing third-party notices')
  const files = ['mediabunny/LICENSE','pdf-lib/LICENSE.md','@pdf-lib/standard-fonts/LICENSE.md',
    '@pdf-lib/upng/LICENSE','pako/LICENSE','tslib/CopyrightNotice.txt','tslib/LICENSE.txt']
  const parts = [
    'Mediabunny ' + version + ' (unmodified source, MPL-2.0)',
    'Source code included in https://registry.npmjs.org/mediabunny/-/mediabunny-' + version + '.tgz',
    header,
  ]
  for (const file of files) parts.push(file + '\n\n' + await read(file))
  parts.push('pako / zlib\n\n' + zlib)
  return parts.join('\n\n')
}
