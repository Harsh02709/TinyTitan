import { validatePaths, type Source } from './common'

export function selected(files: FileList): Source[] {
  return Array.from(files, blob => ({ path: blob.webkitRelativePath || blob.name, dir: false, blob }))
}

export async function drop(data: DataTransfer, token: AbortSignal) {
  const roots = Array.from(data.items, i => i.webkitGetAsEntry?.())
  if (!roots.length || roots.every(e => !e)) return selected(data.files)
  const files: Source[] = []
  async function walk(e: FileSystemEntry, prefix: string, depth: number) {
    token.throwIfAborted()
    if (files.length >= 10000 || depth > 64) throw Error('Limit of 10,000 entries or 64 levels reached.')
    const path = prefix + e.name
    if (e.isFile) {
      const blob = await new Promise<File>((ok, fail) => (e as FileSystemFileEntry).file(ok, fail))
      files.push({ path, dir: false, blob })
    } else if (e.isDirectory) {
      files.push({ path, dir: true, blob: new Blob() })
      const reader = (e as FileSystemDirectoryEntry).createReader()
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail))
        if (!batch.length) break
        for (const child of batch) await walk(child, path + '/', depth + 1)
      }
    } else throw Error('Unsupported item.')
  }
  for (const e of roots) {
    if (!e) throw Error('Drop files or folders from your device.')
    await walk(e, '', 1)
  }
  validatePaths(files)
  return files
}

export function demo(large = false): Source[] {
  const blob = new Blob(['TinyTitan • Sample text\nThe quick brown fox jumps over the lazy dog.\n'.repeat(large ? 150000 : 1024)])
  return [{ path: 'sample.txt', dir: false, blob: large ? blob.slice(0, 10000000) : blob }]
}

export async function folderInput(root: FileSystemDirectoryHandle, token: AbortSignal) {
  const sources: Source[] = []
  async function walk(handle: FileSystemHandle, path: string, depth: number) {
    token.throwIfAborted()
    if (sources.length >= 10000 || depth > 64) throw Error('Limit of 10,000 entries or 64 levels reached.')
    const dir = handle.kind === 'directory'
    const blob = dir ? new Blob() : await (handle as FileSystemFileHandle).getFile()
    sources.push({ path, dir, blob })
    if (dir) {
      for await (const [name, child] of (handle as FileSystemDirectoryHandle).entries()) {
        await walk(child, path + '/' + name, depth + 1)
      }
    }
  }
  await walk(root, root.name, 1)
  return sources
}
