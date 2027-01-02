// Exercise the public Pages release using only TinyTitan's built-in sample.
import { chromium, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const base = 'https://harsh02709.github.io/TinyTitan/'
const original = Buffer.from('TinyTitan • Sample text\nThe quick brown fox jumps over the lazy dog.\n'.repeat(1024))
const assets = ['app.js','box.svg','codec.wasm','fflate.txt','icon.svg','index.html',
  'manifest.webmanifest','notices.txt','optimize.js','style.css','worker.js'].map(name => base + name)
const allowed = new Set([base, base + 'sw.js', ...assets])
const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH })

async function download(page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('link', {name:'Download', exact:true}).click()
  const file = await pending
  return { name:file.suggestedFilename(), mimeType:'', buffer:await readFile(await file.path()) }
}

async function sample(page, format, mode) {
  await page.click('nav a[href="#compress"]')
  await page.click('#sample')
  await page.selectOption('#format', format)
  await page.click('#pack')
  await expect(page.locator('.verified')).toContainText('Verified against original')
  const archive = await download(page)
  assert.ok(archive.name.endsWith('.' + format))
  assert.ok(archive.buffer.toString('ascii', 0, format === 'zip' ? 2 : 5) === (format === 'zip' ? 'PK' : 'HARSH'))

  await page.click('nav a[href="#extract"]')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', {name:'Choose archive'}).click()
  await (await chooser).setFiles(archive)
  await page.click('#unpack')
  await expect(page.locator('.verified')).toContainText('CRC-32 passed')
  const restored = await download(page)
  assert.equal(restored.name, 'sample.txt')
  assert.ok(restored.buffer.equals(original), 'Restored bytes differ from the sample')
  console.log(mode, format, archive.buffer.length, 'archive bytes,', original.length, 'restored bytes matched')
}

try {
  const context = await browser.newContext({viewport:{width:390, height:844}})
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  context.on('request', request => {
    const url = request.url().split('#')[0]
    if (request.method() !== 'GET' || !allowed.has(url)) errors.push('Unexpected request outside the static asset list')
  })
  const home = await page.goto(base)
  assert.equal(home?.status(), 200)
  assert.equal(page.url(), base)
  await expect(page.locator('#pick')).toBeInViewport()
  for (const format of ['zip','harsh']) await sample(page, format, 'online')

  await page.click('nav a[href="#help"]')
  await expect(page.locator('#offline-status')).toContainText('Ready offline', { timeout:30000 })
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys()
    const urls = []
    for (const key of keys) {
      for (const request of await (await caches.open(key)).keys()) urls.push(request.url)
    }
    return urls.sort()
  })
  assert.deepEqual(cached, assets.sort())
  await context.setOffline(true)
  const reload = await page.reload()
  assert.ok(reload?.fromServiceWorker(), 'Expected an offline service worker reload')
  await expect(page.locator('#offline-status')).toContainText('Ready offline')
  for (const format of ['zip','harsh']) await sample(page, format, 'offline')
  assert.deepEqual(errors, [])
  console.log('Public site, scoped offline cache and four round trips passed.')
} finally {
  await browser.close()
}
