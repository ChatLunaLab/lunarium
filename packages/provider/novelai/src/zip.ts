import { inflateRawSync } from 'node:zlib'
import { unreadable } from './request'

const END = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const END_SIZE = 22
const MAX_ENTRY_BYTES = 64 * 1024 * 1024

/** Read every file of the small archive `/ai/generate-image` answers with; stored and deflated entries only. */
export function unzip(buffer: Buffer): { name: string; data: Buffer }[] {
  try {
    return readEntries(buffer)
  } catch (error) {
    throw unreadable('a damaged ZIP archive', error)
  }
}

function readEntries(buffer: Buffer) {
  let end = buffer.length - END_SIZE
  while (buffer.readUInt32LE(end) !== END) end--
  const entries: { name: string; data: Buffer }[] = []
  let at = buffer.readUInt32LE(end + 16)
  for (let left = buffer.readUInt16LE(end + 10); left > 0; left--) {
    if (buffer.readUInt32LE(at) !== CENTRAL) throw new Error('bad central directory')
    const nameLength = buffer.readUInt16LE(at + 28)
    const local = buffer.readUInt32LE(at + 42)
    if (buffer.readUInt32LE(local) !== LOCAL) throw new Error('bad local header')
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    // The local header may leave the size to a trailing descriptor; the central directory always has it.
    const size = buffer.readUInt32LE(at + 20)
    if (start + size > buffer.length) throw new Error('truncated entry')
    const raw = buffer.subarray(start, start + size)
    const method = buffer.readUInt16LE(at + 10)
    if (method !== 0 && method !== 8) throw new Error(`unsupported compression method ${method}`)
    entries.push({
      name: buffer.toString('utf8', at + 46, at + 46 + nameLength),
      data: method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES })
    })
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32)
  }
  return entries
}
