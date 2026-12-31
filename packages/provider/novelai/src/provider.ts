import {
  type ChatFileBlock,
  type DrawCall,
  type DrawCaps,
  type DrawModel,
  type DrawResult,
  type Modality,
  type ModelInfo,
  NoModelError,
  type ProbeInput,
  type Provider,
  SPEC_VERSION,
  splitApiKeys,
  UnsupportedError
} from '@chatluna/ai'
import type { KeyPool } from '@chatluna/provider-registry'
import { type ModelId, ProviderId } from '@chatluna/symbol'
import { errorMessage, loggerOf } from '@chatluna/utils'
import { sniffMediaType } from '@chatluna/utils/media-sniff'
import { assignDefined } from '@chatluna/utils/object'
import type { Http } from '@cordisjs/http'
import type { Context } from 'cordis'
import { NovelAIClient } from './client'
import type { Config } from './config'
import { modelInfos, type ModelProfile, MODELS } from './models'
import { referenceFields } from './reference'
import { generationBody, type NovelAIDrawParams, resolveSettings, unreadable, upstreamMessage } from './request'
import { unzip } from './zip'

const MAX_IMAGES = 8

export function createProvider(ctx: Context, id: string, config: Config, pool: KeyPool, http?: Http.Config): Provider {
  const providerId = ProviderId(id)
  const client = new NovelAIClient(ctx, config.baseURL, pool, http)
  return assignDefined<Provider>(
    {
      id: providerId,
      declared: true,
      ...pool.status,
      draw(modelId) {
        const profile = MODELS.find((model) => model.id === modelId)
        if (!profile) throw new NoModelError({ message: `NovelAI has no model "${modelId}"` })
        return new NovelAIDrawModel(ctx, providerId, modelId, profile, config, client)
      },
      async list(modality: Modality): Promise<readonly ModelInfo[]> {
        return modality === 'draw' ? modelInfos() : []
      },
      async probe({ baseURL, apiKey, signal }: ProbeInput) {
        const target = new NovelAIClient(ctx, baseURL || config.baseURL, pool, http)
        for (const key of splitApiKeys(apiKey)) await target.check(key, signal)
        return modelInfos()
      }
    },
    { name: config.displayName || undefined }
  )
}

export class NovelAIDrawModel implements DrawModel {
  readonly spec = SPEC_VERSION
  readonly modality = 'draw'
  readonly timeout: number

  constructor(
    private readonly ctx: Context,
    readonly provider: ProviderId,
    readonly id: ModelId,
    private readonly profile: ModelProfile,
    private readonly config: Config,
    private readonly client: NovelAIClient
  ) {
    this.timeout = config.timeout
  }

  caps(): DrawCaps {
    return { size: true, n: true, negativePrompt: true, gif: false }
  }

  async draw({ params, signal }: DrawCall): Promise<DrawResult> {
    const { outputFormat, n = 1, images = [] } = params
    if (outputFormat === 'gif') throw new UnsupportedError({ message: 'NovelAI does not draw GIFs' })
    if (!Number.isInteger(n) || n < 1 || n > MAX_IMAGES) {
      throw new UnsupportedError({ message: `NovelAI draws between 1 and ${MAX_IMAGES} images per call` })
    }
    const request: NovelAIDrawParams = params
    const settings = resolveSettings(this.profile, this.config, request)
    const references = await referenceFields(this.client, this.profile, settings, images, signal)

    // An account draws one image at a time, and Opus's free allowance only covers single-image requests.
    const drawn: ChatFileBlock[] = []
    for (let index = 0; index < n; index++) {
      const seed = (settings.seed + index) % 2 ** 32
      try {
        const body = generationBody(this.profile, settings, references, seed)
        drawn.push(...readImages(await this.client.post('/ai/generate-image', body, signal), seed))
      } catch (error) {
        // Images drawn so far are already paid for.
        if (!drawn.length || signal?.aborted) throw error
        loggerOf(this.ctx).warn('NovelAI drew %d of %d images: %s', drawn.length, n, errorMessage(error))
        break
      }
    }
    return { images: drawn }
  }
}

/** NovelAI answers with a ZIP under an unreliable content type; some relays answer with the bare image. */
export function readImages(bytes: Buffer, seed: number): ChatFileBlock[] {
  const files = bytes.toString('latin1', 0, 2) === 'PK' ? unzip(bytes).map((entry) => entry.data) : [bytes]
  const images = files.flatMap((data): ChatFileBlock[] => {
    const mediaType = sniffMediaType(data)
    if (!mediaType?.startsWith('image/')) return []
    const filename = `novelai-${seed}.${mediaType.slice('image/'.length)}`
    return [{ type: 'file', mediaType, filename, data: { type: 'data', data: data.toString('base64') } }]
  })
  if (images.length) return images
  const text = files[0] === bytes ? upstreamMessage(bytes.toString('utf8')) : ''
  throw unreadable(/^[\x20-\x7e\u3000-\uffef]+$/.test(text) ? `no image: ${text}` : 'no image')
}
