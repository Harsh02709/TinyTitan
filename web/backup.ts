// Made By Harsh Khatri (Harsh02709)
import type { Backup } from './backup-format'
import type { BackupJob, BackupReply } from './backup-worker'
import { pendingWarning } from './disk'
import { drop, folderInput, selected } from './files'
import { backupEntryLimit } from './jobs'
import { Snapshot } from './snapshot'
import { icon } from './icons'

const bytes = (n: number) => n.toLocaleString('en-US') + ' B'
const difference = (raw: number, result: number) =>
  bytes(Math.abs(raw - result)) + (result > raw ? ' added' : ' saved')

type PickFolder = (options: {mode: 'read' | 'readwrite'}) => Promise<FileSystemDirectoryHandle>

export function mountBackup(screen: HTMLElement, signal: AbortSignal, pickFolder?: PickFolder, opened?: Blob) {
  let snapshot: Snapshot | undefined
  let pending = '', saved = ''
  let backup: Backup | undefined, zip: Blob | undefined
  let index = 0, worker: Worker | undefined, scan: AbortController | undefined
  let note = '', filename = ''
  const urls = new Set<string>()
  const error = document.querySelector<HTMLElement>('#error')!
  const find = (id: string) => screen.querySelector<HTMLElement>('#backup-' + id)!
  const picker = (id: string) => find(id) as HTMLInputElement
  const remaining = () => backupEntryLimit - (backup?.versions.reduce((n, v) => n + v.count, 0) ?? 0)

  function download(blob: Blob, name: string, label: string) {
    const url = URL.createObjectURL(blob)
    urls.add(url)
    return `<a class="button primary" href="${url}" download="${name}">${icon('down')}${label}</a>`
  }

  function clear() {
    worker?.terminate()
    worker = undefined
    scan?.abort()
    scan = undefined
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
    error.textContent = ''
  }
  signal.addEventListener('abort', () => {
    clear()
    if (pending) {
      const folder = pending
      queueMicrotask(() => { error.textContent = 'Cancelled.' + pendingWarning(folder) })
    }
  }, { once:true })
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
    const folders = pickFolder ? 'Add folder keeps empty directories.' : 'Drop folders to include empty directories.'
    const limits = `<p>Each selection or drop adds one complete snapshot. ${folders} Up to 32 versions, 4,096 items and 64 MiB combined.</p>`
    let body: string
    if (!backup) {
      body = `<h2>Keep several versions together</h2>
        <p>Add a project folder each time it changes. Identical chunks across versions share space. Inspect changes and restore the files you need.</p>
        ${add}${limits}
        <div class="actions"><button id="backup-open">Open backup</button>
          <button id="backup-sample" class="link">${icon('sample')}Try three game builds</button></div>
        <input type="file" id="backup-source" hidden>
        <p>Open a .ttbackup file here to restore or extend it. Keep the previous copy until you check the new download.</p>`
    } else {
      const { archive, versions, logical, payload, manifest, baseline } = backup
      const chosen = versions[index]
      snapshot ??= new Snapshot(chosen, index)
      body = `<div class="row"><h2>${versions.length} version${versions.length === 1 ? '' : 's'} · ${bytes(archive.size)}</h2>
        <button class="link" id="backup-reset">Start over</button></div>
        <p role="status" class="verified">${icon('check')}${note}</p>
        ${filename ? download(archive, filename, 'Download backup') : ''}
        <div class="fields"><label>Version to restore<select id="backup-select">
        ${versions.map((v, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>Version ${i+1} · ${v.count} item${v.count === 1 ? '' : 's'}</option>`).join('')}
        </select></label></div>
        <div id="backup-contents"></div>
        <div id="backup-output">
          <div class="actions">
            <button id="backup-restore" class="primary" ${zip ? 'hidden' : ''}>Restore as ZIP</button>
            ${pickFolder ? `<button id="backup-disk">${icon('folder')}Restore to folder</button>` : ''}
          </div>
          <div id="backup-result">
            ${zip ? `<p class="verified" role="status">${icon('check')}ZIP verified against the selected items.</p>
              ${download(zip, 'version-' + (index + 1) + (snapshot.paths.size < chosen.count ? '-selection' : '') + '.zip', 'Download ZIP')}` : ''}
            ${saved ? '<p id="backup-saved" class="verified" role="status" tabindex="-1"></p>' : ''}
          </div>
          <p class="note">${chosen.entries.some(e => e.dir) ? 'Select each file you want. A folder entry preserves the folder itself. ' : ''}${pickFolder ? 'Folder restores use a new subfolder. Check for incomplete output after an interruption.' : 'The ZIP keeps the selected paths.'}</p>
        </div>
        <details class="backup-stats"><summary>Storage · ${bytes(logical - payload)} reused</summary>
        <dl>
          <div><dt>All versions</dt><dd>${bytes(logical)}</dd></div>
          <div><dt>Stored chunk data</dt><dd>${bytes(payload)}</dd></div>
          <div><dt>Reused through sharing</dt><dd>${bytes(logical - payload)}</dd></div>
          <div><dt>Version index</dt><dd>${bytes(manifest)}</dd></div>
          <div><dt>Compression including headers</dt><dd>${difference(payload + manifest, archive.size)}</dd></div>
          <div><dt>Separate .harsh archives</dt><dd>${bytes(baseline)}</dd></div>
          <div><dt>Backup vs. separate archives</dt><dd>${difference(baseline, archive.size)}</dd></div>
        </dl>
        <p>The comparison uses Balanced compression for each full version. Sharing counts repeated bytes before compression.</p></details>
        <h2>Add another version</h2>${limits}${add}
        <p>Download each new backup before leaving. Your previous file stays unchanged.</p>`
    }
    screen.innerHTML = `<h1>Versioned Backup</h1><section>${body}</section>
      <aside>${icon('shield')}<span>Processed locally. No files are uploaded.</span></aside>`
    if (!pickFolder && !('webkitdirectory' in picker('tree'))) find('folder').remove()
    if (backup && snapshot) {
      if (saved) find('saved').textContent = 'Saved and verified in ' + saved + ' in the chosen folder.'
      snapshot.mount(find('contents'), find('output'), () => {
        const link = find('result').querySelector('a')
        if (link) {
          URL.revokeObjectURL(link.href)
          urls.delete(link.href)
        }
        zip = undefined
        saved = ''
        find('result').replaceChildren()
        find('restore').hidden = false
      })
    }
  }

  function fail(message: string) {
    message += pendingWarning(pending)
    pending = ''
    render()
    error.textContent = message
    error.scrollIntoView({ block:'nearest' })
  }

  function busy() {
    clear()
    screen.innerHTML = `<h1>Versioned Backup</h1><section aria-live="polite">
      <h2 id="backup-stage">Reading snapshot</h2><progress aria-labelledby="backup-stage"></progress>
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
          case 'version': zip = data.zip; saved = ''; break
          case 'saved': saved = data.folder; pending = ''; zip = undefined; break
          case 'backup':
            saved = ''
            snapshot = undefined
            backup = data.backup
            zip = undefined
            index = backup.versions.length - 1
            note = job.action === 'open' ? 'All file checksums passed.' : 'Every restored version matches its input.'
            filename = job.action === 'open' ? '' : 'backup-' + backup.versions.length + '-' + Date.now() + '.ttbackup'
            break
        }
        render()
        const target = screen.querySelector<HTMLElement>(zip ? 'a[download$=".zip"]' : saved ? '#backup-saved' : 'h2')!
        if (!zip) target.tabIndex = -1
        target.focus()
      }
      w.postMessage(job)
    } catch { fail('Could not start the backup. Try a smaller project or reload.') }
  }

  function restore(disk: boolean) {
    if (!backup || !snapshot?.paths.size) return
    saved = ''
    zip = undefined
    const job: BackupJob = { kind:'backup', action:'restore', archive:backup.archive, version:index, paths:[...snapshot.paths] }
    if (!disk || !pickFolder) return run(job)
    void chooseFolder(job)
  }

  async function chooseFolder(job?: Extract<BackupJob, {action:'restore'}>) {
    if (!pickFolder) return picker('tree').click()
    busy()
    find('stage').textContent = 'Choose a folder'
    const controller = scan = new AbortController()
    const token = controller.signal
    try {
      const parent = await pickFolder({mode:job ? 'readwrite' : 'read'})
      if (token.aborted) return
      if (job) {
        pending = 'TinyTitan-' + crypto.randomUUID().slice(0, 12)
        run({ ...job, disk:{parent, folder:pending} })
      } else {
        find('stage').textContent = 'Reading folder'
        const files = await folderInput(parent, token, remaining())
        if (!token.aborted) run({ kind:'backup', action:'append', archive:backup?.archive, files })
      }
    } catch (error) {
      if (token.aborted) return
      if (error instanceof DOMException && error.name === 'AbortError') return fail('Folder selection cancelled.')
      if (error instanceof Error && !(error instanceof DOMException)) return fail(error.message)
      fail('Cannot access this folder. Check permissions or ' + (job ? 'restore as ZIP.' : 'choose files.'))
    }
  }

  screen.addEventListener('click', e => {
    const button = (e.target as Element).closest('button')
    switch (button?.id) {
      case 'backup-folder': void chooseFolder(); break
      case 'backup-files': picker('group').click(); break
      case 'backup-open': picker('source').click(); break
      case 'backup-sample': run({ kind:'backup', action:'sample' }); break
      case 'backup-restore': restore(false); break
      case 'backup-disk': restore(true); break
      case 'backup-reset': backup = zip = snapshot = undefined; saved = ''; render(); break
      case 'backup-cancel': fail('Cancelled. Previous copies are unchanged.'); break
    }
  }, { signal })

  screen.addEventListener('change', e => {
    const target = e.target as HTMLInputElement
    if (target.id === 'backup-select') {
      index = Number(target.value)
      snapshot = undefined
      saved = ''
      zip = undefined
      render()
      find('select').focus()
    } else if (target.files?.length) {
      if (target.id === 'backup-source') run({ kind:'backup', action:'open', archive:target.files[0] })
      else if (target.files.length > remaining()) fail('Backups support up to 4,096 items across all versions.')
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
      const files = await drop(e.dataTransfer, controller.signal, remaining())
      if (!controller.signal.aborted) run({ kind:'backup', action:'append', archive:backup?.archive, files })
    } catch (error) {
      if (!controller.signal.aborted) fail(error instanceof Error && !(error instanceof DOMException)
        ? error.message : 'Could not read this drop. Try choosing the folder or files.')
    }
  }, { signal })

  if (opened) run({ kind:'backup', action:'open', archive:opened })
  else render()
}
