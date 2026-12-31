import type { Preset } from './common'
import type { Format, Stats } from './jobs'

export const seed = '0x54495441'
export const datasets = {
  logs: 'Game event logs', text: 'Repeating text', code: 'Source code',
  records: 'Structured records', random: 'Pseudorandom bytes',
  gzip: 'Already compressed (gzip)', zeros: 'All zeros',
}
export const sizes = [10_000_000, 100_000_000, 1_000_000_000]
export const presets = {
  fast: 'Fast', balanced: 'Balanced', maximum: 'Maximum', ultra: 'Ultra', auto: 'Automatic', store: 'Store',
}
export type Dataset = keyof typeof datasets
export type Options = { dataset: Dataset | 'file'; size: number; rounds: number; preset: Preset }
export type Round = Record<Format, Stats>
export type Report = Options & {
  prepare: number
  elapsed: number
  results: Round[]
  storage: 'memory' | 'disk'
}

export function median(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b)
  return (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2
}

export const speed = (bytes: number, ms: number) => ms > 0 && bytes > 0 ? bytes / 1000 / ms : null

// Avoid reporting a non-empty archive as a 100% saving.
export function formatChange(savedPercent: number) {
  if (savedPercent > 99.99 && savedPercent < 100) return '>99.99%'
  const amount = Math.abs(savedPercent)
  return amount > 0 && amount < 0.01 ? '<0.01%' : amount.toFixed(2) + '%'
}

export function metrics(stats: Stats) {
  return {
    archiveBytes: stats.output,
    savedBytes: stats.input - stats.output,
    savedPercent: stats.input ? 100 * (stats.input - stats.output) / stats.input : null,
    compressionMs: stats.pack,
    extractionWithCrcMs: stats.unpack,
    byteComparisonMs: stats.compare,
    totalMs: stats.total,
    compressionMBps: speed(stats.input, stats.pack),
    extractionMBps: speed(stats.input, stats.unpack),
  }
}

export function summary(report: Report, format: Format) {
  const rows = report.results.map(round => metrics(round[format]))
  const result = { ...rows[0] }
  for (const key of Object.keys(result) as (keyof typeof result)[]) {
    const numbers = rows.map(r => r[key]).filter(n => n !== null)
    if (numbers.length === rows.length) result[key] = median(numbers)
  }
  return result
}

// Explicit fields only. A job can contain a private File and storage handles.
export function exportReport(r: Report) {
  return {
    version: 1, workers: 1,
    dataset: r.dataset, inputBytes: r.size, storage: r.storage,
    generator: r.dataset === 'file' ? null : { version: 1, seed },
    preset: r.preset, rounds: r.rounds, preparationMs: r.prepare, elapsedMs: r.elapsed,
    verifiedAgainstOriginal: true,
    runs: r.results.map(({ zip, harsh }, i) => ({
      first: i % 2 === 0 ? 'zip' : 'harsh',
      zip: { ...metrics(zip), methods: zip.methods },
      harsh: { ...metrics(harsh), methods: harsh.methods },
    })),
    median: { zip: summary(r, 'zip'), harsh: summary(r, 'harsh') },
  }
}
