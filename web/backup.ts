// Made By Harsh Khatri (Harsh02709)
import type { Backup } from './backup-format'
import type { BackupJob, BackupReply } from './backup-worker'
import { drop, selected } from './files'
import { icon } from './icons'

const bytes = (n: number) => n.toLocaleString('en-US') + ' B'
const difference = (raw: number, result: number) =>
  bytes(Math.abs(raw - result)) + (result > raw ? ' added' : ' saved')

export function mountBackup(screen: HTMLElement, signal: AbortSignal) {
  let backup: Backup | undefined, zip: Blob | undefined
  let index = 0, worker: Worker | undefined, scan: AbortController | undefined
  let note = '', filename = ''
  const urls: string[] = []
  const error = document.querySelector<HTMLElement>('#error')!
  const find = (id: string) => screen.querySelector<HTMLElement>('#backup-' + id)!
  const picker = (id: string) => find(id) as HTMLInputElement

  function download(blob: Blob, name: string, label: string) {
    const url = URL.createObjectURL(blob)
    urls.push(url)
    return `<a class="button primary" href="${url}" download="${name}">${icon('down')}${label}</a>`
  }

  function clear() {
    worker?.terminate()
    worker = undefined
    scan?.abort()
    scan = undefined
    for (const url of urls) URL.revokeObjectURL(url)
    urls.length = 0
    error.textContent = ''
  }
  signal.addEventListener('abort', clear, { once: true })
  window.addEventListener('pagehide', () => {
    if (worker || scan) fail('Cancelled. Previous copies are unchanged.')
  }, { signal })

  function render() {
    clear()
    const add = `<div class="actions">
      <button id="backup-folder" ${backup ? '' : 'class="primary"'}>${icon('folder')}Add folder</button>
      <button id="backup-files">${icon('plus')}Add files</button>
    </div>
    <input type="file" id="backup-tree" webkitdirectory multiple hidden>
    <input type="file" id="backup-group" multiple hidden>`
    const limits = '<p>Each selection or drop adds one complete snapshot. Drop folders to include empty directories. Up to 32 versions, 4,096 items and 64 MiB combined.</p>'
    let body: string
    if (!backup) {
      body = `<h2>Keep several versions together</h2>
        <p>Add a project folder each time it changes. Identical chunks across versions share space. Restore any version as a ZIP.</p>
        ${add}${limits}
        <div class="actions"><button id="backup-open">Open backup</button>
          <button id="backup-sample" class="link">${icon('sample')}Try three game builds</button></div>
        <input type="file" id="backup-source" hidden>
        <p>Open a .ttbackup file here to restore or extend it. Keep the previous copy until you check the new download.</p>`
    } else {
      const { archive, versions, logical, payload, manifest, baseline } = backup
      const chosen = versions[index]
      body = `<div class="row"><h2>${versions.length} version${versions.length === 1 ? '' : 's'} · ${bytes(archive.size)}</h2>
        <button class="link" id="backup-reset">Start over</button></div>
        <p role="status" class="verified">${icon('check')}${note}</p>
        ${filename ? download(archive, filename, 'Download backup') : ''}
        <div class="fields"><label>Version to restore<select id="backup-select">
        ${versions.map((v, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>Version ${i+1} · ${v.count} item${v.count === 1 ? '' : 's'}</option>`).join('')}
        </select></label></div>
        <p>${bytes(chosen.size)} · First item <bdi id="backup-first"></bdi></p>
        ${zip ? `<p class="verified" role="status">${icon('check')}CRC-32 passed. ZIP bytes match this version.</p>
          ${download(zip, 'version-' + (index + 1) + '.zip', 'Download ZIP')}` :
          '<button id="backup-restore">Restore as ZIP</button>'}
        <dl>
          <div><dt>All versions</dt><dd>${bytes(logical)}</dd></div>
          <div><dt>Stored chunk data</dt><dd>${bytes(payload)}</dd></div>
          <div><dt>Reused through sharing</dt><dd>${bytes(logical - payload)}</dd></div>
          <div><dt>Version index</dt><dd>${bytes(manifest)}</dd></div>
          <div><dt>Compression including headers</dt><dd>${difference(payload + manifest, archive.size)}</dd></div>
          <div><dt>Separate .harsh archives</dt><dd>${bytes(baseline)}</dd></div>
          <div><dt>Backup vs. separate archives</dt><dd>${difference(baseline, archive.size)}</dd></div>
        </dl>
        <p>The comparison uses Balanced compression for each full version. Sharing counts repeated bytes before compression.</p>
        <h2>Add another version</h2>${limits}${add}
        <p>Download each new backup before leaving. Your previous file stays unchanged.</p>`
    }
    screen.innerHTML = `<h1>Versioned Backup</h1><section>${body}</section>
      <aside>${icon('shield')}<span>Processed locally. No files are uploaded.</span></aside>`
    if (!('webkitdirectory' in picker('tree'))) find('folder').remove()
    if (backup) find('first').textContent = backup.versions[index].firstPath
  }

  function fail(message: string) {
    render()
    error.textContent = message
    error.scrollIntoView({ block:'nearest' })
  }

  function busy() {
    clear()
    screen.innerHTML = `<h1>Versioned Backup</h1><section aria-live="polite">
      <h2 id="backup-stage">Reading snapshot</h2><progress></progress>
      <p id="backup-progress"></p><button id="backup-cancel">Cancel</button>
    </section>`
    find('cancel').focus()
  }

  function run(job: BackupJob) {
    busy()
    try {
      const w = worker = new Worker('./worker.js', { type: 'module' })
      w.onerror = e => {
        e.preventDefault()
        if (w === worker) fail('Backup stopped. Try a smaller project or reload.')
      }
      w.onmessage = ({ data }: MessageEvent<BackupReply>) => {
        if (worker !== w) return
        switch (data.kind) {
          case 'error': return fail(data.message)
          case 'progress': {
            find('stage').textContent = data.stage
            const bar = screen.querySelector('progress')!
            if (data.total) bar.value = data.bytes / data.total
            else bar.removeAttribute('value')
            find('progress').textContent = data.total ? bytes(data.bytes) + ' of ' + bytes(data.total) +
              (data.ms > 0 ? ' · ' + bytes(Math.round(data.bytes * 1000 / data.ms)) + '/s' : '') : ''
            return
          }
          case 'version': zip = data.zip; break
          case 'backup':
            backup = data.backup
            zip = undefined
            index = backup.versions.length - 1
            note = job.action === 'open' ? 'All file checksums passed.' : 'Every restored version matches its input.'
            filename = job.action === 'open' ? '' : 'backup-' + backup.versions.length + '-' + Date.now() + '.ttbackup'
            break
        }
        render()
        const target = screen.querySelector<HTMLElement>(zip ? 'a[download$=".zip"]' : 'h2')!
        if (!zip) target.tabIndex = -1
        target.focus()
      }
      w.postMessage(job)
    } catch { fail('Could not start the backup. Try a smaller project or reload.') }
  }

  screen.addEventListener('click', e => {
    const button = (e.target as Element).closest('button')
    switch (button?.id) {
      case 'backup-folder': picker('tree').click(); break
      case 'backup-files': picker('group').click(); break
      case 'backup-open': picker('source').click(); break
      case 'backup-sample': run({ kind:'backup', action:'sample' }); break
      case 'backup-restore': run({ kind:'backup', action:'restore', archive:backup!.archive, version:index }); break
      case 'backup-reset': backup = zip = undefined; render(); break
      case 'backup-cancel': fail('Cancelled. Previous copies are unchanged.'); break
    }
  }, { signal })

  screen.addEventListener('change', e => {
    const target = e.target as HTMLInputElement
    if (target.id === 'backup-select') {
      index = Number(target.value)
      zip = undefined
      render()
      find('select').focus()
    } else if (target.files?.length) {
      if (target.id === 'backup-source') run({ kind:'backup', action:'open', archive:target.files[0] })
      else if (target.files.length > 4096) fail('Choose at most 4,096 items.')
      else run({ kind:'backup', action:'append', archive:backup?.archive, files:selected(target.files) })
    }
  }, { signal })

  screen.addEventListener('drop', async e => {
    e.preventDefault()
    e.stopPropagation()
    if (!e.dataTransfer || worker || scan) return
    busy()
    const controller = scan = new AbortController()
    try {
      const files = await drop(e.dataTransfer, controller.signal)
      if (!controller.signal.aborted) run({ kind:'backup', action:'append', archive:backup?.archive, files })
    } catch {
      if (!controller.signal.aborted) fail('Could not read this drop. Try choosing the folder or files.')
    }
  }, { signal })

  render()
}
