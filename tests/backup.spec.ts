import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { readZip } from '../web/zip'

async function save(page: Page, label: string) {
  const event = page.waitForEvent('download')
  await page.getByRole('link', { name: label }).click()
  return readFile(await (await event).path())
}

test('open, extend and restore versions as checked ZIP files at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('./#backup')
  await page.locator('#backup-sample').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('matches its input')
  await expect(page.locator('#backup-select option')).toHaveCount(3)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(360)
  const before = await save(page, 'Download backup')
  await page.locator('#backup-reset').click()
  await page.locator('#backup-source').setInputFiles({ name: 'test.ttbackup', mimeType: '', buffer:before })
  await expect(page.getByRole('status')).toContainText('checksums passed')
  await page.locator('#backup-select').selectOption('0')
  await page.locator('#backup-restore').click()
  const zip = await save(page, 'Download ZIP')
  const files = await readZip(new Blob([zip]))
  expect(files.map(f => f.path)).toEqual(['game/track.bin', 'game/rules.txt', 'game/draft.txt'])
  const data = []
  for await (const bytes of files[1].read()) data.push(bytes)
  expect(Buffer.concat(data).toString()).toBe('Laps 2\n')

  await page.locator('#backup-group').setInputFiles({ name:'new.txt', mimeType:'', buffer:Buffer.from('New') })
  await expect(page.locator('#backup-select option')).toHaveCount(4)
  const after = await save(page, 'Download backup')
  expect(after.equals(before)).toBe(false)
  await page.locator('#backup-restore').click()
  const latest = await readZip(new Blob([await save(page, 'Download ZIP')]))
  expect(latest.map(f => f.path)).toEqual(['new.txt'])
  await page.locator('#backup-group').setInputFiles({ name:'aux', mimeType:'', buffer:Buffer.alloc(0) })
  await expect(page.getByRole('alert')).toContainText('Unsafe')
  expect((await save(page, 'Download backup')).equals(after)).toBe(true)
})

test('cancel and recover without retaining the previous route’s worker', async ({ page }) => {
  await page.goto('./#backup')
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#backup-sample')!.click()
    document.querySelector<HTMLButtonElement>('#backup-cancel')!.click()
  })
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await page.locator('#backup-source').setInputFiles({ name:'bad.ttbackup', mimeType:'', buffer:Buffer.from('bad') })
  await expect(page.getByRole('alert')).toContainText('Damaged')
  await expect(page.locator('a[download]')).toHaveCount(0)
  await page.locator('#backup-sample').click()
  await page.locator('nav a[href="#compress"]').click()
  await expect(page.locator('#pick')).toBeVisible()
  await expect(page.getByRole('heading', { name:'Versioned Backup' })).toHaveCount(0)
})

test('compare adjacent versions, filter changes and restore just the selected items', async ({page}) => {
  await page.setViewportSize({ width:360, height:800 })
  await page.goto('./#backup')
  await page.locator('#backup-sample').click()
  const backup = await save(page, 'Download backup')
  await page.locator('nav [href="#extract"]').click()
  // The hidden input also exists before the hash change mounts Extract.
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('button', {name:'Choose archive'}).click()
  await (await choosing).setFiles({ name:'snapshot.bin', mimeType:'', buffer:backup })
  await page.locator('#view-versions').click()
  const filter = page.locator('#snapshot-filter')
  await expect(filter).toContainText('Changed (1)')
  await expect(filter).toContainText('Added (1)')
  await expect(filter).toContainText('Unchanged (1)')
  await page.locator('#backup-select').selectOption('1')
  await filter.selectOption('removed')
  await expect(page.locator('#snapshot-list bdi')).toHaveText(['game/draft.txt','game/track.bin'])
  await expect(page.locator('#backup-restore')).toBeHidden()
  await filter.selectOption('changed')
  await expect(page.locator('#snapshot-list bdi')).toHaveText(['game/rules.txt'])
  await expect(page.locator('#snapshot-count')).toContainText('1 hidden and selected')
  await page.locator('#snapshot-only').click()
  await expect(page.locator('#snapshot-count')).toHaveText('1 of 2 selected · 7 B')
  await page.locator('#backup-restore').click()
  const zip = await save(page, 'Download ZIP')
  const files = await readZip(new Blob([zip]))
  expect(files.map(f => f.path)).toEqual(['game/rules.txt'])
  const data = []
  for await (const bytes of files[0].read()) data.push(bytes)
  expect(Buffer.concat(data).toString()).toBe('Laps 3\n')
  await page.getByLabel('Select game/rules.txt').uncheck()
  await expect(page.locator('a[download$=".zip"]')).toHaveCount(0)
  await expect(page.locator('#backup-restore')).toBeDisabled()
  await page.locator('#backup-select').selectOption('0')
  await expect(page.locator('#snapshot-count')).toContainText('3 of 3 selected')
  await expect(filter).toBeHidden()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(360)
})

test('path search and selection span pages while rendering at most 50 rows', async ({page}) => {
  await page.goto('./#backup')
  const files = Array.from({length:102}, (_,i) => ({name:'Level-' + i + '.txt', mimeType:'', buffer:Buffer.from([i])}))
  await page.locator('#backup-group').setInputFiles(files)
  await expect(page.locator('#snapshot-list li')).toHaveCount(50)
  await page.locator('#snapshot-next').click()
  await page.locator('#snapshot-next').click()
  await expect(page.locator('#snapshot-list li')).toHaveCount(2)
  await page.locator('#snapshot-search').fill('level-10')
  await expect(page.locator('#snapshot-list li')).toHaveCount(3)
  await page.locator('#snapshot-only').click()
  await page.locator('#snapshot-search').fill('')
  await expect(page.locator('#snapshot-count')).toHaveText('3 of 102 selected · 3 B')
  await page.locator('#backup-restore').click()
  const zip = await save(page, 'Download ZIP')
  const entries = await readZip(new Blob([zip]))
  expect(entries.map(f => f.path)).toEqual(['Level-10.txt','Level-100.txt','Level-101.txt'])
})

test('restore only one nested backup file to a fresh folder and recover from denied access', async ({page}) => {
  await page.addInitScript(() => {
    let attempts = 0
    Object.defineProperty(window, 'showDirectoryPicker', {value:async () => {
      if (attempts++ !== 1) throw new DOMException('Denied', 'NotAllowedError')
      return (await navigator.storage.getDirectory()).getDirectoryHandle('chosen', {create:true})
    }})
  })
  await page.goto('./#backup')
  await page.locator('#backup-sample').click()
  await page.locator('#snapshot-search').fill('rules')
  await page.locator('#snapshot-only').click()
  await page.locator('#backup-disk').click()
  await expect(page.getByRole('alert')).toContainText('permissions')
  await expect(page.locator('#snapshot-count')).toHaveText('1 of 3 selected · 7 B')
  await page.locator('#backup-disk').click()
  await expect(page.locator('#backup-saved')).toContainText('Saved and verified')
  expect(await page.evaluate(async () => {
    const dest = await (await navigator.storage.getDirectory()).getDirectoryHandle('chosen')
    const dirs = []
    for await (const name of dest.keys()) dirs.push(name)
    const sub = await (await dest.getDirectoryHandle(dirs[0])).getDirectoryHandle('game')
    const keys = []
    for await (const name of sub.keys()) keys.push(name)
    return [dirs.length, keys, await (await (await sub.getFileHandle('rules.txt')).getFile()).text()]
  })).toEqual([1, ['rules.txt'], 'Laps 3\n'])
  await expect(page.locator('a[download$=".zip"]')).toHaveCount(0)
  await page.locator('#backup-disk').click()
  await expect(page.getByRole('alert')).toContainText('permissions')
  await expect(page.locator('#backup-saved')).toHaveCount(0)
})

test('a cached page cancels work but retains the last verified snapshot and selection', async ({page}) => {
  await page.goto('./#backup')
  await page.locator('#backup-sample').click()
  await page.locator('#snapshot-search').fill('rules')
  await page.locator('#snapshot-only').click()
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#backup-restore')!.click()
    window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))
    window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))
  })
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await expect(page.locator('#snapshot-count')).toHaveText('1 of 3 selected · 7 B')
  await page.locator('#backup-restore').click()
  const files = await readZip(new Blob([await save(page, 'Download ZIP')]))
  expect(files.map(f => f.path)).toEqual(['game/rules.txt'])
})

test('read-only folder backup keeps empty directories and the original copy after cancellation', async ({page}) => {
  await page.addInitScript(() => {
    let attempt = 0
    Object.defineProperty(window, 'showDirectoryPicker', { value:async ({mode}: {mode:string}) => {
      if (mode !== 'read') throw new DOMException('Unexpected write request', 'NotAllowedError')
      const current = ++attempt
      if (current === 2) await new Promise<void>(resolve => {
        window.addEventListener('finish-picker', () => resolve(), {once:true})
      })
      if (current === 3) throw new DOMException('User cancelled', 'AbortError')
      return (await navigator.storage.getDirectory()).getDirectoryHandle('demo')
    }})
  })
  await page.goto('./#backup')
  await page.evaluate(async () => {
    const demo = await (await navigator.storage.getDirectory()).getDirectoryHandle('demo', {create:true})
    const child = await demo.getDirectoryHandle('खेल', {create:true})
    await child.getDirectoryHandle('empty', {create:true})
    const writer = await (await child.getFileHandle('🌏.txt', {create:true})).createWritable()
    await writer.write('sample')
    await writer.close()
  })
  await page.locator('#backup-folder').click()
  await expect(page.locator('#snapshot-count')).toHaveText('4 of 4 selected · 6 B')
  const original = await save(page, 'Download backup')
  await page.locator('#backup-folder').click()
  await page.locator('#backup-cancel').click()
  await page.evaluate(() => window.dispatchEvent(new Event('finish-picker')))
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await page.locator('#backup-folder').click()
  await expect(page.getByRole('alert')).toContainText('Folder selection cancelled')
  expect((await save(page, 'Download backup')).equals(original)).toBe(true)
  await page.locator('#backup-reset').click()
  await page.locator('#backup-source').setInputFiles({name:'project.ttbackup', mimeType:'', buffer:original})
  await page.locator('#backup-restore').click()
  const files = await readZip(new Blob([await save(page, 'Download ZIP')]))
  expect(files.map(f => [f.path, f.dir]).sort()).toEqual([
    ['demo', true], ['demo/खेल', true], ['demo/खेल/empty', true], ['demo/खेल/🌏.txt', false],
  ])
  const parts = []
  for await (const piece of files.find(f => !f.dir)!.read()) parts.push(piece)
  expect(Buffer.concat(parts).toString()).toBe('sample')
})

test('basic folder input offers a ZIP when the directory picker is absent', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', {value:undefined}))
  await page.goto('./#backup')
  const opening = page.waitForEvent('filechooser')
  await page.locator('#backup-folder').click()
  const picker = await opening
  expect(await picker.element().getAttribute('webkitdirectory')).not.toBeNull()
  await page.locator('#backup-sample').click()
  await expect(page.locator('#backup-restore')).toBeVisible()
  await expect(page.locator('#backup-disk')).toHaveCount(0)
})
