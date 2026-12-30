import { randomBytes } from 'node:crypto'
import type { Http } from '@satorijs/core'
import type { ClawBot } from './bot'
import {
  type BaseInfo,
  Errcode,
  type MessageItem,
  MessageKind,
  MessageState,
  type OutboundMessage,
  type Response,
  type UpdatesResponse,
  type UploadUrlResponse,
  type ClawBotMessage
} from './types'

const APP_ID = 'bot'
/** `major << 16 | minor << 8 | patch` for this package's 0.1.0. */
const CLIENT_VERSION = String(0x000100)
const CHANNEL_VERSION = '0.1.0'
const BOT_AGENT = 'ChatLuna'
/** The media CDN, used when the server answers with a param instead of a complete URL. */
export const CDN = 'https://novac2c.cdn.weixin.qq.com/c2c'
const CALL_TIMEOUT_MS = 15_000
const LONG_POLL_MIN_MS = 5_000
const LONG_POLL_MAX_MS = 120_000
/** A poll may wait a little longer than the server's own wait, so the server times out first. */
const POLL_SLACK_MS = 5_000

/** Thrown for `errcode: -14`; carries the reason the adapter card acts on. */
export class ClawBotSessionExpired extends Error {
  readonly reason = 'login-expired'

  constructor(message = 'ClawBot登录已失效，请重新扫码') {
    super(message)
    this.name = 'ClawBotSessionExpired'
  }
}

/** The channel's own API: one method per path, speaking the shapes in `types.ts`. */
export class ClawBotInternal {
  private readonly http: Http
  /** The server tells us how long the next poll will wait. */
  private pollTimeout: number

  constructor(private readonly bot: ClawBot) {
    // The host's client contributes its proxy, keep-alive and timeout settings.
    this.http = bot.ctx.std.http.extend({ ...bot.config })
    this.pollTimeout = bot.config.pollTimeout * 1000
  }

  /** One long poll: resolves when the channel has updates or its own wait runs out. */
  async getUpdates(cursor: string, signal: AbortSignal): Promise<{ messages: ClawBotMessage[]; cursor: string }> {
    const body = await this.post<UpdatesResponse>(
      'getupdates',
      { get_updates_buf: cursor },
      signal,
      this.pollTimeout + POLL_SLACK_MS
    )
    if (body.longpolling_timeout_ms !== undefined) {
      this.pollTimeout = Math.min(LONG_POLL_MAX_MS, Math.max(LONG_POLL_MIN_MS, body.longpolling_timeout_ms))
    }
    return { messages: body.msgs ?? [], cursor: body.get_updates_buf ?? cursor }
  }

  /** One item per call; the caller keeps the client id, which is the receipt it can point at. */
  async sendMessage(to: string, contextToken: string, item: MessageItem, clientId: string): Promise<void> {
    const msg: OutboundMessage = {
      from_user_id: '',
      to_user_id: to,
      client_id: clientId,
      message_type: MessageKind.Bot,
      message_state: MessageState.Finish,
      context_token: contextToken,
      item_list: [item]
    }
    await this.post('sendmessage', { msg }, AbortSignal.timeout(CALL_TIMEOUT_MS), CALL_TIMEOUT_MS)
  }

  /** Ask where to put a sealed media file, and which query param references it afterwards. */
  async getUploadUrl(
    payload: {
      filekey: string
      mediaType: number
      to: string
      rawsize: number
      rawfilemd5: string
      filesize: number
      aeskey: string
    },
    signal: AbortSignal
  ): Promise<string> {
    const body = await this.post<UploadUrlResponse>(
      'getuploadurl',
      {
        filekey: payload.filekey,
        media_type: payload.mediaType,
        to_user_id: payload.to,
        rawsize: payload.rawsize,
        rawfilemd5: payload.rawfilemd5,
        filesize: payload.filesize,
        no_need_thumb: true,
        aeskey: payload.aeskey
      },
      signal,
      CALL_TIMEOUT_MS
    )
    const param = body.upload_param
    if (body.upload_full_url !== undefined) return body.upload_full_url
    if (param === undefined) throw new Error('iLink 未返回上传地址')
    return `${CDN}/upload?encrypted_query_param=${encodeURIComponent(param)}&filekey=${encodeURIComponent(payload.filekey)}`
  }

  /** Best-effort start/stop notice; the channel uses it to open and close a bot run. */
  async notify(path: 'notifystart' | 'notifystop'): Promise<void> {
    try {
      await this.post(`msg/${path}`, {}, AbortSignal.timeout(CALL_TIMEOUT_MS), CALL_TIMEOUT_MS)
    } catch {
      // A missed notice only delays the channel's own bookkeeping; the poll loop is what matters.
    }
  }

  private async post<T extends Response>(
    path: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
    timeout: number
  ): Promise<T> {
    const base_info: BaseInfo = { channel_version: CHANNEL_VERSION, bot_agent: BOT_AGENT }
    const data = await this.http.post<T>(
      `${this.bot.config.baseUrl}/ilink/bot/${path}`,
      { ...body, base_info },
      // The channel labels its JSON `application/octet-stream`, which the client would hand back as raw bytes.
      { headers: this.headers(), signal, timeout, responseType: 'json' }
    )
    // The channel answers HTTP 200 either way, so the body's own code is the only real status; a success may omit it.
    const code = data.errcode ?? data.ret ?? Errcode.Ok
    if (code === Errcode.SessionExpired) throw new ClawBotSessionExpired()
    if (code !== Errcode.Ok) {
      throw new Error(`iLink ${path} 返回错误 ${code}：${data.errmsg ?? data.err_msg ?? '（没有说明）'}`)
    }
    return data
  }

  /**
   * Every call carries the whole set: the client merges config shallowly, so a request header
   * would otherwise replace the ones the adapter set on the client.
   */
  private headers(): Record<string, string> {
    return {
      ...this.bot.config.headers,
      'iLink-App-Id': APP_ID,
      'iLink-App-ClientVersion': CLIENT_VERSION,
      AuthorizationType: 'ilink_bot_token',
      Authorization: `Bearer ${this.bot.config.token}`,
      // Four bytes of per-call entropy, sent as the base64 of their decimal string.
      'X-WECHAT-UIN': Buffer.from(randomBytes(4).readUInt32BE().toString()).toString('base64')
    }
  }
}
