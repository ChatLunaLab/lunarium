import type { Context } from 'cordis'
import { type Http, HttpError } from '@cordisjs/http'
import {
  AuthError,
  type ChatFileBlock,
  ModelError,
  ProtocolError,
  QuotaExhaustedError,
  RateLimitError,
  RequestTooLargeError,
  TimeoutError,
  TransportError,
  UnsupportedError
} from '@chatluna/ai'
import type { KeyPool } from '@chatluna/provider-registry'
import { httpFetch } from '@chatluna/utils'
import { upstreamMessage } from './request'

const MAX_REFERENCE_BYTES = 32 * 1024 * 1024

/** NovelAI's image endpoints over the host's HTTP client, with the provider's proxy settings and key pool. */
export class NovelAIClient {
  private readonly fetch: typeof fetch
  readonly baseURL: string

  constructor(
    readonly ctx: Context,
    baseURL: string,
    private readonly pool: KeyPool,
    http?: Http.Config
  ) {
    this.fetch = httpFetch(ctx.std.http, http)
    this.baseURL = baseURL.replace(/\/+$/, '')
  }

  /** A key that is rejected, out of Anlas or busy hands the request to the next one. */
  async post(path: string, body: unknown, signal?: AbortSignal): Promise<Buffer> {
    const { keys } = this.pool
    if (!keys.length) throw new AuthError({ message: 'No NovelAI API key is configured' })
    return this.pool.run(
      this.ctx,
      undefined,
      keys.length,
      () => undefined,
      async (index) => {
        const bytes = await this.request(path, keys[index]!, {
          method: 'POST',
          body: JSON.stringify(body),
          signal: signal ?? null
        })
        if (!bytes.length) throw new ProtocolError({ message: 'NovelAI returned an empty response' })
        return bytes
      }
    )
  }

  /** Check a key without spending Anlas. Only a clear rejection fails: relays may not have the account endpoint. */
  async check(key: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.request('/user/subscription', key, { signal: signal ?? null })
    } catch (error) {
      if (ModelError.is(error) && error.failure.providerStatus !== undefined && error.failure.providerStatus !== 401)
        return
      throw error
    }
  }

  /** A reference image's bytes. URLs are fetched without the NovelAI credentials. */
  async read(image: ChatFileBlock, signal?: AbortSignal): Promise<Buffer> {
    const { data } = image
    if (data.type === 'data') return Buffer.from(data.data.replace(/^data:[^,]*,/, ''), 'base64')
    if (data.type !== 'url') throw new UnsupportedError({ message: 'The reference image has no data or URL' })
    const inline = /^data:[^,]*;base64,(.*)$/s.exec(data.url)
    if (inline) return Buffer.from(inline[1]!, 'base64')
    if (!/^https?:\/\//i.test(data.url)) {
      throw new UnsupportedError({ message: 'Reference images must be HTTP or data URLs' })
    }
    return this.guard(signal, async () => {
      const response = await this.fetch(data.url, { signal: signal ?? null })
      if (!response.ok) {
        await response.body?.cancel()
        throw new TransportError({ message: `The reference image download failed with HTTP ${response.status}` })
      }
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body ?? []) {
        size += chunk.byteLength
        if (size > MAX_REFERENCE_BYTES) throw new RequestTooLargeError({ message: 'The reference image is too large' })
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    })
  }

  private request(path: string, key: string, init: RequestInit): Promise<Buffer> {
    return this.guard(init.signal ?? undefined, async () => {
      const response = await this.fetch(this.baseURL + path, {
        ...init,
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Referer: 'https://novelai.net/'
        }
      })
      const bytes = Buffer.from(await response.arrayBuffer())
      if (!response.ok) throw statusError(response.status, upstreamMessage(bytes.toString('utf8')))
      return bytes
    })
  }

  private async guard<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      // The runtime owns the call's signal and tells a timeout from a cancellation.
      if (ModelError.is(error) || signal?.aborted) throw error
      if (HttpError.is(error) && error.code === 'TIMEOUT') {
        throw new TimeoutError({ message: 'The NovelAI request timed out', retryable: false }, { cause: error })
      }
      throw new TransportError({ message: 'Could not reach NovelAI' }, { cause: error })
    }
  }
}

export function statusError(status: number, upstream: string): ModelError {
  const init = (hint: string) => ({
    message: `NovelAI HTTP ${status}: ${hint}${upstream ? ` (${upstream})` : ''}`,
    providerStatus: status
  })
  if (/recaptcha/i.test(upstream)) {
    return new AuthError(
      init('free-trial accounts need a reCAPTCHA token and cannot draw through the API; subscribe first')
    )
  }
  switch (status) {
    case 401:
      return new AuthError(init('the API key is invalid'))
    case 402:
      return new QuotaExhaustedError(init('not enough Anlas'))
    case 403:
      return new AuthError(init('the subscription does not include this model'))
    case 413:
      return new RequestTooLargeError(init('the request is too large'))
    case 429:
      // The account lock lasts as long as the other image takes, so an automatic retry only collides again.
      return new RateLimitError({
        ...init('the account is already drawing an image; try again later'),
        retryable: false
      })
    case 504:
      // The image may have been drawn and charged already.
      return new TimeoutError({ ...init('the gateway timed out'), retryable: false })
  }
  if (status >= 500) return new TransportError(init('server error'))
  return new ProtocolError(init('the request was rejected'))
}
