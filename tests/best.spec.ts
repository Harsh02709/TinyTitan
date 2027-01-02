import { expect, test } from '@playwright/test'
import { generate } from '../web/benchmark-data'
import type { Job, Reply } from '../web/jobs'

test('Maximum reuses a single disk stage and saves only the verified winner with its real extension', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires an origin-private writable file handle.')
  await page.goto('./')
  const sample = Buffer.concat([...generate('code', 250000)]).toString('ascii')
  for (const [size, expected] of [[500, 'harsh'], [1000, 'zip'], [2000, 'zip']] as const) {
    const result = await page.evaluate(async ({content, expected}) => {
      const parent = await navigator.storage.getDirectory()
      const temp = await parent.getFileHandle('stage', { create:true })
      const folder = 'out-' + content.length
      const format = expected === 'zip' ? 'harsh' : 'zip'
      const worker = new Worker('./worker.js', {type:'module'})
      const stages: string[] = []
      try {
        const reply = await new Promise<Reply>((resolve, reject) => {
          worker.onmessage = ({data}: MessageEvent<Reply>) => {
            if (data.kind === 'progress') stages.push(data.stage)
            else resolve(data)
          }
          worker.onerror = () => reject(Error('Worker error'))
          worker.postMessage({kind:'pack', preset:'maximum', format,
            disk:{parent, folder, temp, name:'output.' + format},
            files:[{path:'a', blob:new Blob([content]), dir:false}],
          } satisfies Job)
        })
        if (reply.kind !== 'saved' || !reply.comparison) throw Error('Missing disk result')
        const out = await parent.getDirectoryHandle(folder)
        const names = []
        for await (const name of out.keys()) names.push(name)
        const saved = await (await out.getFileHandle(names[0])).getFile()
        return {
          names, size:saved.size, magic:await saved.slice(0, expected === 'zip' ? 2 : 5).text(),
          comparison:reply.comparison, rebuilt:stages.includes('Preparing ZIP · Verifying bytes'),
        }
      } finally {
        worker.terminate()
        await parent.removeEntry('stage')
      }
    }, {content:sample.slice(0,size), expected})
    expect(result.names).toEqual(['output.' + expected])
    expect(result.magic).toBe(expected === 'zip' ? 'PK' : 'HARSH')
    expect(result.comparison.winner).toBe(expected)
    expect(result.comparison.alternate).toBeUndefined()
    expect(result.size).toBe(result.comparison[expected])
    expect(result.rebuilt).toBe(expected === 'zip')
  }
})
