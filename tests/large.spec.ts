import { chromium, expect, test as base, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const size = 1_000_000_000
const timeout = 20 * 60_000

// Use a fresh on-disk Chromium profile, with normal storage quotas. Playwright
// removes the temporary profile (including all generated data) on close.
const test = base.extend<{ view: Page }>({
  view: async ({ baseURL }, use) => {
    const context = await chromium.launchPersistentContext('', {
      baseURL, executablePath: process.env.CHROMIUM_PATH, headless: true,
    })
    try {
      const page = context.pages()[0]
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await use(page)
      expect(errors).toEqual([])
    } finally {
      await context.close()
    }
  },
})

async function verified(page: Page, message: string) {
  // Surface storage failures right away instead of waiting for the full timeout.
  const result = page.locator('.verified, #error:not(:empty)').first()
  await expect(result).toBeVisible({ timeout })
  expect(await result.innerText()).toBe(message)
  await expect.poll(() => page.evaluate(async () => {
    for await (const name of (await navigator.storage.getDirectory()).keys()) {
      if (name.startsWith('tinytitan-stage-')) return false
    }
    return true
  }), { timeout: 10_000 }).toBe(true)
  await expect(page.locator('#error')).toBeEmpty()
}

// Write one bounded piece at a time. On the return trip regenerate the data
// independently of the codec and check both the original and restored tree.
async function fixture(page: Page, restored?: string) {
  await page.evaluate(async ({ restored, size }) => {
    const root = await navigator.storage.getDirectory()
    const input = await root.getDirectoryHandle('project', { create: !restored })
    const original = await input.getFileHandle('data.bin', { create: !restored })
    const writer = restored ? null : await original.createWritable()
    const files: File[] = []
    if (restored) {
      const output = await root.getDirectoryHandle('output')
      const result = await (await output.getDirectoryHandle(restored)).getDirectoryHandle('project')
      const names = []
      for await (const name of result.keys()) names.push(name)
      if (names.sort().join('/') !== 'data.bin/empty') throw Error('Unexpected folder contents')
      const empty = await result.getDirectoryHandle('empty')
      if (!(await empty.keys().next()).done) throw Error('Expected an empty folder')
      files.push(await original.getFile(), await (await result.getFileHandle('data.bin')).getFile())
      if (files.some(file => file.size !== size)) throw Error('Unexpected file size')
    } else {
      await input.getDirectoryHandle('empty', { create: true })
    }

    const block = new Uint8Array(1_000_000)
    let state = 0x54495441
    for (let offset = 0; offset < size; offset += block.length) {
      block.fill((offset / block.length) % 251, 300_000)
      for (let i = 0; i < 300_000; i++) {
        state ^= state << 13
        state ^= state >>> 17
        state ^= state << 5
        block[i] = state & 255
      }
      if (writer) await writer.write(block)
      for (const file of files) {
        const data = new Uint8Array(await file.slice(offset, offset + block.length).arrayBuffer())
        if (data.length !== block.length) throw Error('Incomplete read')
        for (let i = 0; i < block.length; i++) {
          if (data[i] !== block[i]) throw Error('Mismatch at byte ' + (offset + i))
        }
      }
    }
    if (writer) await writer.close()
  }, { restored, size })
}

if (process.env.TINYTITAN_LARGE === '1') {
  test.describe.configure({ timeout })

  test('1 GB benchmark verifies both archives on generated logs', async ({ view: page }) => {
    await page.goto('./#benchmark')
    await page.locator('#bench-bytes').selectOption(String(size))
    await page.locator('#bench-start').click()
    await verified(page, 'Verified against original')
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Export JSON' }).click()
    const path = test.info().outputPath('benchmark.json')
    await (await download).saveAs(path)
    const body = await readFile(path)
    const report = JSON.parse(body.toString())
    expect(report).toMatchObject({
      inputBytes: size, verifiedAgainstOriginal: true, dataset: 'logs', preset: 'balanced',
      storage: 'disk', rounds: 1, generator: { version: 1, seed: '0x54495441' },
    })
    for (const format of ['zip', 'harsh']) {
      const run = report.runs[0][format]
      expect(run.archiveBytes).toBeGreaterThan(0)
      expect(run.archiveBytes + run.savedBytes).toBe(size)
      expect(run.compressionMs + run.extractionWithCrcMs + run.byteComparisonMs).toBeCloseTo(run.totalMs)
    }
    await test.info().attach('benchmark.json', { body, contentType: 'application/json' })
  })

  for (const format of ['zip', 'harsh']) {
    test('1 GB folder round trip with ' + format, async ({ view: page }) => {
      // Only replace the OS folder dialog. All handles, files and streams are real.
      await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', {
        value: async ({ mode }: { mode: string }) => {
          const root = await navigator.storage.getDirectory()
          return mode === 'read' ? root.getDirectoryHandle('project') : root.getDirectoryHandle('output', { create: true })
        },
      }))
      await page.goto('./')
      await fixture(page)
      await page.click('#directory')
      await expect(page.locator('#pack')).toBeDisabled()
      await page.selectOption('#format', format)
      await page.click('#save-disk')
      await verified(page, 'Verified against original')
      const folder = await page.locator('section strong').innerText()
      await page.click('nav [href="#extract"]')
      await expect(page.locator('h1')).toHaveText('Extract files')
      const archiveBytes = await page.evaluate(async ({ folder, format }) => {
        const output = await (await navigator.storage.getDirectory()).getDirectoryHandle('output')
        const tree = await output.getDirectoryHandle(folder)
        const file = await (await tree.getFileHandle('archive.' + format)).getFile()
        const transfer = new DataTransfer()
        transfer.items.add(file)
        const input = document.querySelector<HTMLInputElement>('#files')!
        input.files = transfer.files
        input.dispatchEvent(new Event('change'))
        return file.size
      }, { folder, format })
      expect(archiveBytes).toBeGreaterThan(256 * 1024 ** 2)
      await expect(page.locator('#unpack')).toBeDisabled()
      await page.click('#restore-disk')
      await verified(page, 'CRC-32 passed')
      await fixture(page, await page.locator('section strong').innerText())
      console.log(format, { inputBytes: size, archiveBytes, restoredBytes: size })
    })
  }
}
