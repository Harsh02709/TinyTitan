import { validatePaths, type Source } from './common'

export function selected(files: FileList): Source[] {
  return Array.from(files, blob => ({ path: blob.webkitRelativePath || blob.name, dir: false, blob }))
}

function checkScan(count: number, depth: number, remaining: number) {
  if (depth > 64) throw Error('Folder nesting exceeds 64 levels.')
  if (count > remaining) throw Error('Too many items. This selection can include up to ' +
    remaining.toLocaleString('en-US') + ' files and folders.')
}

export async function drop(data: DataTransfer, token: AbortSignal, remaining = 10000) {
  token.throwIfAborted()
  checkScan(data.items.length, 1, remaining)
  const roots = Array.from(data.items, i => i.webkitGetAsEntry?.())
  // A virtual file can have a readable File but no backing filesystem path.
  // Use the drop's files directly only when we cannot lose a directory.
  const flat = roots.every(e => e?.isFile) && roots.length === data.files.length &&
    roots.every((e, i) => e!.name === data.files[i].name)
  if (flat || roots.every(e => !e)) {
    checkScan(data.files.length, 1, remaining)
    return selected(data.files)
  }
  const files: Source[] = []
  async function walk(e: FileSystemEntry, prefix: string, depth: number) {
    token.throwIfAborted()
    checkScan(files.length + 1, depth, remaining)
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

export function demo(): Source[] {
  const blob = new Blob(['TinyTitan • Sample text\nThe quick brown fox jumps over the lazy dog.\n'.repeat(1024)])
  return [{ path: 'sample.txt', dir: false, blob }]
}

export async function folderInput(root: FileSystemDirectoryHandle, token: AbortSignal, remaining = 10000) {
  const sources: Source[] = []
  async function walk(handle: FileSystemHandle, path: string, depth: number) {
    token.throwIfAborted()
    checkScan(sources.length + 1, depth, remaining)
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
