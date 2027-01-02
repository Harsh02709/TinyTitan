import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { generate } from '../web/benchmark-data'
import { PDFDocument } from 'pdf-lib'
import { unzipSync } from 'fflate'

async function photo(page:Page, type = 'image/jpeg') {
  const data = await page.evaluate(mime => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    const pixels = context.createImageData(canvas.width,canvas.height)
    let state = 17
    for (let i=0; i<pixels.data.length; i++) {
      state = (Math.imul(1664525,state) + 1013904223) >>> 0
      pixels.data[i] = i % 4 === 3 ? 255 : state >>> 24
    }
    context.putImageData(pixels,0,0)
    return canvas.toDataURL(mime,1).split(',')[1]
  },type)
  return Buffer.from(data,'base64')
}

async function download(page:Page,selector:string) {
  const pending = page.waitForEvent('download')
  await page.locator(selector).click()
  const file = await pending
  return {name:file.suggestedFilename(), buffer:await readFile(await file.path())}
}

test('Maximum offers the smallest verified archive first, defaults to ZIP on ties and preserves the manual format', async ({page}) => {
  test.setTimeout(60000)
  const input = Buffer.concat([...generate('code',250000)])
  await page.goto('./')
  for (const [size, winner, message] of [[500,'harsh','.harsh is smaller'],[1000,'zip','Equal size'],[2000,'zip','ZIP is smaller']] as const) {
    // The file input persists across routes. Wait for hash navigation to finish.
    await expect(page.locator('#pick')).toHaveText('Choose files')
    const buffer = input.subarray(0,size)
    await page.locator('#files').setInputFiles({name:'a',mimeType:'',buffer})
    await expect(page.locator('#preset option')).toHaveText(['Fast','Balanced','Maximum'])
    await expect(page.locator('#preset')).toHaveValue('balanced')
    await page.selectOption('#format','harsh')
    await page.selectOption('#preset','maximum')
    await expect(page.locator('#format')).toBeHidden()
    await page.selectOption('#preset','fast')
    await expect(page.locator('#format')).toHaveValue('harsh')
    await page.selectOption('#preset','maximum')
    await page.fill('#name','example')
    await page.click('#pack')
    await expect(page.locator('.verified')).toHaveText('Verified against original')
    await expect(page.locator('#comparison')).toContainText(message)
    const selected = await download(page,'a.primary[download]')
    const other = await download(page,'a[download]:not(.primary)')
    expect(selected.name).toBe('example.' + winner)
    expect(other.name).toBe(winner === 'zip' ? 'example.harsh' : 'example.zip')
    expect(selected.buffer.length).toBeLessThanOrEqual(other.buffer.length)
    expect(selected.buffer.equals(other.buffer)).toBe(false)
    await page.click('#open')
    await page.click('#unpack')
    expect((await download(page,'a[download]')).buffer.equals(buffer)).toBe(true)
    await page.click('nav a[href="#compress"]')
  }
})

test('opt-in photo review, slider changes, cancellation and exact recovery of an approved copy',async ({page}) => {
  test.setTimeout(60000)
  await page.goto('./')
  await page.setViewportSize({width:360,height:800})
  const original = await photo(page)
  await page.locator('#files').setInputFiles({name:'photo.jpg',mimeType:'image/jpeg',buffer:original})
  await expect(page.locator('#preserve')).toBeChecked()
  await expect(page.locator('#quality')).toHaveCount(0)
  await page.selectOption('#preset','maximum')
  await page.locator('#preserve').uncheck()
  await expect(page.locator('#save-disk')).toHaveCount(0)
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#pack')!.click()
    document.querySelector<HTMLButtonElement>('#cancel')!.click()
  })
  await expect(page.locator('#error')).toContainText('Cancelled')
  await page.click('#pack')
  await expect(page.locator('#pair img')).toHaveCount(2)
  await page.locator('#quality').press('ArrowLeft')
  await expect(page.locator('#review')).toHaveCount(0)
  await expect(page.locator('#target')).toHaveText('75')
  await page.click('#pack')
  await expect(page.locator('#pair img')).toHaveCount(2)
  await page.locator('#pair img').evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())))
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(360)
  const approved = await download(page,'#pair a')
  expect(approved.buffer.length).toBeLessThan(original.length)
  await page.click('#pack')
  await expect(page.locator('.verified')).toHaveText('Verified against selected copies')
  await expect(page.locator('#comparison')).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(360)
  await page.click('#open')
  await page.click('#unpack')
  const restored = await download(page,'a[download]')
  expect(restored.name).toBe('photo.jpg')
  expect(restored.buffer.equals(approved.buffer)).toBe(true)
})

test('changing the selection resets consent and unsupported content stays intact', async ({page}) => {
  await page.goto('./')
  const original = Buffer.from('unsupported document')
  await page.locator('#files').setInputFiles({name:'slides.ppt',mimeType:'',buffer:original})
  await expect(page.locator('.selection')).toContainText('Older Office')
  await expect(page.locator('#preserve')).toHaveCount(0)
  await page.locator('#files').setInputFiles({name:'slides.pptx',mimeType:'',buffer:original})
  await page.locator('#preserve').uncheck()
  await page.locator('[data-remove="0"]').click()
  await expect(page.locator('#preserve')).toBeChecked()
  await page.locator('#preserve').uncheck()
  await page.click('#pack')
  await expect(page.locator('#review')).toContainText('No smaller copies')
  await page.click('#pack')
  await expect(page.locator('.verified')).toHaveText('Verified against original')
  await page.click('#open')
  await page.click('#unpack')
  expect((await download(page,'a[download]')).buffer.equals(original)).toBe(true)
})

test('More tools works with the keyboard and the creator appears once per screen',async ({page}) => {
  await page.goto('./')
  await page.setViewportSize({width:320,height:720})
  const menu = page.locator('#tools summary')
  await menu.press('Enter')
  await expect(page.locator('#tools a').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await menu.press('Enter')
  await page.locator('nav a[href="#benchmark"]').click()
  await expect(page.locator('#bench-start')).toBeVisible()
  await expect(page.locator('#tools a').first()).toBeHidden()
  for (const route of ['benchmark','compress','extract','help','about','backup']) {
    await page.goto('./#'+route)
    await expect(page.getByText('Made By Harsh Khatri (Harsh02709)',{exact:true})).toHaveCount(1)
    await expect(page.locator('.signature a')).toHaveAttribute('href','https://github.com/Harsh02709')
  }
  await page.goto('./#about')
  await expect(page.locator('a[href="./notices.txt"]')).toBeVisible()
  await expect(page.locator('a[href="./fflate.txt"]')).toBeVisible()
})

test('offline review changes PNG to WebP, compacts a PDF and archives both as approved', async ({page,context,browserName}) => {
  test.skip(browserName !== 'chromium','Requires the WebP canvas encoder and service worker offline mode.')
  test.setTimeout(60000)
  await page.goto('./#help')
  await expect(page.locator('#offline-status')).toContainText('Ready offline')
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  await context.setOffline(true)
  await page.reload()
  await page.click('nav a[href="#compress"]')
  await expect(page.locator('#pick')).toHaveText('Choose files')
  const doc = await PDFDocument.create({updateMetadata:false})
  const sheet = doc.addPage([360,220])
  sheet.drawText('Sample text')
  sheet.drawImage(await doc.embedJpg(await photo(page)),{x:10,y:10})
  const pdf = Buffer.from(await doc.save({useObjectStreams:false}))
  const png = await photo(page,'image/png')
  await page.locator('#files').setInputFiles([
    {name:'cover.png',mimeType:'image/png',buffer:png},
    {name:'pages.pdf',mimeType:'application/pdf',buffer:pdf}
  ])
  await page.locator('#preserve').uncheck()
  await page.click('#pack')
  await expect(page.locator('#preview option')).toHaveText(['cover.png','pages.pdf'])
  const picture = await download(page,'#pair a')
  expect(picture.name).toBe('cover.webp')
  expect(picture.buffer.length).toBeLessThan(png.length)
  await page.selectOption('#preview','1')
  await expect(page.locator('#pair img, #pair iframe, #pair object')).toHaveCount(0)
  const copy = await download(page,'#pair a')
  expect(copy.buffer.length).toBeLessThan(pdf.length)
  expect((await PDFDocument.load(copy.buffer)).getPageCount()).toBe(1)
  await page.click('#pack')
  await expect(page.locator('.verified')).toHaveText('Verified against selected copies')
  const entries = unzipSync((await download(page,'a.primary[download]')).buffer)
  expect(Buffer.from(entries['cover.webp']).equals(picture.buffer)).toBe(true)
  expect(Buffer.from(entries['pages.pdf']).equals(copy.buffer)).toBe(true)
})
