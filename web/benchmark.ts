// Made By Harsh Khatri (Harsh02709)
import { temporary } from './disk'
import { icon } from './icons'
import { datasets, presets, sizes, speed, summary, formatChange, exportReport, type Dataset, type Report } from './benchmark-model'
import type { BenchmarkJob, BenchmarkMessage } from './benchmark-worker'
import type { Format } from './jobs'
import type { Preset } from './common'

const number = (value: number) => value.toLocaleString('en-US')
const bytes = (value: number) => number(value) + ' bytes'
const time = (ms: number) => ms < 1000 ? ms.toFixed(1) + ' ms' : (ms / 1000).toFixed(2) + ' s'
const rate = (n: number | null) => n === null ? '—' : n.toFixed(2) + ' MB/s'
const labels = { zip: 'ZIP', harsh: '.harsh' }
// Match the encoder effort used by Maximum in the compression screen.
const levels = { fast: 'Fast', balanced: 'Balanced', ultra: 'Maximum' }

function sizeAdvice(zip: number, harsh: number, input: number) {
  const gap = Math.abs(zip - harsh)
  const verdict = gap === 0 ? 'Same size. Choose ZIP for wider compatibility.' :
    (harsh < zip ? '.harsh' : 'ZIP') + ' is smaller by ' + number(gap) + (gap === 1 ? ' byte.' : ' bytes.')
  const note = Math.min(zip, harsh) >= input ? ' Neither archive saves space over the original.' :
    harsh < zip ? ' Use TinyTitan to open it.' : ''
  return `<p id="bench-verdict"><strong>${verdict}</strong>${note}</p>`
}

function table(report: Report, metrics: Record<Format, ReturnType<typeof summary>>) {
  const formats: Format[] = ['zip', 'harsh']
  const columns = formats.map(format => {
    const m = metrics[format]
    const change = m.savedBytes > 0 ? 'saved' : m.savedBytes < 0 ? 'added' : 'unchanged'
    const percent = m.savedPercent === null ? '' : formatChange(m.savedPercent).replace('<', '&lt;') + ' '
    const methods = new Set(report.results.flatMap(round => round[format].methods))
    return [
      number(m.archiveBytes),
      number(Math.abs(m.savedBytes)) + '<small>' + percent + change + '</small>',
      time(m.compressionMs) + '<small>' + rate(m.compressionMBps) + '</small>',
      time(m.extractionWithCrcMs) + '<small>' + rate(m.extractionMBps) + '</small>',
      time(m.byteComparisonMs), time(m.totalMs), [...methods].join(', ') || 'Empty file',
    ]
  })
  const fields = ['Archive bytes', 'Change in bytes', 'Compress', 'Extract with CRC', 'Compare bytes', 'Round trip', 'Method']
  return `<table aria-label="Verified round trips">
    <thead><tr><th scope="col">${report.rounds === 1 ? 'Metric' : 'Median'}</th><th scope="col">ZIP</th><th scope="col">.harsh</th></tr></thead>
    <tbody>${fields.map((name, i) => `<tr><th scope="row">${name}</th><td>${columns[0][i]}</td><td>${columns[1][i]}</td></tr>`).join('')}</tbody></table>`
}

function results(r: Report, url: string) {
  const dataset = r.dataset === 'file' ? 'Local file' : datasets[r.dataset]
  const rounds = r.rounds === 1 ? '1 round' : 'Median of ' + r.rounds + ' rounds'
  const metrics = { zip: summary(r, 'zip'), harsh: summary(r, 'harsh') }
  const level = r.preset === 'ultra' ? levels.ultra : presets[r.preset]
  return `<h2 class="verified" tabindex="-1">${icon('check')} Verified against original</h2>
    ${sizeAdvice(metrics.zip.archiveBytes, metrics.harsh.archiveBytes, r.size)}
    <p class="report-caption">${dataset} · ${bytes(r.size)} · ${level} · ${rounds}</p>
    <small>Preparation ${time(r.prepare)} · Full run ${time(r.elapsed)} · ${r.storage === 'disk' ? 'Temporary disk' : 'Memory'} output</small>
    ${table(r, metrics)}
    <div class="actions"><a class="button primary" href="${url}" download="tinytitan-benchmark.json">${icon('down')}Export JSON</a>
      <button id="bench-again">Run another</button></div>
    <details><summary>How to read the results</summary>
      <p>Both archives include headers and one file named input.bin. TinyTitan checked each CRC and compared every restored byte to the input. Speed uses original bytes and decimal MB.</p>
      <p>Preparation happens once before the trials. Each round trip covers compression, extraction and comparison. The full run includes preparation and all rounds for both formats. Results can vary with this device and other open apps.</p>
      <p>The export includes settings, byte counts and individual timings. It omits filenames, file contents and device identifiers.${r.preset === 'ultra' ? ' The exported preset for Maximum is called ultra.' : ''}</p></details>`
}

export function mountBenchmark(screen: HTMLElement, signal: AbortSignal) {
  screen.innerHTML = `<h1>Benchmark</h1>
    <section class="bench" id="bench-setup">
      <h2>ZIP vs .harsh</h2>
      <p>Try a sample or your own file. See which archive is smaller and how long each takes to compress and extract.</p>
      <div class="controls">
        <label id="bench-data">Sample<select id="bench-dataset">${Object.entries(datasets).map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select></label>
        <label id="bench-size">Size<select id="bench-bytes">${sizes.map(n => `<option value="${n}">${n === 1e9 ? '1 GB' : n / 1e6 + ' MB'}</option>`).join('')}</select></label>
        <div class="local" hidden>Local file<br><bdi></bdi></div>
        <label>Preset<select id="bench-preset">${Object.entries(levels).map(([key, label]) => `<option value="${key}" ${key === 'balanced' ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>Rounds<select id="bench-rounds"><option>1</option><option>3</option><option>5</option></select></label>
      </div>
      <p id="bench-notes" aria-live="polite"></p>
      <div class="actions"><button class="primary" id="bench-start" aria-describedby="bench-notes">Run benchmark ${icon('arrow')}</button>
        <button id="bench-choose">${icon('file')}Choose file</button><span id="bench-reset" hidden><button class="link">Use a sample</button></span></div>
      <input type="file" hidden id="bench-file">
    </section>
    <section class="bench" id="bench-output" hidden></section>
    <aside>${icon('shield')}Files and results stay on this device.</aside>`
  const $ = (selector: string) => screen.querySelector<HTMLElement>(selector)!
  const select = (name: string) => screen.querySelector<HTMLSelectElement>('#bench-' + name)!
  const setup = $('#bench-setup'), output = $('#bench-output')
  const error = document.getElementById('error')!
  const picker = $('#bench-file') as HTMLInputElement
  const startButton = $('#bench-start') as HTMLButtonElement
  const dataset = select('dataset'), sampleSize = select('bytes')
  const preset = select('preset'), rounds = select('rounds')
  let file: File | undefined
  let exportUrl = ''
  let run: AbortController | undefined

  function release() {
    if (exportUrl) URL.revokeObjectURL(exportUrl)
    exportUrl = ''
  }
  signal.addEventListener('abort', () => { run?.abort(); release() }, { once: true })
  function options() {
    const source: Dataset | 'file' = file ? 'file' : dataset.value as Dataset
    return { dataset: source, size: file?.size ?? Number(sampleSize.value),
      rounds: Number(rounds.value), preset: preset.value as Preset }
  }
  function configure() {
    const o = options()
    error.textContent = ''
    $('#bench-data').hidden = $('#bench-size').hidden = !!file
    $('.local').hidden = $('#bench-reset').hidden = !file
    $('.local bdi').textContent = file?.name ?? ''
    const notes = [bytes(o.size) + (file ? ' from your file.' : ' generated locally.')]
    if (o.size > sizes[1]) notes.push('Allow several minutes and about 3 GB of temporary storage. Keep this tab open.')
    else if (o.size >= sizes[1] || o.rounds > 1) notes.push('Longer runs can take several minutes and use more memory.')
    if (o.preset === 'ultra') notes.push('Maximum tries more methods and needs more time and memory.')
    $('#bench-notes').textContent = notes.join(' ')
    startButton.disabled = o.size > sizes[2]
    if (o.size > sizes[2]) error.textContent = 'Choose a file up to 1 GB (1,000,000,000 bytes).'
  }
  function restore() {
    release()
    output.hidden = true
    output.replaceChildren()
    setup.hidden = false
    startButton.focus()
  }

  async function start() {
    const job: BenchmarkJob = { ...options(), kind: 'benchmark', file }
    const controller = run = new AbortController()
    setup.hidden = true
    error.textContent = ''
    output.innerHTML = `<h2 aria-live="polite" id="bench-step">Preparing input</h2>
      <progress aria-label="Stage progress"></progress><p id="bench-meter"></p><button id="bench-stop">Cancel</button>`
    output.hidden = false
    $('#bench-stop').onclick = () => controller.abort()
    $('#bench-stop').focus()
    const bar = $('progress') as HTMLProgressElement
    const step = $('#bench-step'), meter = $('#bench-meter')
    const temps: Awaited<ReturnType<typeof temporary>>[] = []
    let worker: Worker | undefined
    let current = ''
    async function temp() {
      const item = await temporary()
      temps.push(item)
      controller.signal.throwIfAborted()
      return item.file
    }
    try {
      if (job.size > sizes[1]) {
        if (!file) job.sample = await temp()
        job.output = await temp()
      }
      controller.signal.throwIfAborted()
      const report = await new Promise<Report>((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
        worker = new Worker('./worker.js', { type: 'module' })
        worker.onerror = e => { e.preventDefault(); reject(Error('Benchmark stopped. Try a smaller input or reload.')) }
        worker.onmessage = ({ data }: MessageEvent<BenchmarkMessage>) => {
          if (data.kind === 'engine') {
            current = `Round ${data.round} of ${job.rounds} · ${labels[data.format]} · `
          } else if (data.kind === 'progress') {
            const title = current + data.stage
            if (step.textContent !== title) step.textContent = title
            if (data.total) bar.value = data.bytes / data.total
            else bar.removeAttribute('value')
            meter.textContent = data.total ? number(data.bytes) + ' of ' + bytes(data.total) + ' · ' + rate(speed(data.bytes, data.ms)) : ''
          } else if (data.kind === 'error') reject(Error(current + data.message))
          else resolve(data.report)
        }
        worker.postMessage(job)
      })
      if (signal.aborted) return
      const json = JSON.stringify(exportReport(report), null, 2)
      exportUrl = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      output.innerHTML = results(report, exportUrl)
      $('#bench-again').onclick = restore
      $('.verified').focus()
    } catch (e) {
      if (signal.aborted) return
      restore()
      error.textContent = controller.signal.aborted ? 'Benchmark cancelled. No scores were saved.' :
        e instanceof Error && !(e instanceof DOMException) ? e.message : 'Temporary storage is unavailable. Try a smaller input.'
    } finally {
      run = undefined
      worker?.terminate()
      const cleanup = await Promise.allSettled(temps.map(t => t.remove()))
      if (!signal.aborted && cleanup.some(r => r.status === 'rejected')) {
        error.textContent += ' Reload to retry removing temporary benchmark files.'
      }
    }
  }

  $('#bench-choose').onclick = () => picker.click()
  picker.onchange = () => {
    if (picker.files?.length) file = picker.files[0]
    picker.value = ''
  }
  $('#bench-reset button').onclick = () => { file = undefined; configure(); $('#bench-choose').focus() }
  setup.onchange = configure
  startButton.onclick = start
  configure()
}
