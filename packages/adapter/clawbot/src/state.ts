import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from 'cordis'
import { dataDirOf } from '@chatluna/utils'
import { isRecord } from './read'

/** What a restart must remember: the long-poll cursor and the newest `context_token` per user. */
export interface ClawBotRuntimeState {
  cursor: string
  /** Sending needs the token the channel issued with that user's latest message. */
  contexts: Record<string, string>
}

export function emptyState(): ClawBotRuntimeState {
  return { cursor: '', contexts: {} }
}

export function stateFile(ctx: Context, selfId: string): string {
  return join(dataDirOf(ctx), 'adapter-clawbot', encodeURIComponent(selfId), 'state.json')
}

/** A truncated or foreign file must not stop the bot: it resumes from the beginning and learns tokens again. */
export function readState(file: string): ClawBotRuntimeState {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return emptyState()
  }
  if (!isRecord(parsed)) return emptyState()
  const cursor = typeof parsed['cursor'] === 'string' ? parsed['cursor'] : ''
  const contexts: Record<string, string> = {}
  const saved = parsed['contexts']
  if (isRecord(saved)) {
    for (const [user, token] of Object.entries(saved)) if (typeof token === 'string') contexts[user] = token
  }
  return { cursor, contexts }
}

export function writeState(file: string, state: ClawBotRuntimeState): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 })
  renameSync(temporary, file)
}
