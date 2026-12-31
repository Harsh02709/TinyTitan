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
