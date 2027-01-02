// Made By Harsh Khatri (Harsh02709)
import { checkName, validatePaths, type Source, type Preset } from './common'
import { canStage, cleanTemporary, pendingWarning, temporary } from './disk'
import { startOffline, offlineHelp, resetLocal } from './offline'
import { mountBackup } from './backup'
import { formatChange } from './benchmark-model'
import { mountBenchmark } from './benchmark'
import { icon } from './icons'
import { drop, selected, demo, folderInput } from './files'
import { fileKind, prepareCopies, type Review, typeSummary } from './copies'
import { type Comparison, type Format, type Job, type Reply, type Stats, type Info, limit, memoryLimit, diskLimit, volumePartLimit, blockSizes, defaultBlock } from './jobs'

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!
const input = (id: string) => $(id) as HTMLInputElement
const screen = $('#screen')
const routes = ['compress', 'extract', 'benchmark', 'help'] as const
type Route = typeof routes[number] | 'about' | 'backup'
const titles = { compress: 'Compress files', extract: 'Extract files', benchmark: 'Benchmark', help: 'Help', about: 'About TinyTitan', backup: 'Versioned Backup' }
const titleCase = (s: string) => s[0].toUpperCase() + s.slice(1)
const bytes = (n: number) => {
  const power = n ? Math.max(0, Math.min(4, Math.floor(Math.log(n) / Math.log(1000)))) : 0
  return (n / 1000 ** power).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + ['B','KB','MB','GB','TB'][power]
}
const ms = (n: number) => n < 1000 ? n.toFixed(1) + ' ms' : (n / 1000).toFixed(2) + ' s'
const rate = (n: number, t: number) => t > 0 ? bytes(n * 1000 / t) + '/s' : '—'
const escape = (s: string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let tool = new AbortController()
let route: Route = 'compress'
let files: Source[] = []
let archive: File | undefined
let partCount = 0
let openBackup = false
let items: Info[] = []
let chosen = new Set<string>()
let filter = ''
let filtered: Info[] = []
let blockSize = defaultBlock
let name = 'archive'
let format: Format = 'zip'
let preset: Preset = 'balanced'
let worker: Worker | undefined
let scan: AbortController | undefined
type Picker = (options: {mode: 'read' | 'readwrite'}) => Promise<FileSystemDirectoryHandle>
const picker = (window as Window & { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(window)
const canSave = picker && canStage()
let staging: Awaited<ReturnType<typeof temporary>> | undefined
let pendingFolder = ''
let page = 0
void startOffline()
void cleanTemporary().catch(() => {})
function stop() {
  worker?.terminate()
  worker = undefined
  scan?.abort()
  scan = undefined
  const temp = staging
  staging = undefined
  void temp?.remove().catch(() => {})
  const warning = pendingWarning(pendingFolder)
  pendingFolder = ''
  return warning
}
let urls: string[] = []
const revoke = () => { urls.forEach(url => URL.revokeObjectURL(url)); urls = [] }
const privacy = `<aside>${icon('shield')} <span>Processed locally. Your files never leave your device.</span></aside>`
const again = '<button id="reset">Start over</button>'

$('nav').innerHTML = routes.map(r => r === 'benchmark' ?
  `<details id="tools"><summary>More tools</summary><div>
    <a href="#benchmark">${icon('benchmark')}Benchmark</a>
    <a href="#backup">${icon('folder')}Versioned Backup</a>
  </div></details>` : `<a href="#${r}">${icon(r)}${titleCase(r)}</a>`).join('')
const tools = $('#tools') as HTMLDetailsElement
document.addEventListener('click', e => {
  if (!(e.target as Element).closest('#tools summary')) tools.open = false
})
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && tools.open) {
    tools.open = false
    $('#tools summary').focus()
  }
})
tools.addEventListener('focusout', e => {
  if (e.relatedTarget && !tools.contains(e.relatedTarget as Node)) tools.open = false
})
function theme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark)
  $('#theme').innerHTML = icon(dark ? 'sun' : 'moon')
  $('#theme').ariaLabel = dark ? 'Use light theme' : 'Use dark theme'
}
let dark = matchMedia('(prefers-color-scheme:dark)').matches
try { dark = JSON.parse(localStorage.getItem('tinytitan-dark') ?? String(dark)) } catch {}
theme(dark)
$('#theme').onclick = () => {
  theme(dark = !dark)
  try { localStorage.setItem('tinytitan-dark', JSON.stringify(dark)) } catch {}
}

function show(body: string) {
  $('#error').textContent = ''
  screen.innerHTML = `<h1>${titles[route]}</h1>${body}`
}
function fail(error: unknown) {
  $('#error').textContent = error instanceof Error ? error.message : String(error)
  $('#error').scrollIntoView({ block: 'nearest' })
}
function clear() {
  tool.abort()
  tool = new AbortController()
  revoke()
  const warning = stop()
  files = []
  resetCopies()
  archive = undefined
  partCount = 0
  items = []
  chosen.clear()
  filter = ''
  filtered = []
  blockSize = defaultBlock
  page = 0
  name = 'archive'
  format = 'zip'
  preset = 'balanced'
  return warning
}

function choose() {
  const pack = route === 'compress'
  show(`<section class="drop">
    <img class="box" src="./box.svg" alt="">
    <h2>${pack ? 'Drop files or folders here' : 'Drop an archive here'}</h2>
    <p>${pack ? 'or choose from your device' : 'Open a ZIP or .harsh archive from your device'}</p>
    <div class="actions">
      <button class="primary" id="pick">${icon('plus')}${pack ? 'Choose files' : 'Choose archive'}</button>
      ${pack ? `<button id="directory">${icon('folder')}Choose folder</button>` :
        `<button id="pick-parts" aria-describedby="parts-hint">${icon('parts')}Open parts</button>
         <input type="file" id="parts" multiple hidden>`}
    </div>
    ${pack ? `<button class="link sample" id="sample">${icon('sample')}Try a sample</button>` :
      '<p id="parts-hint">For split archives, select volumes.txt and all numbered parts together.</p>'}
  </section>${privacy}`)
}

function options() {
  return `<label>Compression<select id="preset">${['fast','balanced','maximum'].map(p =>
    `<option value="${p}" ${p === preset ? 'selected' : ''}>${titleCase(p)}</option>`).join('')}</select></label>`
}

function list(entries: {path: string; dir: boolean; size: number; blob?: Blob}[], mode: 'add' | 'select' | 'save') {
  page = Math.min(page, Math.max(0, Math.ceil(entries.length / 50) - 1))
  const rows = entries.slice(page * 50, page * 50 + 50).map(({ path, dir, size, blob }, i) => {
    const idx = page * 50 + i
    let action = ''
    if (mode === 'add') action = `<button class="square" data-remove="${idx}" aria-label="Remove ${escape(path)}">${icon('close')}</button>`
    if (mode === 'select') action = `<input type="checkbox" data-item="${idx}" aria-label="Select ${escape(path)}" ${chosen.has(path) ? 'checked' : ''}>`
    if (mode === 'save' && !dir && blob) action = download(blob, path.split('/').pop()!)
    return `<li>${icon(dir ? 'folder' : 'file')}<bdi>${escape(path)}${dir ? '/' : ''}</bdi><small>${dir ? '' : bytes(size)}</small>${action}</li>`
  }).join('')
  return `<ul>${rows}</ul>` + (entries.length > 50 ? `<div class="actions"><button id="prev" ${!page ? 'disabled' : ''}>Previous</button>${page+1} / ${Math.ceil(entries.length/50)}<button id="next" ${(page+1)*50 >= entries.length ? 'disabled' : ''}>Next</button></div>` : '')
}

let restored: Source[] | undefined
const withSize = (f: Source) => ({ ...f, size: f.blob.size })
const sum = (items:Source[]) => items.reduce((total, f) => total + f.blob.size, 0)
const inputs = () => review?.files ?? files
let quality = 80
let preserve = true
let review: Review | undefined
function resetCopies() {
  review = undefined
  quality = 80
  preserve = true
}

function copies() {
  const {candidates,labels,warning} = typeSummary(files)
  if (!candidates && warning) return '<p class="note">' + warning + '</p>'
  if (!candidates) return labels.includes('legacy Office')
    ? '<p class="note">Older Office files are archived unchanged. Use PPTX, DOCX or XLSX to try smaller copies.</p>' : ''
  return `<div class="copies">
    <div class="row"><label><input type="checkbox" id="preserve" ${preserve ? 'checked' : ''}>Preserve original quality</label>
      <small>${labels}</small></div>
    ${warning ? '<p>' + warning + '</p>' : ''}
    ${preserve ? '<p>Turn off to try smaller copies before archiving.</p>' : `
      <p>Copies may lose detail or metadata. PNGs may become WebP. Videos up to five minutes may change format. Keep your originals.</p>
      <label for="quality">Quality target <output for="quality" id="target">${quality}</output></label>
      <input type="range" min="40" max="95" step="5" value="${quality}" id="quality">
      <div class="row"><small>Smaller files</small><small>Higher quality</small></div>`}
    ${review ? reviewMarkup(review) : ''}
  </div>`
}
function reviewMarkup({changes,skipped}:Review) {
  if (!changes.length) return `<p id="review">No smaller copies available. Unsupported files and files that didn’t shrink will stay unchanged.</p>`
  return `<div id="review">
    <strong>${changes.length} smaller ${changes.length === 1 ? 'copy' : 'copies'} · ${bytes(sum(files) - sum(inputs()))} saved</strong>
    <p>${skipped ? 'Some files were unsupported or didn’t shrink. ' : ''}Check each copy before using it in the archive. Download documents to review them.</p>
    ${changes.length > 1 ? `<select id="preview" aria-label="Review a file">${changes.map(i =>
      `<option value="${i}">${escape(files[i].path)}</option>`).join('')}</select>` : ''}
    <div id="pair"></div>
  </div>`
}

function showPair(index:number) {
  revoke()
  const copy = inputs()[index]
  const figures = [files[index],copy].map(({path,blob}, i) => {
    const kind = fileKind(path)
    let media = ''
    if (kind === 'video' || kind === 'jpeg' || kind === 'png' || kind === 'webp') {
      const mime = kind === 'video' ? (/\.webm$/i.test(path) ? 'video/webm' : /\.mkv$/i.test(path) ?
        'video/x-matroska' : /\.mov$/i.test(path) ? 'video/quicktime' : 'video/mp4') : 'image/' + kind
      const url = URL.createObjectURL(blob.slice(0,blob.size,mime))
      urls.push(url)
      media = kind === 'video' ? `<video src="${url}" controls preload="metadata" playsinline></video>` :
        `<img src="${url}" alt="${i ? 'Smaller copy' : 'Original'}">`
    }
    return `<figure>${media}<figcaption>${i ? 'Copy' : 'Original'} · ${bytes(blob.size)}<bdi>${escape(path)}</bdi></figcaption></figure>`
  })
  $('#pair').innerHTML = `<div class="figures">${figures.join('')}</div>${download(copy.blob,copy.path.split('/').pop()!,'Download copy',false)}`
}
async function previewCopies() {
  const controller = scan = new AbortController()
  busy()
  try {
    const prepared = await prepareCopies(files,quality / 100,controller.signal,(done,total,fraction = 0) => {
      $('#stage').textContent = 'Preparing smaller copies'
      $('#meter').textContent = 'File ' + (done + 1) + ' of ' + total
      const bar = $('progress') as HTMLProgressElement
      bar.value = (done + fraction) / total
    })
    if (controller.signal.aborted) return
    scan = undefined
    review = prepared
    render()
    $('#review').tabIndex = -1
    $('#review').focus()
  } catch (error) {
    if (!controller.signal.aborted) { scan = undefined; render(); fail(error) }
  }
}
function selection() {
  const count = files.length
  const preview = !preserve && !review
  const changed = !!review?.changes.length
  show(`<section class="selection"><div class="row"><strong>${count} item${count === 1 ? '' : 's'} · ${bytes(sum(files))}</strong>
    <div class="actions"><button class="link" id="pick">Add files</button><button class="link" id="directory">Add folder</button><button class="link" id="reset">Clear</button></div></div>
    ${list(files.map(withSize), 'add')}
    <div class="fields"><label>Archive name<input id="name" value="${escape(name)}" maxlength="245"></label>${options()}<label id="format-field">Format<select id="format"><option value="zip">ZIP</option><option value="harsh" ${format === 'harsh' ? 'selected' : ''}>.harsh</option></select></label></div>
    <p id="hint" aria-live="polite"></p>
    <details id="advanced" ${format === 'zip' ? 'hidden' : ''}>
      <summary>Advanced settings</summary>
      <label>.harsh block size<select id="block-size">${blockSizes.map(n =>
        `<option value="${n}" ${n === blockSize ? 'selected' : ''}>${n === defaultBlock ? '1 MiB (default)' : n / 1024 + ' KiB'}</option>`).join('')}</select></label>
      <p class="note">Each block starts a new match history. Smaller blocks use shorter reads and add more headers.</p>
    </details>
    ${copies()}
    <div class="actions"><button id="pack" class="primary">${preview ? 'Preview smaller copies' : changed ? 'Compress with copies' : 'Compress'} ${icon('arrow')}</button>
      ${canSave && !preview ? '<button id="save-disk">' + icon('folder') + (changed ? 'Save with copies to folder' : 'Compress to folder') + '</button>' : ''}</div>
    <p class="note">Downloads up to 256 MiB. ${canSave ? 'Save larger jobs to a new subfolder with temporary disk space.' : 'For larger jobs, use desktop Chromium or split the selection.'}</p>
    </section>${privacy}`)
  hint()
  if (changed) showPair(review!.changes[0])
}
function hint() {
  const both = preset === 'maximum'
  $('#format-field').hidden = both
  $('#advanced').hidden = !both && format !== 'harsh'
  const total = sum(inputs())
  const zip64 = !both && format === 'zip' && inputs().some(f => f.blob.size >= 0xffffffff)
  input('#pack').disabled = total > diskLimit || (total > memoryLimit && (preserve || !!review))
  if ($('#save-disk')) input('#save-disk').disabled = total > diskLimit || zip64
  $('#hint').textContent = total > diskLimit ? 'Over the 4 GiB job limit. Remove some items to continue.' :
    zip64 ? 'This file requires ZIP64. Choose .harsh or select smaller files.' :
    total > memoryLimit && !canSave && (preserve || review) ? 'Too large for a download here. Select fewer items or use desktop Chromium.' :
    both ? 'Maximum compares ZIP and .harsh, then picks the smaller verified archive. This takes longer.' :
    format === 'harsh' ? 'Open .harsh with TinyTitan or its command line tool.' : ''
}

function inspect(message = '') {
  show(`<section class="inspect"><div class="row"><strong><bdi>${escape(archive!.name)}</bdi> · ${format === 'zip' ? 'ZIP' : '.harsh'}</strong>${again}</div>
    ${partCount ? `<p id="part-summary" class="note" role="status">${partCount} part${partCount === 1 ? '' : 's'} · ${bytes(archive!.size)}. Part checksums passed. Use Check integrity to verify the files inside.</p>` : ''}
    ${format === 'harsh' && items[0]?.path === 'backup.txt'
      ? '<button class="link" id="view-versions">Open in Versioned Backup</button>' : ''}
    ${items.length > 1 ? `<input type="search" id="filter" placeholder="Find files or folders" aria-label="Filter archive paths" value="${escape(filter)}" maxlength="1024">` : ''}
    <div class="row"><span id="count" role="status"></span><div class="actions">
      <button class="link" id="toggle"></button>
      <button class="link" id="only" hidden>Select only matches</button></div></div>
    <div id="matches"></div>
    <div class="actions">${picker ? '<button id="restore-disk" class="primary">' + icon('folder') + 'Restore to folder</button>' : ''}
    <button id="unpack" class="${picker ? '' : 'primary'}">Extract selected ${icon('arrow')}</button>
    <button id="restore-zip">Save tree as ZIP</button>
    <button id="check">${icon('shield')}Check integrity</button></div>
    <p class="note" id="restore-note"></p><p id="checked" role="status"></p></section>`)
  showMatches()
  if (message) {
    const status = $('#checked')
    status.textContent = message
    status.className = 'verified'
    status.tabIndex = -1
    status.focus()
  }
}

function showMatches() {
  const needle = filter.normalize('NFC').toLowerCase()
  filtered = needle ? items.filter(({path}) => path.normalize('NFC').toLowerCase().includes(needle)) : items
  $('#matches').innerHTML = filtered.length ? list(filtered, 'select') : '<p>No matching paths. Try another name.</p>'
  $('#only').hidden = !filter
  input('#only').disabled = !filtered.length
  updateCount()
}

function updateCount() {
  const current = items.filter(item => chosen.has(item.path))
  const size = current.reduce((s,i) => s + i.size, 0)
  const hidden = chosen.size - filtered.filter(item => chosen.has(item.path)).length
  $('#count').textContent = (filter ? filtered.length + ' matches · ' : '') +
    chosen.size + ' of ' + items.length + ' selected · ' + bytes(size) + (hidden ? ' · ' + hidden + ' hidden and selected' : '')
  $('#toggle').textContent = chosen.size === items.length ? 'Deselect all' : 'Select all'
  $('#checked').textContent = ''
  $('#checked').classList.remove('verified')
  input('#unpack').disabled = size > memoryLimit || !current.some(i => !i.dir)
  input('#restore-zip').disabled = !chosen.size || size > memoryLimit
  input('#check').disabled = !chosen.size || size > diskLimit
  if (picker) input('#restore-disk').disabled = !chosen.size || size > diskLimit
  $('#restore-note').textContent = size > diskLimit ? 'Over the 4 GiB limit. Select fewer items to continue.' :
    size > memoryLimit ? 'Over the download limit. Check integrity here, or restore to a folder in desktop Chromium.' :
    'Extract selected gives individual files. Save tree as ZIP keeps folders. Check integrity verifies the selected checksums without saving files.'
}
function download(blob: Blob, filename: string, label = 'Download', primary = true) {
  const url = URL.createObjectURL(blob)
  urls.push(url)
  return `<a class="button${primary ? ' primary' : ''}" href="${url}" download="${escape(filename)}">${icon('down')}${label}</a>`
}
const formatLabel = (f:Format) => f === 'zip' ? 'ZIP' : '.harsh'
function recommendation({zip,harsh,winner}:Comparison) {
  if (zip === undefined || harsh === undefined) return `<p id="comparison">Only ${formatLabel(winner)} fit the size limit. No size comparison was possible.</p>`
  const gap = Math.abs(zip - harsh)
  const result = !gap ? 'Equal size. ZIP opens on more devices.' :
    formatLabel(winner) + ' is smaller by ' + gap.toLocaleString('en-US') + (gap === 1 ? ' byte.' : ' bytes.')
  return `<div id="comparison"><strong>${result}</strong>
    <p>ZIP ${zip.toLocaleString('en-US')} bytes · .harsh ${harsh.toLocaleString('en-US')} bytes</p>
    ${winner === 'harsh' ? '<p>Use TinyTitan to open .harsh.</p>' : ''}</div>`
}
function stats(s: Stats, comparison?:Comparison) {
  const changed = !!review?.changes.length
  const original = sum(files)
  const diff = original - s.output
  const rows = (data:string[][]) => `<dl>${data.map(([key,value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>`
  return `<h2 class="verified">${icon('check')} Verified against ${changed ? 'selected copies' : 'original'}</h2>
    ${changed ? '<p>The archive restores your reviewed copies and all unchanged files. Keep your originals.</p>' : ''}
    ${comparison ? recommendation(comparison) : ''}
    ${rows([
      ['Original', bytes(original)],
      ...(changed ? [['After conversion', bytes(s.input)]] : []),
      ['Archive', bytes(s.output)],
      [diff < 0 ? 'Increased by' : 'Saved', bytes(Math.abs(diff)) + (original ? ' (' + formatChange(100 * diff / original) + ')' : '')],
    ])}
    ${diff < 0 ? '<p>Headers and filenames can make an archive larger than the input.</p>' : ''}
    <details id="timings"><summary>Details · ${ms((comparison?.elapsedMs ?? s.total) + (review?.ms ?? 0))} total</summary>
    ${rows([
      ...(review ? [['Preparing copies', ms(review.ms)]] : []),
      ...(changed ? [['Saved by conversion', bytes(original - s.input)],
        [s.output > s.input ? 'Added by archive' : 'Saved by archive', bytes(Math.abs(s.input - s.output))]] : []),
      ...(comparison ? [['Comparison and final output', ms(comparison.elapsedMs)]] : []),
      [formatLabel(comparison?.winner ?? format) + ' compression', ms(s.pack) + ' · ' + rate(s.input, s.pack)],
      ['Extraction with CRC', ms(s.unpack)], ['Byte comparison', ms(s.compare)], ['Method', s.methods.join(', ') || 'Directory only']
    ])}</details>`
}

function downloads(file:File, comparison?:Comparison) {
  if (!comparison) return download(file,file.name)
  const other = comparison.winner === 'zip' ? 'harsh' : 'zip'
  return download(file,file.name,'Download ' + formatLabel(comparison.winner)) +
    (comparison.alternate ? download(comparison.alternate,name + '.' + other,'Download ' + formatLabel(other),false) : '')
}

let packed: File | undefined
let inspectPacked = false
function result(data: Reply) {
  switch (data.kind) {
    case 'error': render(); fail(data.message); break
    case 'index':
      if (data.joined) archive = data.joined.archive
      partCount = data.joined?.count ?? 0
      format = data.format
      items = data.entries
      filter = ''
      page = 0
      chosen = new Set(items.map(i => i.path))
      inspect()
      break
    case 'checked':
      inspect('CRC-32 passed for ' + data.count + (data.count === 1 ? ' item' : ' items') + ' · ' + bytes(data.size) + '. No files were written.')
      break
    case 'saved':
      show(`<section>${data.stats ? stats(data.stats,data.comparison) : '<h2 class="verified">' + icon('check') + 'CRC-32 passed</h2>'}
        <p>Saved and checked ${data.stats ? '<bdi>' + escape(name) + '.' + (data.comparison?.winner ?? format) + '</bdi> ' : ''}in <strong>${escape(data.folder)}</strong> in your chosen folder.</p>${again}</section>`)
      break
    case 'packed':
      packed = new File([data.archive], name + '.' + (data.comparison?.winner ?? format))
      show(`<section class="packed">${stats(data.stats,data.comparison)}<div class="actions">${downloads(packed,data.comparison)}<button id="open">Inspect archive</button>${again}</div></section>`)
      break
    case 'restored':
      revoke()
      if (data.zip) {
        show(`<section><h2 class="verified">${icon('check')} CRC-32 passed</h2><p>Selected paths preserved in a verified ZIP.</p><div class="actions">${download(data.zip,'restored.zip')}${again}</div></section>`)
        break
      }
      restored = data.files
      if (page * 50 >= restored.length) page = 0
      show(`<section><div class="row"><h2 class="verified">${icon('check')} CRC-32 passed</h2>${again}</div>
        <p>Download files individually. Browser downloads use the filename only.</p>${list(restored.map(withSize),'save')}</section>`)
      break
  }
}
function busy() {
  revoke()
  show(`<section aria-live="polite"><h2 id="stage">Scanning</h2><progress aria-labelledby="stage"></progress><p id="meter"></p><button id="cancel">Cancel</button></section>`)
  $('#cancel').focus()
}
function run(job: Job) {
  busy()
  try { startWorker(job) } catch { cancel('Unable to start this job. Reload or try fewer files.') }
}
function startWorker(job: Job) {
  const w = worker = new Worker('./worker.js', { type: 'module' })
  w.onerror = e => { e.preventDefault(); if (worker === w) cancel('Worker stopped. Try a smaller input or reload the page.') }
  w.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (worker !== w) return
    if (data.kind === 'progress') {
      const bar = $('progress') as HTMLProgressElement
      $('#stage').textContent = data.stage
      if (data.total) bar.value = data.bytes / data.total
      else bar.removeAttribute('value')
      const seconds = data.ms >= 1200 && data.bytes && data.bytes >= data.total * 0.05 ?
        Math.round((data.total - data.bytes) * data.ms / data.bytes / 1000) : 0
      $('#meter').textContent = data.total ? bytes(data.bytes) + ' of ' + bytes(data.total) + ' · ' + rate(data.bytes, data.ms) +
        (seconds > 1 ? ' · About ' + seconds + ' s left in this stage' : '') : ''
      return
    }
    const warning = stop()
    if (data.kind === 'error') data.message += warning
    result(data)
  }
  w.postMessage(job)
}
function cancel(message: string) {
  const warning = stop()
  render()
  fail(message + warning)
}

function checkedName() {
  if (!name.trim()) throw Error('Enter an archive name.')
  const full = name + '.' + format
  if (preset === 'maximum') checkName(name + '.harsh')
  checkName(full)
  return full
}

async function chooseDirectory(action: 'input' | 'pack' | 'unpack') {
  if (!picker) return
  const controller = scan = new AbortController()
  const {signal} = controller
  try {
    const picked = picker({mode:action === 'input' ? 'read' : 'readwrite'})
    busy()
    $('#stage').textContent = 'Choose a folder'
    const parent = await picked
    signal.throwIfAborted()
    if (action === 'input') {
      $('#stage').textContent = 'Reading folder'
      const sources = await folderInput(parent, signal)
      signal.throwIfAborted()
      add(sources)
    } else {
      const folder = 'TinyTitan-' + crypto.randomUUID().slice(0, 12)
      if (action === 'pack') {
        const temp = await temporary()
        if (signal.aborted) return await temp.remove()
        staging = temp
        pendingFolder = folder
        run({ kind:'pack', files:inputs(), preset, format, blockSize, disk:{parent, folder, name:checkedName(), temp:temp.file} })
      } else {
        pendingFolder = folder
        run({ kind:'unpack', archive:archive!, selected:items.filter(i => chosen.has(i.path)), disk:{parent, folder} })
      }
    }
    scan = undefined
  } catch (error) {
    if (!signal.aborted) cancel(error instanceof DOMException ?
      error.name === 'AbortError' ? 'Folder selection cancelled.' : 'Cannot access this folder or temporary storage. Check permissions or use a download.' :
      error instanceof Error ? error.message : 'Unable to access the folder.')
  }
}

function render(opened?: Blob) {
  revoke()
  restored = undefined
  packed = undefined
  if (route === 'compress') return files.length ? selection() : choose()
  if (route === 'extract') return items.length ? inspect() : choose()
  if (route === 'benchmark') return mountBenchmark(screen, tool.signal)
  if (route === 'backup') return mountBackup(screen, tool.signal, picker, opened)
  show(route === 'help' ? `<section>
    <h2>How do I share an archive?</h2><p>Choose ZIP for easy sharing. Fast prioritizes speed. Balanced is the default. Maximum tries both ZIP and .harsh, checks the restored bytes and picks the smaller archive. ZIP wins a tie. Large jobs may keep just one download.</p>
    <h2>Why do photos and videos shrink so little?</h2><p>Most cameras already compress them. ZIP has no guaranteed saving. Headers and filenames may even make archives larger. To try smaller copies, turn off Preserve original quality, choose a quality target and review the results. Compression keeps the exact files you approve. A converted copy cannot restore the original.</p>
    <h2>What can I make smaller?</h2><p>Try JPEG, PNG or WebP up to 24 MiB, plus simple PDFs and pictures in PPTX, DOCX or XLSX documents up to 16 MiB. Some browsers can also convert MP4, MOV, MKV and WebM clips up to 64 MiB and five minutes. Formats and metadata can change. Download and check important documents before accepting. The app tries up to 128 files and 256 MiB per batch. Older PPT files, unsupported inputs and files that do not shrink stay unchanged.</p>
    <h2>What is a benchmark?</h2><p>A <a href="#benchmark">benchmark</a> measures archive size and time on the same files. It also checks that both formats restore your data correctly.</p>
    <h2>What opens .harsh?</h2><p>Choose Extract here or use the TinyTitan native CLI. This format uses independent blocks with run-length or LZ77 compression, optionally with Huffman codes. Standard ZIP tools cannot open it.</p>
    <h2>How do I open a split archive?</h2><p>In <a href="#extract">Extract</a>, choose Open parts and select volumes.txt with every numbered part from one TinyTitan set. You can also drop the folder. The browser checks each part, then lets you select files to verify or restore. For sets over 4 GiB, use the TinyTitan CLI join command.</p>
    <h2>Do files get uploaded?</h2><p>No. Your browser downloads the tools and processes your data locally. Use a current browser with DEFLATE support. Downloads are limited to 256 MiB. Drop a folder to include empty subfolders. Basic folder inputs can omit them.</p>
    <h2>How do I keep folders?</h2><p>Use Restore to folder in supported desktop browsers, or Save tree as ZIP. Folder jobs accept up to 4 GiB of input or restored data. ZIP32 has a separate limit below 4 GiB for the complete archive. Allow space for a temporary archive and the saved copy. Check a destination for incomplete output after an interruption.</p>
    <h2>Can I keep multiple versions?</h2><p>Open <a href="#backup">Versioned Backup</a> to save several snapshots in one .ttbackup file. Add a complete folder each time. Matching chunks share space. Select a version to see what changed, then restore only the paths you need. Keep the previous copy until you check the new one.</p>
    <h2>How do I check a backup?</h2><p>Open an archive in Extract and choose Check integrity to read selected files and validate their checksums without writing to disk. To check against your originals, restore the backup and compare every byte. Keep a separate copy.</p>
    <h2>Can I recover damaged files?</h2><p>Try the original copy. Encrypted, ZIP64 and damaged archives are unsupported. CRC-32 detects accidental damage, not tampering.</p>
    ${offlineHelp}</section>` :
    `<section><h2>Local archive tools</h2><p>TinyTitan creates, checks and restores lossless archives in your browser. No account or server processing is required.</p><p><a href="https://github.com/Harsh02709/TinyTitan" rel="noreferrer">TinyTitan on GitHub</a></p>
    <h2>Libraries</h2><p>ZIP uses fflate. Smaller video and document copies use Mediabunny and pdf-lib.</p>
    <a href="./fflate.txt">fflate license</a> · <a href="./notices.txt">Other library notices</a></section>`)
}

function openParts(parts: Source[]) {
  archive = undefined
  items = []
  partCount = 0
  run({ kind:'volumes', files:parts })
}

function add(next: Source[]) {
  if (!next.length) throw Error('No files found. Try dropping the folder here.')
  if (route === 'extract') {
    if (next.length !== 1 || next[0].dir) return openParts(next)
    archive = next[0].blob as File
    items = []
    return run({ kind:'scan', archive })
  } else {
    validatePaths([...files, ...next])
    files = files.concat(next)
    resetCopies()
  }
  page = 0
  render()
}
screen.addEventListener('change', event => {
  const target = event.target as HTMLInputElement
  if (target.id === 'quality' && review) {
    review = undefined
    render()
    $('#quality').focus()
  }
  if (target.id !== 'parts' || !target.files?.length || route !== 'extract') return
  try {
    if (target.files.length > volumePartLimit + 1) throw Error('Choose up to 4,096 parts and volumes.txt.')
    openParts(selected(target.files))
  } catch (error) { fail(error) }
  target.value = ''
})
for (const id of ['#files','#folder']) {
  const control = input(id)
  control.onchange = () => {
    try { if (control.files?.length) add(selected(control.files)) } catch (e) { fail(e) }
    control.value = ''
  }
}
screen.oninput = e => {
  const target = e.target as HTMLInputElement
  if (target.id === 'name') name = target.value
  if (target.id === 'preserve') {
    preserve = target.checked
    review = undefined
    render()
    $('#preserve').focus()
  }
  if (target.id === 'quality') {
    quality = Number(target.value)
    $('#target').textContent = String(quality)
    if (review) {
      input('#pack').disabled = true
      if ($('#save-disk')) input('#save-disk').disabled = true
    }
  }
  if (target.id === 'preview') showPair(Number(target.value))
  if (target.id === 'format') { format = target.value as Format; hint() }
  if (target.id === 'preset') { preset = target.value as Preset; hint() }
  if (target.id === 'block-size') blockSize = Number(target.value)
  if (target.id === 'filter') {
    filter = target.value
    page = 0
    showMatches()
  }
  if (target.dataset.item) {
    const path = filtered[Number(target.dataset.item)].path
    if (target.checked) chosen.add(path)
    else chosen.delete(path)
    updateCount()
  }
}

screen.onclick = e => {
  const b = (e.target as Element).closest('button')
  if (!b) return
  try {
    if (b.dataset.remove) {
      resetCopies()
      const item = files[Number(b.dataset.remove)]
      files = files.filter(f => item !== f && !(item.dir && f.path.startsWith(item.path + '/')))
      render()
    }
    switch (b.id) {
      case 'pick':
        input('#files').multiple = route === 'compress'
        input('#files').click()
        break
      case 'pick-parts': input('#parts').click(); break
      case 'directory':
        if (picker) void chooseDirectory('input')
        else input('#folder').click()
        break
      case 'sample': add(demo()); break
      case 'next': case 'prev':
        page += b.id === 'next' ? 1 : -1
        if (restored) result({ kind:'restored', files: restored })
        else render()
        break
      case 'reset': clear(); render(); break
      case 'cancel': cancel('Cancelled. Originals are unchanged.'); break
      case 'reset-local': void resetLocal(); break
      case 'pack':
        if (!preserve && !review) { void previewCopies(); break }
        checkedName()
        run({ kind:'pack', files:inputs(), preset, format, blockSize })
        break
      case 'save-disk':
        checkedName()
        if (!preserve && !review) break
        limit(sum(inputs()), true)
        void chooseDirectory('pack')
        break
      case 'toggle': case 'only':
        chosen = b.id === 'only' ? new Set(filtered.map(i => i.path)) :
          chosen.size === items.length ? new Set() : new Set(items.map(i => i.path))
        showMatches()
        break
      case 'unpack': case 'restore-disk': case 'restore-zip': case 'check': {
        const selected = items.filter(i => chosen.has(i.path))
        limit(selected.reduce((s,i) => s + i.size, 0), b.id === 'restore-disk' || b.id === 'check')
        if (b.id === 'restore-disk') void chooseDirectory('unpack')
        else run({ kind:'unpack', archive:archive!, selected, zip:b.id === 'restore-zip', checkOnly:b.id === 'check' })
      }
        break
      case 'view-versions': openBackup = true; location.hash = 'backup'; break
      case 'open': inspectPacked = true; location.hash = 'extract'; break
    }
  } catch (e) { fail(e) }
}
window.ondragover = e => { e.preventDefault(); $('.drop')?.classList.add('over') }
window.ondragleave = e => { if (!e.relatedTarget) $('.drop')?.classList.remove('over') }
window.ondrop = async e => {
  e.preventDefault()
  if (!e.dataTransfer || worker || scan || (route !== 'compress' && route !== 'extract')) return
  const controller = scan = new AbortController()
  busy()
  try {
    const sources = await drop(e.dataTransfer, controller.signal, route === 'extract' ? volumePartLimit + 2 : undefined)
    controller.signal.throwIfAborted()
    scan = undefined
    add(sources)
  } catch (error) {
    if (!controller.signal.aborted) { scan = undefined; render(); fail(error) }
  }
}
function navigate() {
  const next = location.hash.slice(1) as Route
  route = Object.hasOwn(titles,next) ? next : 'compress'
  tools.open = false
  tools.classList.toggle('current', route === 'benchmark' || route === 'backup')
  document.title = titles[route] + ' · TinyTitan'
  document.querySelectorAll('nav a').forEach(a => {
    if (a.getAttribute('href') === '#' + route) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  })
  const file = route === 'extract' && inspectPacked ? packed : undefined
  const opening = route === 'backup' && openBackup ? archive : undefined
  inspectPacked = openBackup = false
  const interrupted = clear()
  render(opening)
  if (interrupted) fail('Cancelled.' + interrupted)
  if (file) add([{path:file.name,dir:false,blob:file}])
  window.scrollTo(0,0)
}
window.addEventListener('pagehide', e => {
  // The backup screen cancels its own job and retains the last verified
  // version and selection when the browser caches this page for Back.
  if (e.persisted && route === 'backup') return
  tool.abort()
  if (worker || scan) cancel('Cancelled. Originals are unchanged.')
})
window.addEventListener('pageshow', e => {
  if (e.persisted && route === 'benchmark') navigate()
})
window.onhashchange = navigate
navigate()
