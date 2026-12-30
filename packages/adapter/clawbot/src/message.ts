import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Context, h, MessageEncoder, type Universal } from '@satorijs/core'
import { isClawBot, type ClawBot } from './bot'
import { type CDNMedia, ItemType, MediaType, type MessageItem } from './types'

/** Inline markup the channel cannot carry: its text items are plain, so these flatten to their text. */
const INLINE = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'del', 'code', 'p', 'a', 'br'])
const FILE_TIMEOUT_MS = 30_000

/**
 * One `sendmessage` carries exactly one item, so a multi-part reply becomes several messages in
 * order: buffered text goes out before the media that follows it.
 *
 * The bot type stays at the base class because the framework types this slot against `Bot`; the
 * `clawbot` accessor narrows it back to the adapter this encoder is written for.
 */
export class ClawBotMessageEncoder extends MessageEncoder<Context> {
  private pending = ''

  async visit(element: h): Promise<void> {
    if (element.type === 'text') {
      this.pending += element.attrs['content'] ?? ''
      return
    }
    if (element.type === 'br') {
      this.pending += '\n'
      return
    }
    if (INLINE.has(element.type)) {
      await this.render(element.children ?? [])
      // The channel has no link markup, so a label that differs from its href keeps both.
      const href = element.attrs['href']
      if (element.type === 'a' && typeof href === 'string' && href !== this.pending) this.pending += ` (${href})`
      return
    }
    switch (element.type) {
      case 'img':
      case 'image':
        return this.sendMedia(element, ItemType.Image, MediaType.Image)
      case 'video':
        return this.sendMedia(element, ItemType.Video, MediaType.Video)
      case 'audio':
      case 'file':
        // The channel has no voice message of its own, so an audio clip goes out as a file.
        return this.sendMedia(element, ItemType.File, MediaType.File)
      case 'message':
        // A message element is its own send: flush what came before, render it, then flush it.
        await this.flush()
        await this.render(element.children ?? [])
        return this.flush()
      case 'at':
      case 'face':
      case 'quote':
        // Mentions, faces and quotes have no counterpart in a private channel; the rest still goes out.
        this.bot.logger.debug('skipping unsupported element %c', element.type)
        return
      default:
        // Containers the channel has no markup for still carry their text.
        await this.render(element.children ?? [])
    }
  }

  async flush(): Promise<void> {
    if (this.pending === '') return
    const content = this.pending
    this.pending = ''
    await this.sendItem({ type: ItemType.Text, text_item: { text: content } }, content)
  }

  private get clawbot(): ClawBot {
    const bot = this.bot
    if (!isClawBot(bot)) throw new Error('ClawBot 消息编码器只能用于 ClawBot')
    return bot
  }

  private async sendMedia(element: h, itemType: number, mediaType: number): Promise<void> {
    await this.flush()
    const source = await readSource(this.clawbot, element)
    const uploaded = await this.upload(mediaType, source.data)
    await this.sendItem(mediaItem(itemType, uploaded, element, source.filename), '')
  }

  /** Encrypt, ask for a URL, then POST the ciphertext and keep the param the CDN answers with. */
  private async upload(mediaType: number, data: Buffer): Promise<{ media: CDNMedia; sealed: number; raw: number }> {
    const key = randomBytes(16)
    const sealed = encryptEcb(key, data)
    const url = await this.clawbot.internal.getUploadUrl(
      {
        filekey: randomBytes(16).toString('hex'),
        mediaType,
        to: this.channelId,
        rawsize: data.length,
        rawfilemd5: createHash('md5').update(data).digest('hex'),
        filesize: sealed.length,
        aeskey: key.toString('hex')
      },
      AbortSignal.timeout(FILE_TIMEOUT_MS)
    )
    const response = await this.bot.ctx.std.http(url, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      data: new Uint8Array(sealed),
      responseType: 'arraybuffer',
      timeout: FILE_TIMEOUT_MS
    })
    const param = response.headers.get('x-encrypted-param')
    if (param === null) throw new Error(`上传媒体失败：HTTP ${response.status}`)
    return {
      // The key travels as the base64 of its 32 hex characters, not of the 16 raw bytes.
      media: {
        encrypt_query_param: param,
        aes_key: Buffer.from(key.toString('hex')).toString('base64'),
        encrypt_type: 1
      },
      sealed: sealed.length,
      raw: data.length
    }
  }

  private async sendItem(item: MessageItem, content: string): Promise<void> {
    const bot = this.clawbot
    const contextToken = bot.contextToken(this.channelId)
    if (contextToken === undefined) {
      throw new Error(`ClawBot用户 ${this.channelId} 还没有给机器人发过消息，暂时无法主动发送`)
    }
    const id = randomUUID()
    await bot.internal.sendMessage(this.channelId, contextToken, item, id)
    const result: Universal.Message = { id, content }
    this.results.push(result)
  }
}

function mediaItem(
  type: number,
  uploaded: { media: CDNMedia; sealed: number; raw: number },
  element: h,
  filename: string
): MessageItem {
  if (type === ItemType.Image) return { type, image_item: { media: uploaded.media, mid_size: uploaded.sealed } }
  if (type === ItemType.Video) return { type, video_item: { media: uploaded.media, video_size: uploaded.sealed } }
  const declared = element.attrs['filename']
  return {
    type,
    file_item: {
      media: uploaded.media,
      file_name: typeof declared === 'string' && declared !== '' ? declared : filename,
      len: String(uploaded.raw)
    }
  }
}

/**
 * The element schema allows a URL, a `data:` URI, a `file://` URL or a path; an upload needs bytes.
 * A remote `src` goes through the host's http service, so its proxy and timeout settings apply.
 */
async function readSource(bot: ClawBot, element: h): Promise<{ data: Buffer; filename: string }> {
  const src = element.attrs['src']
  if (typeof src !== 'string' || src === '') throw new Error('媒体元素没有 src')
  if (src.startsWith('data:')) {
    const comma = src.indexOf(',')
    const head = src.slice(5, comma)
    const body = src.slice(comma + 1)
    return {
      data: head.endsWith(';base64') ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body)),
      filename: 'file'
    }
  }
  if (/^https?:\/\//i.test(src)) {
    const data = await bot.ctx.std.http.get(src, { responseType: 'arraybuffer', timeout: FILE_TIMEOUT_MS })
    return { data: Buffer.from(data), filename: basename(new URL(src).pathname) || 'file' }
  }
  const path = src.startsWith('file://') ? fileURLToPath(src) : src
  return { data: await readFile(path), filename: basename(path) }
}

function encryptEcb(key: Buffer, data: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', key, null)
  return Buffer.concat([cipher.update(data), cipher.final()])
}
