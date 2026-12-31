import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { dataDirOf, errorMessage, loggerOf } from '@chatluna/utils'
import type { NovelAIClient } from './client'
import { unreadable, upstreamMessage } from './request'

const MAX_FILES = 500
const INFORMATION_EXTRACTED = 1

/** Encodings under way by cache file, so concurrent calls with the same image pay once. */
const pending = new Map<string, Promise<Buffer>>()

/** Encode a base64 PNG for vibe transfer. Encoding costs Anlas and only depends on its input, so results stay on disk. */
export async function encodeVibe(
  client: NovelAIClient,
  model: string,
  image: string,
  signal: AbortSignal | undefined
): Promise<string> {
  const input = JSON.stringify([client.baseURL, model, INFORMATION_EXTRACTED, image])
  const name = `${createHash('sha256').update(input).digest('hex')}.vibe`
  const file = join(dataDirOf(client.ctx), 'provider-novelai', 'vibes', name)
  for (;;) {
    const running = pending.get(file)
    if (!running) break
    try {
      return (await running).toString('base64')
    } catch {
      // The other call failed or was cancelled; that says nothing about this one.
      signal?.throwIfAborted()
    }
  }
  const task = load(client, file, model, image, signal)
  pending.set(file, task)
  try {
    return (await task).toString('base64')
  } finally {
    pending.delete(file)
  }
}

async function load(client: NovelAIClient, file: string, model: string, image: string, signal?: AbortSignal) {
  const cached = await read(file)
  if (cached) return cached
  const body = { image, model, information_extracted: INFORMATION_EXTRACTED }
  const vibe = await client.post('/ai/encode-vibe', body, signal)
  // A relay may report an error with status 200; storing that would break the image for good.
  if (isText(vibe)) throw unreadable(`no vibe encoding: ${upstreamMessage(vibe.toString('utf8'))}`)
  try {
    await store(file, vibe)
  } catch (error) {
    // The encoding is paid for and usable even when it cannot be kept.
    loggerOf(client.ctx).warn('failed to cache a NovelAI vibe encoding: %s', errorMessage(error))
  }
  return vibe
}

async function read(file: string): Promise<Buffer | undefined> {
  try {
    const data = await readFile(file)
    if (!data.length) return undefined
    // The modification time records the last use, which decides what is evicted.
    const now = new Date()
    await utimes(file, now, now).catch(() => {})
    return data
  } catch {
    return undefined
  }
}

async function store(file: string, data: Buffer): Promise<void> {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, data)
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  const names = (await readdir(dir)).filter((name) => name.endsWith('.vibe'))
  if (names.length <= MAX_FILES) return
  const files = await Promise.all(
    names.map(async (name) => {
      const path = join(dir, name)
      return { path, used: (await stat(path).catch(() => undefined))?.mtimeMs ?? 0 }
    })
  )
  files.sort((a, b) => a.used - b.used)
  await Promise.all(files.slice(0, files.length - MAX_FILES).map(({ path }) => rm(path, { force: true })))
}

function isText(data: Buffer): boolean {
  const text = data.toString('utf8').trim()
  if (/^<(?:!doctype|html)/i.test(text)) return true
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
