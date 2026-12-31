import { type DrawParams, ProtocolError, UnsupportedError } from '@chatluna/ai'
import { isRecord } from '@chatluna/utils/object'
import { type Config, RequestOptions } from './config'
import { type ModelProfile, resolveSize, UC_PRESETS } from './models'

export type NovelAIDrawParams = DrawParams

export type Settings = ReturnType<typeof resolveSettings>

const MAX_SEED = 0xffffffff

/** Precedence: model defaults, provider config, `providerOptions.novelai`, then the portable draw parameters. */
export function resolveSettings(profile: ModelProfile, config: Config, params: NovelAIDrawParams) {
  const parsed = RequestOptions.safeParse(params.providerOptions?.['novelai'] ?? {})
  if (!parsed.success) {
    throw new UnsupportedError({ message: `Invalid providerOptions.novelai: ${String(parsed.error)}` })
  }
  const options = parsed.data
  const characters = options.characters ?? []
  if (characters.length > profile.maxCharacters) {
    throw new UnsupportedError({ message: `${profile.name} accepts at most ${profile.maxCharacters} characters` })
  }
  const { seed } = params
  if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED)) {
    throw new UnsupportedError({ message: `NovelAI seeds are integers between 0 and ${MAX_SEED}` })
  }
  const size = params.size?.trim()
  const quality = options.qualityToggle ?? config.qualityToggle
  return {
    ...resolveSize(size && size !== 'auto' ? size : config.size),
    prompt: [quality ? profile.quality : '', params.prompt.trim()].filter(Boolean).join(', '),
    negativePrompt: (params.negativePrompt ?? options.negativePrompt ?? config.negativePrompt ?? '').trim(),
    steps: profile.fixed?.steps ?? options.steps ?? config.steps ?? profile.steps,
    scale: options.scale ?? config.scale ?? profile.scale,
    sampler: profile.fixed?.sampler ?? options.sampler ?? config.sampler ?? 'k_euler_ancestral',
    noiseSchedule: options.noiseSchedule ?? config.noiseSchedule,
    cfgRescale: options.cfgRescale ?? config.cfgRescale,
    ucPreset: options.ucPreset ?? config.ucPreset,
    transparent: options.transparent ?? config.transparent,
    referenceMode: options.referenceMode ?? config.referenceMode,
    referenceStrength: options.referenceStrength ?? config.referenceStrength,
    referenceFidelity: options.referenceFidelity ?? config.referenceFidelity,
    characters: characters.map(({ prompt, negativePrompt, position }) => ({
      prompt,
      negativePrompt: negativePrompt ?? '',
      center: position?.trim() ? parsePosition(position) : undefined
    })),
    seed: seed ?? Math.floor(Math.random() * (MAX_SEED + 1))
  }
}

export function parsePosition(position: string): { x: number; y: number } {
  const text = position.trim()
  const grid = /^([a-e])([1-5])$/i.exec(text)
  if (grid) {
    const column = grid[1]!.toUpperCase().charCodeAt(0) - 65
    return { x: (column * 2 + 1) / 10, y: (Number(grid[2]) * 2 - 1) / 10 }
  }
  const [x, y, ...rest] = text.split(',').map((part) => (part.trim() ? Number(part) : Number.NaN))
  if (rest.length === 0 && x !== undefined && y !== undefined && x >= 0 && x <= 1 && y >= 0 && y <= 1) return { x, y }
  throw new UnsupportedError({ message: `Invalid character position "${position}"; use A1 to E5 or "x,y" within 0..1` })
}

/** V5 and the V4 family share the `v4_prompt` structure; V5 answers 500 when either half is missing. */
export function generationBody(
  profile: ModelProfile,
  settings: Settings,
  references: Record<string, unknown>,
  seed: number
) {
  const { prompt, negativePrompt, sampler, characters } = settings
  const uc = UC_PRESETS[settings.ucPreset]
  const useCoords = characters.some((character) => character.center)
  const centers = characters.map((character) => character.center ?? { x: 0.5, y: 0.5 })
  const captions = (key: 'prompt' | 'negativePrompt') =>
    characters.map((character, index) => ({ char_caption: character[key], centers: [centers[index]] }))
  const parameters: Record<string, unknown> = {
    params_version: profile.version,
    width: settings.width,
    height: settings.height,
    scale: settings.scale,
    sampler,
    steps: settings.steps,
    n_samples: 1,
    seed,
    extra_noise_seed: seed,
    noise_schedule: settings.noiseSchedule,
    ucPreset: uc.legacy,
    ucPresetId: settings.ucPreset,
    tag_hint_uc_preset: uc.hint,
    qualityPresetId: 'standard',
    tag_hint_qt: 1,
    dynamic_thresholding: false,
    controlnet_strength: 1,
    legacy: false,
    add_original_image: true,
    image_format: 'png',
    use_coords: useCoords,
    characterPrompts: characters.map((character, index) => ({
      prompt: character.prompt,
      uc: character.negativePrompt,
      center: centers[index]
    })),
    v4_prompt: {
      caption: { base_caption: prompt, char_captions: captions('prompt') },
      use_coords: useCoords,
      use_order: true,
      legacy_uc: false
    },
    v4_negative_prompt: {
      caption: {
        base_caption: negativePrompt,
        char_captions: characters.some((character) => character.negativePrompt) ? captions('negativePrompt') : []
      },
      use_coords: false,
      use_order: false,
      legacy_uc: false
    },
    prompt,
    negative_prompt: negativePrompt,
    ...references
  }
  // The V4 family rejects `straight_alpha`, and Medium Effort rejects `cfg_rescale`.
  if (profile.version === 4 && settings.transparent) parameters['straight_alpha'] = true
  if (!profile.fixed) parameters['cfg_rescale'] = settings.cfgRescale
  if (sampler === 'k_euler_ancestral') {
    parameters['prefer_brownian'] = true
    parameters['deliberate_euler_ancestral_bug'] = false
  }
  return { input: prompt, model: profile.id, action: 'generate', parameters }
}

/** The human-readable part of an error body; relays use `error` where NovelAI uses `message`. */
export function upstreamMessage(body: string): string {
  let text = body
  try {
    const json: unknown = JSON.parse(body)
    if (isRecord(json)) {
      const message = [json['message'], json['error']].find((value) => typeof value === 'string')
      if (typeof message === 'string') text = message
    }
  } catch {
    // Plain-text and HTML bodies are reported as they are.
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 200)
}

export function unreadable(message: string, cause?: unknown): ProtocolError {
  return new ProtocolError({ message: `NovelAI returned ${message}` }, { cause })
}
