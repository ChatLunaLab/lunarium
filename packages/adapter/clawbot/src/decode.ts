import { createDecipheriv, createHash } from 'node:crypto'
import { h, type Universal } from '@satorijs/core'
import type { ClawBot } from './bot'
import { CDN } from './internal'
import { objectAt, readNumber, readString } from './read'
import { ItemType, type MessageItem, type ClawBotMessage } from './types'

/**
 * `message_id` is a uint64 sent as a JSON number, which `JSON.parse` rounds, so ids come from
 * the fields that survive: the client id, the sequence, or a hash of the message itself.
 */
export function idOf(raw: ClawBotMessage): string {
  if (raw.client_id !== undefined && raw.client_id !== '') return raw.client_id
  if (raw.seq !== undefined) return `clawbot-${raw.seq}`
  return `clawbot-${createHash('sha256').update(JSON.stringify(raw)).digest('hex').slice(0, 16)}`
}

/** Turn one channel message into the session event a Satori host understands. */
export async function decodeMessage(bot: ClawBot, data: ClawBotMessage, message: Universal.Message): Promise<void> {
  message.id = idOf(data)
  message.elements = await decodeItems(bot, data.item_list ?? [])
  message.content = message.elements.join('')
}

async function decodeItems(bot: ClawBot, items: readonly MessageItem[]): Promise<h[]> {
  const elements: h[] = []
  for (const item of items) {
    // A reply carries the quoted message's server id and its summary, which is all a quote needs.
    const reference = objectAt(item, 'ref_msg')
    const quoted = readString(reference, 'svr_id')
    if (quoted !== undefined) {
      const title = readString(reference, 'title')
      elements.push(h('quote', { id: quoted, ...(title === undefined ? {} : { name: title }) }))
    }
    elements.push(...(await decodeItem(bot, item)))
  }
  return elements
}

async function decodeItem(bot: ClawBot, item: MessageItem): Promise<h[]> {
  switch (readNumber(item, 'type')) {
    case ItemType.Text: {
      const text = readString(objectAt(item, 'text_item'), 'text')
      return text === undefined ? [] : [h.text(text)]
    }
    case ItemType.Image: {
      const data = await download(bot, item, 'image_item')
      if (data === undefined) return []
      return [h('img', { src: dataUri(imageType(data), data) })]
    }
    case ItemType.Voice: {
      // ClawBot transcribes voice itself; the transcript is what a text model can use.
      const transcript = readString(objectAt(item, 'voice_item'), 'text')
      if (transcript !== undefined) return [h.text(transcript)]
      const data = await download(bot, item, 'voice_item')
      if (data === undefined) return []
      return [h('audio', { src: dataUri('audio/silk', data) })]
    }
    case ItemType.File: {
      const file = objectAt(item, 'file_item')
      const data = await download(bot, item, 'file_item')
      if (data === undefined) return []
      const filename = readString(file, 'file_name')
      return [
        h('file', { src: dataUri('application/octet-stream', data), ...(filename === undefined ? {} : { filename }) })
      ]
    }
    case ItemType.Video: {
      const data = await download(bot, item, 'video_item')
      if (data === undefined) return []
      return [h('video', { src: dataUri('video/mp4', data) })]
    }
    default:
      return []
  }
}

/** A media download is a plain GET of a complete URL, or of the CDN with the received param. */
async function download(bot: ClawBot, item: MessageItem, container: string): Promise<Buffer | undefined> {
  // The reference sits in the container's own `media`; the item carries only its copy of the key.
  const media = objectAt(objectAt(item, container), 'media')
  if (media === undefined) {
    bot.logger.debug('media item without a media reference: %o', item)
    return undefined
  }
  const param = readString(media, 'encrypt_query_param')
  const url =
    readString(media, 'full_url') ??
    (param === undefined ? undefined : `${CDN}/download?encrypted_query_param=${encodeURIComponent(param)}`)
  if (url === undefined) {
    bot.logger.debug('media item without a download url: %o', item)
    return undefined
  }
  // An absolute URL needs no base URL, and the media host wants no bot headers.
  const response = await bot.ctx.std.http.get(url, { responseType: 'arraybuffer' })
  const body = Buffer.from(response)
  const key = mediaKey(item, media)
  // Images may arrive unencrypted; without a key the downloaded bytes are the media itself.
  return key === undefined ? body : decryptEcb(key, body)
}

function mediaKey(item: MessageItem, media: Record<string, unknown>): Buffer | undefined {
  // An image item carries the key as 32 hex characters, and that copy wins over the one inside media.
  const hex = readString(objectAt(item, 'image_item'), 'aeskey')
  if (hex !== undefined) return hexKey(hex)
  const encoded = readString(media, 'aes_key')
  if (encoded === undefined) return undefined
  const raw = Buffer.from(encoded, 'base64')
  // Everything except an image encodes the key as the base64 of its 32 hex characters.
  return raw.length === 16 ? raw : hexKey(raw.toString('ascii'))
}

function hexKey(text: string): Buffer | undefined {
  return /^[0-9a-fA-F]{32}$/.test(text) ? Buffer.from(text, 'hex') : undefined
}

export function decryptEcb(key: Buffer, data: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', key, null)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

function dataUri(mimeType: string, data: Buffer): string {
  return `data:${mimeType};base64,${data.toString('base64')}`
}

function imageType(data: Buffer): string {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif'
  if (data.subarray(0, 4).toString('ascii') === 'RIFF') return 'image/webp'
  return 'image/jpeg'
}
