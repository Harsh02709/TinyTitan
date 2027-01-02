// Optional from the project root: node scripts/check-video.mjs
// Requires Playwright Chromium and FFmpeg with libvpx-vp9, libopus and ffprobe.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'

const worker = await build({
  stdin: {
    resolveDir:process.cwd(), loader:'ts',
    contents:`
      import { optimizeVideo } from './web/video'
      self.onmessage = async ({data}) => {
        const copy = await optimizeVideo(data, 0.8, () => {})
        self.postMessage(copy)
      }`,
  },
  write:false, bundle:true, minify:true, target:'es2022', format:'esm',
})
const folder = await mkdtemp(join(tmpdir(), 'tinytitan-video-'))
const source = join(folder, 'input.webm')
const result = join(folder, 'result.webm')
const captioned = join(folder, 'subtitles.mkv')
const text = join(folder, 'sample.srt')
function ffmpeg(...args) {
  execFileSync('ffmpeg', ['-v', 'error', ...args])
}
function inspect(file) {
  const { streams, format } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-count_frames', '-of', 'json', '-show_entries',
    'stream=codec_type,width,height,channels,nb_read_frames:format=duration', file,
  ]))
  const [video, audio] = streams
  assert.equal(streams.length, 2)
  assert.equal(video.codec_type, 'video')
  assert.equal(video.width, 320)
  assert.equal(video.height, 240)
  assert.equal(Number(video.nb_read_frames), 48)
  assert.equal(audio.codec_type, 'audio')
  assert.equal(audio.channels, 1)
  assert.ok(Number(audio.nb_read_frames) >= 99)
  assert.ok(Math.abs(Number(format.duration) - 2) < 0.08)
}

let browser
try {
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24',
    '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=2', '-t', '2', '-threads', '2',
    '-c:v', 'libvpx-vp9', '-lossless', '1', '-deadline', 'realtime', '-cpu-used', '7', '-c:a', 'libopus', source)
  await writeFile(text, '1\n00:00:00,000 --> 00:00:01,000\nCaption\n')
  ffmpeg('-i', source, '-i', text, '-map', '0', '-map', '1', '-c', 'copy', captioned)

  browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH })
  const page = await browser.newPage()
  await page.route('**/*', route => route.request().url().endsWith('/worker.js')
    ? route.fulfill({ contentType:'text/javascript', body:worker.outputFiles[0].text })
    : route.fulfill({ contentType:'text/html', body:'<!doctype html><input type=file>' }))
  await page.goto('http://127.0.0.1/')
  async function convert(path) {
    await page.locator('input').setInputFiles(path)
    return page.evaluate(() => new Promise((resolve, reject) => {
      const w = new Worker('./worker.js', { type:'module' })
      const timer = setTimeout(() => reject(Error('Video test timed out')), 30000)
      w.onerror = () => reject(Error('Video worker failed'))
      w.onmessage = async ({data}) => {
        clearTimeout(timer)
        w.terminate()
        if (!data) return resolve(null)
        resolve({ extension:data.extension, bytes:Array.from(new Uint8Array(await data.blob.arrayBuffer())) })
      }
      w.postMessage(document.querySelector('input').files[0])
    }))
  }
  assert.equal(await convert(captioned), null)
  const copy = await convert(source)
  assert.equal(copy?.extension, 'webm')
  assert.ok(copy.bytes.length < (await stat(source)).size)
  await writeFile(result, Uint8Array.from(copy.bytes))
  inspect(source)
  inspect(result)
  console.log('Smaller WebM retained 48 frames, sound and duration. Captioned input skipped.')
} finally {
  await browser?.close()
  await rm(folder, { recursive:true, force:true })
}
