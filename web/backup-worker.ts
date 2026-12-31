// Made By Harsh Khatri (Harsh02709)
import {
  appendVersion, createBackup, inspectBackup, restoreVersion, sampleBuilds, type Backup,
} from './backup-format'
import type { Source } from './common'
import type { Destination } from './disk'
import type { Reply } from './jobs'
import { roundTrip } from './roundtrip'
import { saveFiles } from './save'

export type BackupJob = { kind: 'backup' } & (
  | { action: 'sample' }
  | { action: 'append'; archive?: Blob; files: Source[] }
  | { action: 'open'; archive: Blob }
  | { action: 'restore'; archive: Blob; version: number; paths?: string[]; disk?: Destination }
)

export type BackupReply =
  | Extract<Reply, { kind: 'progress' | 'error' }>
  | { kind: 'backup'; backup: Backup }
  | { kind: 'version'; zip: Blob }
  | { kind: 'saved'; folder: string }

async function run(job: BackupJob): Promise<BackupReply> {
  let current = '', start = 0, last = 0
  function progress(stage: string, bytes: number, total: number) {
    const now = performance.now()
    if (current !== stage) {
      start = now
      current = stage
    } else if (now - last < 80 && bytes !== total) return
    last = now
    const update: BackupReply = { kind: 'progress', stage, bytes, total, ms: now - start }
    self.postMessage(update)
  }
  switch (job.action) {
    case 'sample': return { kind: 'backup', backup: await createBackup(sampleBuilds(), progress) }
    case 'append': return { kind: 'backup', backup: await appendVersion(job.archive, job.files, progress) }
    case 'open': return { kind: 'backup', backup: await inspectBackup(job.archive, progress) }
    case 'restore': {
      const files = await restoreVersion(job.archive, job.version, progress, job.paths)
      if (job.disk) {
        await saveFiles(job.disk, files)
        return { kind: 'saved', folder: job.disk.folder }
      }
      const { archive } = await roundTrip(files, 'balanced', 'zip')
      return { kind: 'version', zip: archive }
    }
  }
}

export async function onBackup(job: BackupJob) {
  try {
    self.postMessage(await run(job))
  } catch (error) {
    const message = error instanceof DOMException ? 'Could not read or save this snapshot. Check access and free space.' :
      error instanceof Error ? error.message : 'Backup failed.'
    self.postMessage({ kind: 'error', message })
  }
}
