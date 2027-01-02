import { fold, validatePaths, type Source } from './common'
import type { Kind, Request, Response } from './optimize'

export function fileKind(path: string): Kind | undefined {
  const ext = path.match(/\.([^.\/]+)$/)?.[1].toLowerCase()
  switch (ext) {
    case 'jpg': case 'jpeg': return 'jpeg'
    case 'png': case 'webp': case 'pdf': case 'pptx': case 'docx': case 'xlsx': return ext
    case 'mp4': case 'mov': case 'mkv': case 'webm': return 'video'
  }
}

function limitMiB(kind: Kind) {
  if (kind === 'video') return 64
  return kind === 'jpeg' || kind === 'png' || kind === 'webp' ? 24 : 16
}

export function typeSummary(files: Source[]) {
  const counts = new Map<string, number>()
  const limits = new Set<string>()
  let candidates = 0
  for (const item of files) {
    if (item.dir) continue
    const kind = fileKind(item.path)
    if (kind) {
      const cap = limitMiB(kind)
      if (item.blob.size <= cap * 1024 * 1024) candidates++
      else limits.add((cap === 64 ? 'Videos' : cap === 24 ? 'Images' : 'Documents') + ' over ' + cap + ' MiB stay unchanged.')
    }
    const label = !kind ? (/\.(ppt|doc|xls)$/i.test(item.path) ? 'legacy Office' : 'other') :
      kind === 'video' ? 'video' : ['jpeg','png','webp'].includes(kind) ? 'image' : kind.toUpperCase()
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return { candidates, warning:[...limits].join(' '), labels: [...counts].map(([label,n]) =>
    n + ' ' + label + (n === 1 || label === 'other' || label === 'legacy Office' ? '' : 's')).join(' · ') }
}

export type Review = { files:Source[]; changes:number[]; skipped:number; ms:number }

type Update = (done:number, total:number, fraction?:number) => void

// Conversion is intentionally separate from archive compression. Never propose
// a new extension that would shadow a file, a directory, or an implied parent.
export async function prepareCopies(originals: Source[], quality:number, signal:AbortSignal, update:Update):Promise<Review> {
  const start = performance.now()
  const files = originals.slice()
  const changes:number[] = []
  const taken = new Set<string>()
  const candidates:number[] = []
  for (const [i, {dir,path}] of files.entries()) {
    taken.add(fold(path))
    for (let pos = path.indexOf('/'); pos >= 0; pos = path.indexOf('/',pos+1)) taken.add(fold(path.slice(0,pos)))
    const kind = !dir && fileKind(path)
    if (kind && files[i].blob.size <= limitMiB(kind) * 1024 * 1024) candidates.push(i)
  }
  let worker: Worker | undefined
  let budget = 256 << 20
  const stop = () => { worker?.terminate(); worker = undefined }
  function one(request:Request, done:number) {
    return new Promise<Extract<Response,{kind:'candidate'}>>((resolve, reject) => {
      const w = worker ??= new Worker('./optimize.js',{type:'module'})
      function clear() {
        signal.removeEventListener('abort', abort)
        clearTimeout(timer)
        w.onmessage = w.onerror = null
      }
      function abort() { clear(); reject(signal.reason) }
      function skip() { clear(); stop(); resolve({kind:'candidate'}) }
      const timer = setTimeout(skip, request.kind === 'video' ? 600000 : 45000)
      signal.addEventListener('abort', abort, {once:true})
      w.onerror = e => { e.preventDefault(); skip() }
      w.onmessage = ({data}:MessageEvent<Response>) => {
        if (data.kind === 'encoding') update(done,Math.min(candidates.length,128),data.fraction)
        else if (data.kind === 'candidate') { clear(); resolve(data) }
      }
      w.postMessage(request)
    })
  }
  try {
    for (const [done,i] of candidates.slice(0,128).entries()) {
      signal.throwIfAborted()
      const {blob:file,path} = originals[i]
      if (file.size > budget || !file.size) continue
      budget -= file.size
      update(done, Math.min(candidates.length,128))
      const {blob, extension} = await one({file,kind:fileKind(path)!, quality},done)
      signal.throwIfAborted()
      if (!blob?.size || blob.size >= file.size) continue
      const next = extension && !path.toLowerCase().endsWith('.' + extension) ?
        path.slice(0,path.lastIndexOf('.')+1) + extension : path
      if (next !== path && taken.has(fold(next))) continue
      try { validatePaths([{path:next,dir:false}]) } catch { continue }
      taken.add(fold(next))
      files[i] = {blob,dir:false,path:next}
      changes.push(i)
    }
  } finally { stop() }
  validatePaths(files)
  return {files,changes,skipped:candidates.length-changes.length,ms:performance.now()-start}
}
