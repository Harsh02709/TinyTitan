import { checkName, validatePaths, type Source } from './common'
import { newTree, toFile, type Destination } from './disk'
import { compareSource, meter } from './roundtrip'

export async function* slices(blob: Blob) {
  const block = 1 << 20
  for (let pos = 0; pos < blob.size; pos += block) {
    const piece = new Uint8Array(await blob.slice(pos, pos + block).arrayBuffer())
    if (piece.length !== Math.min(block, blob.size - pos)) throw Error('Could not read the entire file.')
    yield piece
  }
}

// Callers have already verified the source data. Close and compare each
// saved file before moving on, keeping just one output file open at a time.
export async function saveFiles(disk: Destination, files: Source[]) {
  checkName(disk.folder)
  validatePaths(files)
  const tree = await newTree(disk)
  const size = files.reduce((sum, file) => sum + file.blob.size, 0)
  const single = files.length === 1 && !files[0].dir
  const progress = single ? meter('Saving file', size) : meter('Writing and checking saved files', 2 * size)
  for (const { path, dir, blob } of files) {
    if (dir) {
      await tree.directory(path)
      continue
    }
    const saved = await toFile(await tree.file(path), async write => {
      for await (const bytes of slices(blob)) {
        await write(bytes)
        progress(bytes.length)
      }
    })
    if (saved.size !== blob.size) throw Error('Incomplete output.')
    await compareSource(blob, slices(saved), single ? meter('Checking saved file', size) : progress)
  }
}
