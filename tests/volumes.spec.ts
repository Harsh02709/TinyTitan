import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { crc32 } from 'node:zlib'

const golden = Buffer.from(readFileSync('tests/golden.hex', 'utf8').trim(), 'hex')

// A 13-byte boundary cuts through the stored "abc" payload.
function volumes(data = golden) {
  const parts = []
  let text = 'TTVOLUMES\t1\t' + data.length + '\t13\n'
  for (let pos = 0; pos < data.length; pos += 13) {
    const buffer = Buffer.from(data.subarray(pos, pos + 13))
    text += crc32(buffer) + '\n'
    parts.push({name:'part-' + String(parts.length + 1).padStart(4, '0'), mimeType:'', buffer})
  }
  return [...parts.reverse(), {name:'volumes.txt', mimeType:'text/plain', buffer:Buffer.from(text)}]
}

async function choose(page: Page, files = volumes()) {
  const opening = page.waitForEvent('filechooser')
  await page.locator('#pick-parts').click()
  await (await opening).setFiles(files)
}

test('extract out-of-order parts and verify the downloaded bytes at phone width', async ({page}) => {
  await page.setViewportSize({width:360, height:800})
  await page.goto('./#extract')
  await choose(page)
  await expect(page.locator('#part-summary')).toContainText(/5 parts.*Part checksums passed/)
  await expect(page.locator('#matches')).toContainText('a.txt')
  await expect(page.locator('#checked')).toBeEmpty()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(360)
  await page.locator('#check').click()
  await expect(page.locator('#checked')).toContainText('CRC-32 passed for 1 item')
  await expect(page.locator('a[download]')).toHaveCount(0)
  await page.locator('#unpack').click()
  const saving = page.waitForEvent('download')
  await page.locator('a[download]').click()
  const saved = await saving
  expect(saved.suggestedFilename()).toBe('a.txt')
  expect(await readFile(await saved.path())).toEqual(Buffer.from('abc'))
  await page.locator('#reset').click()
  await expect(page.locator('#pick-parts')).toBeVisible()
})

test('report a missing or corrupt part, cancel a retry and recover by dropping the files', async ({page}) => {
  await page.goto('./#extract')
  await choose(page, volumes().filter(f => f.name !== 'part-0001'))
  await expect(page.getByRole('alert')).toContainText('Missing part-0001')
  const damaged = volumes()
  damaged.find(f => f.name === 'part-0001')!.buffer[0] ^= 1
  await choose(page, damaged)
  await expect(page.getByRole('alert')).toContainText('CRC-32 mismatch in part-0001')
  await expect(page.locator('#unpack, a[download]')).toHaveCount(0)
  // Cancel synchronously after the file input starts its worker.
  await page.evaluate(() => {
    window.addEventListener('change', () => document.querySelector<HTMLButtonElement>('#cancel')!.click(), {once:true})
  })
  await choose(page)
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await page.locator('.drop').drop({files:volumes()})
  await expect(page.locator('#matches')).toContainText('a.txt')
  await expect(page.locator('#error')).toBeEmpty()
})

test('matching part CRCs cannot hide corrupt archive metadata or file bytes', async ({page}) => {
  await page.goto('./#extract')
  const metadata = Buffer.from(golden)
  metadata[metadata.indexOf('a.txt')] ^= 1
  await choose(page, volumes(metadata))
  await expect(page.getByRole('alert')).toContainText('metadata CRC-32')
  await expect(page.locator('#unpack, a[download]')).toHaveCount(0)
  const payload = Buffer.from(golden)
  payload[payload.indexOf('abc')] ^= 1
  await choose(page, volumes(payload))
  await page.locator('#unpack').click()
  await expect(page.getByRole('alert')).toContainText('block CRC-32')
  await expect(page.locator('a[download]')).toHaveCount(0)
})

test('a dropped directory can deliver its volume entries in several batches', async ({page}) => {
  await page.goto('./#extract')
  // Simulate the directory-entry API, which ordinary in-memory file drops omit.
  await page.locator('.drop').evaluate((zone, files) => {
    const entries = files.map(({name, bytes}) => ({
      name, isFile:true, file:(accept: (file: File) => void) => accept(new File([Uint8Array.from(bytes)], name)),
    }))
    const folder = {
      name:'pieces', isDirectory:true,
      createReader:() => ({readEntries:(accept: (batch: typeof entries) => void) => accept(entries.splice(0, 2))}),
    }
    const event = new Event('drop', {bubbles:true, cancelable:true})
    Object.defineProperty(event, 'dataTransfer', {value:{items:[{webkitGetAsEntry:() => folder}]}})
    zone.dispatchEvent(event)
  }, volumes().map(f => ({name:f.name, bytes:[...f.buffer]})))
  await page.locator('#check').click()
  await expect(page.locator('#checked')).toContainText('CRC-32 passed for 1 item')
})
