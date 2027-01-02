import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { unzipSync } from 'fflate'

const files = ['index.html', 'manifest.webmanifest', 'app.js', 'style.css', 'worker.js', 'codec.wasm', 'fflate.txt', 'notices.txt', 'optimize.js', 'icon.svg', 'box.svg']

// Use a disposable origin so the server can be stopped entirely. In WebKit,
// the browser's emulated offline mode can block even service worker reloads.
async function serve() {
  // Isolate version changes on an ephemeral origin. Never modify the build on disk.
  const site = new Map<string, Buffer>()
  for (const name of [...files, 'sw.js']) site.set(name, await readFile('dist/TinyTitan/' + name))
  const mime: Record<string,string> = {
    '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.svg':'image/svg+xml',
    '.webmanifest':'application/manifest+json', '.wasm':'application/wasm'
  }
  const server = createServer((req, res) => {
    const file = req.url?.match(/^\/TinyTitan\/([\w.-]*)$/)?.[1]
    const name = file === '' ? 'index.html' : file
    if (!name || !site.has(name)) return res.writeHead(404).end()
    res.writeHead(200, {'Content-Type': mime[extname(name)] || 'text/plain', 'Cache-Control':'no-store'})
    res.end(site.get(name))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing test server address.')
  const url = 'http://127.0.0.1:' + address.port + '/TinyTitan/'
  async function stop() {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
  return { site, url, stop }
}

async function ready(page: Page) {
  await expect(page.locator('#offline-status')).toContainText('Ready offline')
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
}

test('offline hash reload, both formats, private cache and scoped reset', async ({page, context, browserName}) => {
  const { url, stop } = await serve()
  try {
    await page.goto(url + '#help')
    await ready(page)
  } finally {
    await stop()
  }
  const reload = await page.reload()
  if (browserName === 'chromium') expect(reload?.fromServiceWorker()).toBe(true)
  await ready(page)
  const data = Buffer.from([0, 1, 2, 255, 11, 15, 255, 3])
  const responses: string[] = []
  context.on('response', r => { if (r.fromServiceWorker()) responses.push(r.url()) })
  for (const format of ['harsh','zip']) {
    await page.locator('nav a[href="#compress"]').click()
    await expect(page.locator('#pick')).toHaveText('Choose files')
    await page.locator('#files').setInputFiles({ name:'only-local.bin', mimeType:'', buffer:data })
    await page.selectOption('#format', format)
    await page.locator('#pack').click()
    await expect(page.locator('.verified')).toContainText('Verified against original')
    await page.locator('#open').click()
    await page.locator('#unpack').click()
    await expect(page.locator('.verified')).toContainText('CRC-32 passed')
    const restored = page.waitForEvent('download')
    await page.locator('a[download]').click()
    expect(await readFile(await (await restored).path())).toEqual(data)
  }
  if (browserName === 'chromium') {
    expect(responses.some(url => url.endsWith('/worker.js'))).toBe(true)
    expect(responses.some(url => url.endsWith('/codec.wasm'))).toBe(true)
  }
  const cached = await page.evaluate(async () => {
    const [key] = await caches.keys()
    const requests = await (await caches.open(key)).keys()
    return requests.map(r => r.url)
  })
  expect(cached.sort()).toEqual(files.map(f => new URL(f, page.url()).href).sort())

  await page.locator('nav a[href="#help"]').click()
  await page.locator('#theme').click()
  const hasStaging = await page.evaluate(async () => {
    await caches.open('unrelated')
    localStorage.setItem('unrelated', 'keep')
    if (!navigator.storage?.getDirectory || !navigator.locks || !crypto.randomUUID) return false
    const root = await navigator.storage.getDirectory()
    await root.getFileHandle('unrelated', { create:true })
    await root.getFileHandle('tinytitan-stage-' + crypto.randomUUID(), { create:true })
    return true
  })
  page.once('dialog', dialog => dialog.accept())
  await page.locator('#reset-local').click()
  await expect(page.locator('#offline-status')).toContainText('cleared')
  expect(await page.evaluate(async hasStaging => {
    const remaining = []
    if (hasStaging) {
      for await (const key of (await navigator.storage.getDirectory()).keys()) remaining.push(key)
    }
    return {
      keys: await caches.keys(), remaining, prefs: Object.keys(localStorage),
      scopes: (await navigator.serviceWorker.getRegistrations()).map(reg => reg.scope)
    }
  }, hasStaging)).toEqual({ keys:['unrelated'], remaining:hasStaging ? ['unrelated'] : [], prefs:['unrelated'], scopes:[] })
})

test('a silently discarded cache write never produces an offline-ready installation', async ({page}) => {
  const { site, url, stop } = await serve()
  try {
    const write = 'await cache.addAll(requests)'
    const source = site.get('sw.js')!.toString()
    expect(source).toContain(write)
    site.set('sw.js', Buffer.from(source.replace(write, write + "\n      await cache.delete(scope + 'codec.wasm')")))
    await page.goto(url + '#help')
    await expect(page.locator('#offline-status')).toContainText('unavailable')
    expect(await page.evaluate(() => caches.keys())).toEqual([])
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull()
  } finally {
    await stop()
  }
})

test('storage eviction invalidates ready status even with an active worker', async ({ page }) => {
  await page.goto('./#help')
  await ready(page)
  await page.locator('nav a[href="#compress"]').click()
  await expect(page.locator('#pick')).toHaveText('Choose files')
  expect(await page.evaluate(async () => {
    const [key] = await caches.keys()
    return (await caches.open(key)).delete('./codec.wasm')
  })).toBe(true)
  await page.locator('nav a[href="#help"]').click()
  await expect(page.locator('#offline-status')).toContainText('unavailable')
  await page.reload()
  await expect(page.locator('#offline-status')).toContainText('unavailable')
})

test('offline backup survives a download and reopen with a selective restore', async ({page}) => {
  const { url, stop } = await serve()
  try {
    await page.goto(url + '#help')
    await ready(page)
  } finally {
    await stop()
  }
  await page.reload()
  await page.locator('#tools summary').click()
  await page.locator('nav a[href="#backup"]').click()
  await page.locator('#backup-sample').click()
  const saved = page.waitForEvent('download')
  await page.getByRole('link', {name:'Download backup'}).click()
  const buffer = await readFile(await (await saved).path())
  await page.reload()
  await page.locator('#backup-source').setInputFiles({name:'offline.ttbackup', mimeType:'', buffer})
  await page.locator('#backup-select').selectOption('1')
  await page.locator('#snapshot-filter').selectOption('changed')
  await page.locator('#snapshot-only').click()
  await page.locator('#backup-restore').click()
  const restored = page.waitForEvent('download')
  await page.getByRole('link', {name:'Download ZIP'}).click()
  const zip = unzipSync(await readFile(await (await restored).path()))
  expect(Object.keys(zip)).toEqual(['game/rules.txt'])
  expect(Buffer.from(zip['game/rules.txt']).toString()).toBe('Laps 3\n')
  const cached = await page.evaluate(async () => {
    const [key] = await caches.keys()
    return (await (await caches.open(key)).keys()).map(req => req.url)
  })
  expect(cached.sort()).toEqual(files.map(name => new URL(name, url).href).sort())
})

test('browsers without a service worker can still create archives', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serviceWorker', { value:undefined }))
  await page.goto('./#help')
  await expect(page.locator('#offline-status')).toContainText('unavailable')
  await page.locator('nav a[href="#compress"]').click()
  await expect(page.locator('#pick')).toHaveText('Choose files')
  await page.locator('#sample').click()
  await page.locator('#pack').click()
  await expect(page.locator('.verified')).toContainText('Verified against original')
})

test('an incomplete update is rejected and a complete update waits for the old tab', async ({page, context}) => {
  const { site, url, stop } = await serve()
  try {
    await page.goto(url + '#help')
    await ready(page)
    const original = await page.evaluate(() => caches.keys())
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('base64')
    const icon = site.get('box.svg')!
    const updated = Buffer.concat([icon, Buffer.from('\n')])
    const script = site.get('sw.js')!.toString().replace(hash(icon), hash(updated))
      .replace("const version = '", "const version = 'next-")
    site.set('sw.js', Buffer.from(script))
    const update = () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready
      await reg.update()
      const next = reg.installing
      if (next?.state === 'installing') {
        await new Promise<void>(done => next.addEventListener('statechange', () => done(), { once:true }))
      }
      return reg.waiting?.state ?? next?.state
    })
    expect(await update()).toBe('redundant')
    expect(await page.evaluate(() => caches.keys())).toEqual(original)

    await page.locator('nav a[href="#compress"]').click()
    await expect(page.locator('#pick')).toHaveText('Choose files')
    await page.locator('#sample').click()
    await page.locator('#name').fill('preserved')
    site.set('box.svg', updated)
    expect(await update()).toBe('installed')
    await expect(page.locator('#name')).toHaveValue('preserved')
    expect(await page.evaluate(() => caches.keys())).toHaveLength(2)
    await page.locator('#pack').click()
    await expect(page.locator('.verified')).toBeVisible()
    await page.locator('nav a[href="#help"]').click()
    await expect(page.locator('#offline-status')).toContainText('Update ready')
    await page.close()
    const next = await context.newPage()
    await next.goto(url + '#help')
    await ready(next)
    const current = await next.evaluate(() => caches.keys())
    expect(current).toHaveLength(1)
    expect(current).not.toEqual(original)
  } finally {
    await stop()
  }
})
