import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync, zipSync } from 'fflate'

// Substitute only the native picker. The browser supplies the file handles,
// streams, worker messages, quota enforcement and storage implementation.
async function pick(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { configurable:true, value:async ({mode}) => {
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle(mode === 'read' ? 'demo' : 'output', { create:true })
    } })
  })
  await page.goto('./')
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const demo = await root.getDirectoryHandle('demo', {create:true})
    await demo.getDirectoryHandle('empty', {create:true})
    const sub = await demo.getDirectoryHandle('खेल', {create:true})
    for (const [dir, text] of [[demo, 'top'], [sub, '🌏 nested']] as const) {
      const out = await (await dir.getFileHandle('.value', {create:true})).createWritable()
      await out.write(text)
      await out.close()
    }
  })
}

async function tempCount(page: Page) {
  return page.evaluate(async () => {
    let count = 0
    for await (const name of (await navigator.storage.getDirectory()).keys()) {
      if (name.startsWith('tinytitan-stage-')) count++
    }
    return count
  })
}

for (const format of ['zip', 'harsh']) {
  test('checked folder output and selective restore for ' + format, async ({page}) => {
    await pick(page)
    await page.click('#directory')
    await expect(page.locator('li')).toHaveCount(5)
    await page.selectOption('#format', format)
    await page.click('#save-disk')
    await expect(page.locator('.verified')).toContainText('Verified against original')
    await expect.poll(() => tempCount(page)).toBe(0)
    const folder = await page.locator('section strong').innerText()
    await page.click('nav [href="#extract"]')
    await expect(page.locator('#pick')).toHaveText('Choose archive')
    await page.evaluate(async ({format, folder}) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('output')
      const tree = await dir.getDirectoryHandle(folder)
      const file = await (await tree.getFileHandle('archive.' + format)).getFile()
      const transfer = new DataTransfer()
      transfer.items.add(file)
      const input = document.querySelector<HTMLInputElement>('#files')!
      input.files = transfer.files
      input.dispatchEvent(new Event('change'))
    }, {format, folder})
    await page.getByLabel('Select demo/.value', {exact:true}).uncheck()
    await page.click('#restore-disk')
    await expect(page.locator('.verified')).toContainText('CRC-32 passed')
    const restored = await page.locator('section strong').innerText()
    expect(await page.evaluate(async name => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('output')
      const tree = await (await dir.getDirectoryHandle(name)).getDirectoryHandle('demo')
      const sub = await tree.getDirectoryHandle('खेल')
      const keys = []
      for await (const key of tree.keys()) keys.push(key)
      return [keys.sort(), await (await (await sub.getFileHandle('.value')).getFile()).text()]
    }, restored)).toEqual([['empty','खेल'], '🌏 nested'])
  })
}

test('bad payload creates no destination and picker denial recovers', async ({page}) => {
  await pick(page)
  await page.click('nav [href="#extract"]')
  await expect(page.locator('#pick')).toHaveText('Choose archive')
  const zip = Buffer.from(zipSync({ 'good':Buffer.from('a'), 'bad':Buffer.from('abcdef') }, {level:0}))
  zip[zip.indexOf('abcdef')] ^= 1
  await page.locator('#files').setInputFiles({name:'test.zip', mimeType:'', buffer:zip})
  await page.click('#restore-disk')
  await expect(page.getByRole('alert')).toContainText('CRC')
  expect(await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('output')
    return (await dir.keys().next()).done
  })).toBe(true)
  await page.addInitScript(() => Object.defineProperty(window,'showDirectoryPicker',{
    configurable:true, value:async () => { throw new DOMException('Denied', 'NotAllowedError') }
  }))
  await page.goto('./')
  await page.reload()
  await page.click('#sample')
  await page.click('#save-disk')
  await expect(page.getByRole('alert')).toContainText('permissions')
  await page.click('#pack')
  await expect(page.locator('.verified')).toBeVisible()
})

test('a verified ZIP preserves paths without native picker access', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window,'showDirectoryPicker',{value:undefined}))
  await page.goto('./#extract')
  const zip = Buffer.from(zipSync({'assets/empty/':new Uint8Array(), 'assets/one':Uint8Array.of(1)}))
  await page.locator('#files').setInputFiles({name:'test.zip', mimeType:'', buffer:zip})
  await expect(page.locator('#restore-disk')).toHaveCount(0)
  await page.click('#restore-zip')
  const down = page.waitForEvent('download')
  await page.locator('a[download]').click()
  const files = unzipSync(await readFile(await (await down).path()))
  expect(Object.keys(files)).toEqual(['assets/empty/', 'assets/one'])
  expect([...files['assets/one']]).toEqual([1])
})
