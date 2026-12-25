import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Copies the built-in database once a day, before it is opened, and keeps the last `keep` copies. */
export function backup(data: string, today = new Date().toISOString().slice(0, 10), keep = 14) {
  const from = join(data, 'db'), folder = join(data, 'backups'), to = join(folder, today)
  if (!existsSync(from) || existsSync(to)) return
  // Copied under another name first, so a copy that was interrupted is never mistaken for a good one
  rmSync(to + '.part', { recursive: true, force: true })
  cpSync(from, to + '.part', { recursive: true })
  renameSync(to + '.part', to)
  for (const old of readdirSync(folder).filter(n => /^\d{4}-\d\d-\d\d$/.test(n)).sort().slice(0, -keep)) rmSync(join(folder, old), { recursive: true })
}
