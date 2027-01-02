import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

async function download(page: Page) {
  const wait = page.waitForEvent('download')
  await page.getByText('Download', { exact:true }).click()
  const file = await wait
  return readFile(await file.path())
}

test('local ZIP creation, download and restore with a misleading extension', async ({ page }) => {
  const requests: URL[] = []
  page.on('request', request => {
    expect(request.method()).toBe('GET')
    requests.push(new URL(request.url()))
  })
  await page.goto('./')
  const payload = Buffer.from(Array.from({length: 555555}, (_, i) => i % 256))
  await page.locator('#files').setInputFiles({ name: 'खेल🎲.dat', mimeType: '', buffer: payload })
  await page.locator('#name').fill('save')
  await page.locator('#pack').click()
  await expect(page.locator('.verified')).toContainText('Verified against original')
  const zip = await download(page)
  expect(zip.subarray(0, 2).toString()).toBe('PK')
  await page.locator('nav a[href="#extract"]').click()
  await expect(page.locator('#pick')).toHaveText('Choose archive')
  await page.locator('#files').setInputFiles({name:'input.bin',mimeType:'',buffer:zip})
  await expect(page.locator('li')).toContainText('खेल🎲.dat')
  await page.locator('#unpack').click()
  await expect(page.locator('.verified')).toContainText('CRC-32 passed')
  expect((await download(page)).equals(payload)).toBe(true)
  const base = new URL('./', page.url())
  const assets = ['', 'app.js', 'worker.js', 'icon.svg', 'box.svg', 'style.css', 'codec.wasm',
    'sw.js', 'index.html', 'manifest.webmanifest', 'fflate.txt', 'notices.txt', 'optimize.js'].map(name => new URL(name, base).href)
  for (const url of requests) {
    expect(url.origin).toBe(base.origin)
    // WebKit reports local object URL downloads as requests.
    if (url.protocol === 'blob:') {
      expect(url.href.slice(('blob:' + base.origin + '/').length)).toMatch(/^[a-f0-9-]{36}$/i)
    } else expect(assets).toContain(url.href)
  }
})

test('sample, keyboard and narrow screens', async ({page}) => {
  await page.goto('./')
  for (const width of [360,390,768,1280]) {
    await page.setViewportSize({width,height:800})
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width)
    await expect(page.locator('#pick')).toBeInViewport()
  }
  await page.locator('#sample').focus()
  await page.keyboard.press('Enter')
  await page.locator('#pack').press('Enter')
  await page.locator('#open').click()
  await page.locator('#unpack').click()
  await expect(page.locator('.verified')).toBeVisible()
})

test('unsafe names, cancellation and recovery', async ({page}) => {
  await page.goto('./')
  await page.locator('#files').setInputFiles({name:'aux.txt', mimeType:'', buffer:Buffer.alloc(0)})
  await expect(page.getByRole('alert')).toContainText('Unsafe')
  await page.locator('#sample').click()
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#pack')!.click()
    document.querySelector<HTMLButtonElement>('#cancel')!.click()
  })
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await page.locator('#pack').click()
  await expect(page.locator('.verified')).toBeVisible()
})

test('WASM archive download, reopen and reject a damaged block', async ({ page }) => {
  await page.goto('./')
  await page.locator('#sample').click()
  await page.selectOption('#format','harsh')
  await page.locator('#pack').click()
  const data = await download(page)
  expect(data.toString('ascii',0,5)).toBe('HARSH')
  await page.locator('#open').click()
  await page.locator('#unpack').click()
  expect((await download(page)).equals(Buffer.from('TinyTitan • Sample text\nThe quick brown fox jumps over the lazy dog.\n'.repeat(1024)))).toBe(true)
  await page.locator('#reset').click()
  data[data.length - 22] ^= 16
  await page.locator('#files').setInputFiles({name:'corrupt.zip',mimeType:'',buffer:data})
  await page.locator('#unpack').click()
  await expect(page.getByRole('alert')).toContainText(/block|CRC/)
  await expect(page.locator('a[download]')).toHaveCount(0)
})
