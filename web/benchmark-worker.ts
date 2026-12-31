import type { Format, Reply } from './jobs'
import { toFile } from './disk'
import { roundTrip } from './roundtrip'
import { generate } from './benchmark-data'
import { sizes, type Options, type Report, type Round } from './benchmark-model'

export type BenchmarkJob = Options & {
  kind: 'benchmark'
  file?: File
  sample?: FileSystemFileHandle
  output?: FileSystemFileHandle
}
export type BenchmarkMessage =
  | Extract<Reply, { kind: 'progress' | 'error' }>
  | { kind: 'engine'; format: Format; round: number }
  | { kind: 'report'; report: Report }

const send = (message: BenchmarkMessage) => self.postMessage(message)
const clock = () => performance.now()

async function prepare({ dataset, size, file, sample }: BenchmarkJob) {
  if (dataset === 'file') {
    if (!file || file.size !== size) throw Error('Choose your original file again.')
    return file
  }
  if (file || !sizes.includes(size)) throw Error('Choose a generated sample size.')
  const start = clock()
  let bytes = 0, last = -Infinity
  const stream = generate(dataset, size)
  async function produce(write: (bytes: Uint8Array) => Promise<void>) {
    for (const data of stream) {
      await write(data)
      bytes += data.length
      const now = clock()
      if (now - last >= 75 || bytes === size) {
        last = now
        send({ kind: 'progress', stage: 'Preparing sample', bytes, total: size, ms: now - start })
      }
    }
  }
  if (sample) return toFile(sample, produce)
  const parts: Blob[] = []
  await produce(async bytes => { parts.push(new Blob([bytes.slice()])) })
  return new Blob(parts)
}

export async function onBenchmark(job: BenchmarkJob) {
  try {
    const { dataset, size, preset, rounds, output } = job
    if (size > sizes[2] || ![1, 3, 5].includes(rounds)) throw Error('Unsupported benchmark size or round count.')
    if (size > sizes[1] && (!output || (dataset !== 'file' && !job.sample))) {
      throw Error('This benchmark needs temporary storage. Choose a smaller input.')
    }
    const start = clock()
    const blob = await prepare(job)
    if (blob.size !== size) throw Error('Input preparation failed.')
    const prepareMs = clock() - start
    const files = [{ path: 'input.bin', dir: false, blob }]
    const results: Round[] = []
    async function measure(format: Format, round: number) {
      send({ kind: 'engine', format, round })
      // roundTrip reopens the actual archive, checks CRCs and compares all
      // decoded bytes to the same immutable input before returning statistics.
      return (await roundTrip(files, preset, format, output)).stats
    }
    for (let i = 1; i <= rounds; i++) {
      // Alternate the order to reduce warm-up bias in repeated trials.
      results.push(i % 2
        ? { zip: await measure('zip', i), harsh: await measure('harsh', i) }
        : { harsh: await measure('harsh', i), zip: await measure('zip', i) })
    }
    send({ kind: 'report', report: {
      dataset, size, preset, rounds, storage: output ? 'disk' : 'memory',
      results, prepare: prepareMs, elapsed: clock() - start,
    } })
  } catch (error) {
    const message = error instanceof Error && !(error instanceof DOMException)
      ? error.message : 'Could not read the file or write temporary data. Check available space or try a smaller input.'
    send({ kind: 'error', message })
  }
}
