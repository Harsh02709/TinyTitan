// These random temporary names never include the user's paths. A lock survives
// worker termination because the page owns it. A crashed tab releases the lock.
const prefix = 'tinytitan-stage-'
export const canStage = () => !!navigator.storage?.getDirectory && !!navigator.locks && !!crypto.randomUUID

export async function cleanTemporary() {
  if (!canStage()) return
  const root = await navigator.storage.getDirectory()
  for await (const [name, handle] of root.entries()) {
    if (handle.kind !== 'file' || !/^tinytitan-stage-[0-9a-f-]{36}$/.test(name)) continue
    await navigator.locks.request(name, { ifAvailable: true }, async lock => {
      if (lock) await root.removeEntry(name)
    })
  }
}

export async function temporary() {
  if (!canStage()) throw Error('Temporary disk storage is unavailable. Try a smaller job.')
  const root = await navigator.storage.getDirectory()
  const name = prefix + crypto.randomUUID()
  let release!: () => void
  const done = new Promise<void>(resolve => { release = resolve })
  const file = await new Promise<FileSystemFileHandle>((resolve, reject) => {
    navigator.locks.request(name, async () => {
      resolve(await root.getFileHandle(name, { create: true }))
      await done
    }).catch(reject)
  })
  let removing: Promise<void> | undefined
  // Chromium may keep an exclusive write lock briefly after worker.terminate().
  async function discard() {
    const delays = [20, 50, 100, 250, 500, 1000]
    for (let i = 0; ; i++) {
      try { return await root.removeEntry(name) }
      catch (error) {
        if (!(error instanceof DOMException)) throw error
        if (error.name === 'NotFoundError') return
        if (error.name !== 'NoModificationAllowedError' || i >= delays.length) throw error
        await new Promise(resolve => setTimeout(resolve, delays[i]))
      }
    }
  }
  return { file, remove: () => removing ??= discard().finally(release) }
}

export async function toFile(handle: FileSystemFileHandle, produce: (write: (bytes: Uint8Array) => Promise<void>) => Promise<void>) {
  const stream = await handle.createWritable()
  try {
    await produce(bytes => stream.write(bytes.buffer instanceof ArrayBuffer ? bytes as Uint8Array<ArrayBuffer> : bytes.slice()))
    await stream.close()
  } catch (error) {
    await stream.abort().catch(() => {})
    throw error
  }
  return handle.getFile()
}

export type Destination = { parent: FileSystemDirectoryHandle; folder: string }

// The worker may have stopped before it could check for a name collision.
export function pendingWarning(folder: string) {
  return folder ? ' Check ' + folder + ' for incomplete output. Keep any pre-existing files.' : ''
}

async function absent(dir: FileSystemDirectoryHandle, name: string) {
  // A directory produces TypeMismatchError. Only a missing entry is safe.
  try { await dir.getFileHandle(name) }
  catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return
    if (!(error instanceof DOMException && error.name === 'TypeMismatchError')) throw error
  }
  throw Error('An output already exists. Choose another folder and try again.')
}

// Only descend into directories created by this job. This also rejects aliases
// introduced by a case-insensitive or normalizing destination filesystem.
export async function newTree({parent, folder}: Destination) {
  await absent(parent, folder)
  const root = await parent.getDirectoryHandle(folder, {create:true})
  const dirs = new Map([['', root]])
  async function directory(path: string): Promise<FileSystemDirectoryHandle> {
    const known = dirs.get(path)
    if (known) return known
    const split = path.lastIndexOf('/')
    const dir = await directory(path.substring(0, split))
    const leaf = path.slice(split + 1)
    await absent(dir, leaf)
    const child = await dir.getDirectoryHandle(leaf, {create:true})
    dirs.set(path, child)
    return child
  }
  async function file(path: string) {
    const split = path.lastIndexOf('/')
    const dir = await directory(path.substring(0, split))
    const leaf = path.slice(split + 1)
    await absent(dir, leaf)
    const handle = await dir.getFileHandle(leaf, {create:true})
    if ((await handle.getFile()).size) throw Error('Output changed. Choose another folder.')
    return handle
  }
  return { directory, file }
}
