import type { Backup } from './backup-format'
import { icon } from './icons'

type Version = Backup['versions'][number]
const pageSize = 50
const bytes = (n: number) => n.toLocaleString('en-US') + ' B'
const normalize = (path: string) => path.normalize('NFC').toLowerCase()

// Keep the selection independent of the visible page and the search query.
// A failed restore can remount this view with exactly the same selection.
export class Snapshot {
  readonly paths: Set<string>
  private search = ''
  private filter = 'all'
  private page = 0

  constructor(private version: Version, private index: number) {
    this.paths = new Set(version.entries.map(e => e.path))
  }

  mount(host: HTMLElement, output: HTMLElement, changed: () => void) {
    const { entries, removed } = this.version
    const counts = { added:0, changed:0, unchanged:0 }
    for (const e of entries) counts[e.change]++
    const options = this.index === 0 ? '' : `
      <option value="added">Added (${counts.added})</option>
      <option value="changed">Changed (${counts.changed})</option>
      <option value="unchanged">Unchanged (${counts.unchanged})</option>
      <option value="removed">Removed (${removed.length})</option>`
    host.innerHTML = `
      <div class="snapshot-filters">
        <label>Find a path<input id="snapshot-search" type="search" maxlength="1024" autocomplete="off" placeholder="File or folder name"></label>
        <label ${this.index ? '' : 'hidden'}>Since version ${this.index}
          <select id="snapshot-filter"><option value="all">All current items (${entries.length})</option>${options}</select>
        </label>
      </div>
      <div class="row">
        <span id="snapshot-count" aria-live="polite"></span>
        <div class="actions"><button id="snapshot-toggle" class="link"></button>
        <button id="snapshot-only" class="link">Only matches</button></div>
      </div>
      <div id="snapshot-list"></div>
      <div id="snapshot-pager" class="actions">
        <button id="snapshot-prev">Previous</button><span id="snapshot-page"></span><button id="snapshot-next">Next</button>
      </div>`
    const get = (id: string) => host.querySelector<HTMLElement>('#snapshot-' + id)!
    const button = (id: string) => get(id) as HTMLButtonElement
    const search = get('search') as HTMLInputElement
    const filter = get('filter') as HTMLSelectElement
    const list = get('list')
    search.value = this.search
    filter.value = this.filter
    let matches: Version['entries'] = []

    const updateCount = () => {
      const chosen = entries.filter(e => this.paths.has(e.path))
      const hidden = chosen.length - matches.filter(e => this.paths.has(e.path)).length
      get('count').textContent = chosen.length + ' of ' + entries.length + ' selected · ' +
        bytes(chosen.reduce((n, e) => n + e.size, 0)) + (hidden ? ' · ' + hidden + ' hidden and selected' : '')
      for (const action of output.querySelectorAll('button')) action.disabled = !chosen.length
      button('toggle').textContent = chosen.length === entries.length ? 'Deselect all' : 'Select all'
    }

    const draw = () => {
      const needle = normalize(this.search)
      const deleted = this.filter === 'removed'
      output.hidden = deleted
      get('count').parentElement!.hidden = deleted
      matches = deleted ? [] : entries.filter(e => (this.filter === 'all' || e.change === this.filter) &&
        normalize(e.path).includes(needle))
      const missing = deleted ? removed.filter(path => normalize(path).includes(needle)) : []
      const total = deleted ? missing.length : matches.length
      const pages = Math.ceil(total / pageSize)
      this.page = Math.max(0, Math.min(pages - 1, this.page))
      const start = this.page * pageSize
      button('only').hidden = deleted || (!this.search && this.filter === 'all')
      button('only').disabled = !matches.length
      get('pager').hidden = pages < 2
      get('page').textContent = (this.page + 1) + ' / ' + pages
      button('prev').disabled = this.page === 0
      button('next').disabled = this.page + 1 >= pages
      list.innerHTML = (deleted ? `<p class="note">Removed paths are listed for reference. Choose version ${this.index} to restore them.</p>` : '') +
        (total ? '<ul></ul>' : '<p>No matching paths.</p>')
      const rows = list.querySelector('ul')
      for (let i = start; i < Math.min(total, start + pageSize); i++) {
        const row = document.createElement('li')
        if (deleted) {
          row.innerHTML = '<bdi></bdi><small>Removed</small>'
          row.querySelector('bdi')!.textContent = missing[i]
        } else {
          const item = matches[i]
          row.innerHTML = `<label><input type="checkbox">${icon(item.dir ? 'folder' : 'file')}
            <bdi></bdi><small></small></label>`
          const check = row.querySelector('input')!
          check.checked = this.paths.has(item.path)
          check.setAttribute('aria-label', 'Select ' + item.path)
          row.querySelector('bdi')!.textContent = item.path + (item.dir ? '/' : '')
          row.querySelector('small')!.textContent = [item.dir ? 'Folder' : bytes(item.size),
            this.index ? item.change : ''].filter(Boolean).join(' · ')
          check.onchange = () => {
            if (check.checked) this.paths.add(item.path)
            else this.paths.delete(item.path)
            updateCount()
            changed()
          }
        }
        rows!.append(row)
      }
      updateCount()
    }

    search.oninput = filter.onchange = () => {
      this.search = search.value
      this.filter = filter.value
      this.page = 0
      draw()
    }
    button('toggle').onclick = () => {
      const all = this.paths.size === entries.length
      this.paths.clear()
      if (!all) for (const item of entries) this.paths.add(item.path)
      draw()
      changed()
    }
    button('only').onclick = () => {
      this.paths.clear()
      for (const item of matches) this.paths.add(item.path)
      draw()
      changed()
    }
    button('prev').onclick = () => { this.page--; draw() }
    button('next').onclick = () => { this.page++; draw() }
    draw()
  }
}
