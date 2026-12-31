import { cleanTemporary } from './disk'

const scope = new URL('./', location.href).href
const prefix = 'tinytitan:' + scope + ':'
const ready = 'Ready offline. Reopen this page to use it without a connection.'
const unavailable = 'Offline copy unavailable. Reopen online. If this persists, reset local app data and reload.'
let resetting = false

// The Help screen can open before or after the service worker is installed.
export let offlineHelp = ''
function status(text: string) {
  offlineHelp = `<h2>Can I work offline?</h2>
    <p>On the first visit your browser downloads the app, including the codec. Only the app is cached. Processing your files needs no connection.</p>
    <p id="offline-status" role="status">${text}</p>
    <button id="reset-local">Reset local app data</button>`
  const target = document.getElementById('offline-status')
  if (target) target.textContent = text
}

// Check the active version, even on a later visit after storage eviction.
// A delayed reply must not replace a newer update or reset notification.
let revision = 0
function checkCopy(worker: ServiceWorker | null) {
  const current = revision
  if (!worker || worker.scriptURL !== scope + 'sw.js') return status(unavailable)
  status('Checking offline copy…')
  const channel = new MessageChannel()
  function finish(ok: boolean) {
    clearTimeout(timer)
    channel.port1.close()
    if (!resetting && current === revision) status(ok ? ready : unavailable)
  }
  const timer = setTimeout(() => finish(false), 5000)
  channel.port1.onmessage = event => finish(event.data === true)
  try { worker.postMessage('check-offline', [channel.port2]) }
  catch { finish(false) }
}

let registration: Promise<ServiceWorkerRegistration> | undefined
export async function startOffline() {
  status('Preparing offline copy…')
  try {
    registration = navigator.serviceWorker.register('./sw.js', { scope, updateViaCache: 'none' })
    const reg = await registration
    function update() {
      if (resetting) return
      ++revision
      if (reg.waiting && reg.active) {
        status('Update ready. Finish your work, then close all TinyTitan tabs and reopen the site.')
      } else if (reg.active?.state === 'activated') {
        checkCopy(reg.active)
      } else if (!reg.active && !reg.installing && !reg.waiting) {
        status(unavailable)
      }
    }
    const watch = (worker: ServiceWorker | null) => worker?.addEventListener('statechange', update)
    watch(reg.installing)
    watch(reg.waiting)
    watch(reg.active)
    reg.addEventListener('updatefound', () => watch(reg.installing))
    window.addEventListener('hashchange', () => { if (location.hash === '#help') update() })
    update()
  } catch {
    if (!resetting) checkCopy(navigator.serviceWorker?.controller ?? null)
  }
}

async function removeOfflineCopy() {
  const reg = await registration?.catch(() => undefined) ?? await navigator.serviceWorker?.getRegistration(scope)
  if (reg?.scope === scope) {
    const installing = reg.installing
    if (installing) {
      await new Promise<void>(resolve => {
        installing.addEventListener('statechange', () => resolve(), { once: true })
      })
    }
    await reg.unregister()
  }
  if ('caches' in window) {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix)) await caches.delete(key)
    }
  }
}

export async function resetLocal() {
  if (!confirm('Close other TinyTitan tabs first. Remove the offline copy, theme preference and unused temporary files? Your originals and downloads will stay on your device.')) return
  resetting = true
  status('Clearing app data…')
  const button = document.querySelector<HTMLButtonElement>('#reset-local')
  if (button) button.disabled = true
  const tasks = await Promise.allSettled([
    removeOfflineCopy(), cleanTemporary(), Promise.resolve().then(() => localStorage.removeItem('tinytitan-dark'))
  ])
  if (button) button.disabled = false
  status(tasks.some(t => t.status === 'rejected')
    ? 'Some app data could not be cleared. Check site storage permissions and try again.'
    : 'Local app data cleared. Reopen online to download a fresh copy and use the default theme.')
}
