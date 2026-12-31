import { type ModelInfo, UnsupportedError } from '@chatluna/ai'
import { ModelId } from '@chatluna/symbol'

export interface ModelProfile {
  id: string
  name: string
  /** `params_version` on the wire: 4 for V5, 3 for the V4 family. */
  version: 3 | 4
  steps: number
  scale: number
  /** Recommended quality tags, prepended when `qualityToggle` is on. */
  quality: string
  vibe: boolean
  /** Precise Reference. */
  character: boolean
  maxCharacters: number
  /** Medium Effort pins these and rejects `cfg_rescale`. */
  fixed?: { steps: number; sampler: Sampler }
}

export const SAMPLERS = [
  'k_euler_ancestral',
  'k_euler',
  'k_dpmpp_2m',
  'k_dpmpp_2m_sde',
  'k_dpmpp_2s_ancestral',
  'k_dpmpp_sde',
  'ddim_v3'
] as const
export type Sampler = (typeof SAMPLERS)[number]

export const NOISE_SCHEDULES = ['karras', 'exponential', 'polyexponential'] as const

/** One preset has three encodings on the wire: `ucPreset`, `ucPresetId` (the key) and `tag_hint_uc_preset`. */
export const UC_PRESETS = {
  heavy: { legacy: 0, hint: 2 },
  light: { legacy: 1, hint: 3 },
  humanFocus: { legacy: 2, hint: 4 },
  furryFocus: { legacy: 7, hint: 5 },
  none: { legacy: 3, hint: 0 }
} as const
export type UcPreset = keyof typeof UC_PRESETS

const V5 = {
  version: 4,
  steps: 28,
  scale: 4,
  quality: 'very aesthetic, masterpiece, no text',
  vibe: false,
  character: false,
  maxCharacters: 22
} as const
const V4 = { version: 3, steps: 23, scale: 5.5, vibe: true, character: false, maxCharacters: 6 } as const
const V45 = { ...V4, scale: 5, character: true } as const

export const MODELS: readonly ModelProfile[] = [
  { ...V5, id: 'nai-diffusion-5-full', name: 'NovelAI V5 Full' },
  {
    ...V5,
    id: 'nai-diffusion-5-full-medium',
    name: 'NovelAI V5 Full (Medium Effort)',
    steps: 14,
    fixed: { steps: 14, sampler: 'k_euler_ancestral' }
  },
  { ...V5, id: 'nai-diffusion-5-curated', name: 'NovelAI V5 Curated' },
  {
    ...V45,
    id: 'nai-diffusion-4-5-full',
    name: 'NovelAI V4.5 Full',
    quality: 'location, very aesthetic, masterpiece, no text'
  },
  {
    ...V45,
    id: 'nai-diffusion-4-5-curated',
    name: 'NovelAI V4.5 Curated',
    quality: 'location, masterpiece, no text, -0.8::feet::, rating:general'
  },
  {
    ...V4,
    id: 'nai-diffusion-4-full',
    name: 'NovelAI V4 Full',
    quality: 'no text, best quality, very aesthetic, absurdres'
  },
  {
    ...V4,
    id: 'nai-diffusion-4-curated',
    name: 'NovelAI V4 Curated',
    quality: 'rating:general, amazing quality, very aesthetic, absurdres'
  }
]

export function modelInfos(): ModelInfo[] {
  return MODELS.map(({ id, name, vibe }) => ({
    id: ModelId(id),
    name,
    capabilities: ['draw'],
    inputModalities: vibe ? ['text', 'image'] : ['text']
  }))
}

export const SIZES = [
  '832x1216',
  '1216x832',
  '1024x1024',
  '512x768',
  '768x512',
  '640x640',
  '1024x1536',
  '1536x1024',
  '1472x1472'
] as const

const SIZE_WORDS = new Map<string, string>([
  ['1:1', '1024x1024'],
  ['2:3', '832x1216'],
  ['3:2', '1216x832'],
  ['3:4', '960x1280'],
  ['4:3', '1280x960'],
  ['9:16', '768x1344'],
  ['16:9', '1344x768'],
  ['portrait', '832x1216'],
  ['landscape', '1216x832'],
  ['square', '1024x1024'],
  ['竖屏', '832x1216'],
  ['竖图', '832x1216'],
  ['横屏', '1216x832'],
  ['横图', '1216x832'],
  ['方图', '1024x1024'],
  ['方形', '1024x1024']
])

const STEP = 64
const MAX_SIDE = 2048
const MAX_PIXELS = 3_211_264

/** Read a size and fit it to NovelAI's grid: sides are multiples of 64, both the side and the area are capped. */
export function resolveSize(size: string): { width: number; height: number } {
  const key = size.trim().toLowerCase()
  const match = /^(\d{1,5})\s*[x×*]\s*(\d{1,5})$/.exec(SIZE_WORDS.get(key) ?? key)
  const width = Number(match?.[1])
  const height = Number(match?.[2])
  if (!(width > 0 && height > 0)) {
    throw new UnsupportedError({
      message: `NovelAI cannot read the image size "${size}"; use WIDTHxHEIGHT, a ratio such as 2:3, or portrait/landscape/square`
    })
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)))
  const fit = (round: (value: number) => number) => ({
    width: Math.max(STEP, round((width * scale) / STEP) * STEP),
    height: Math.max(STEP, round((height * scale) / STEP) * STEP)
  })
  const nearest = fit(Math.round)
  return nearest.width * nearest.height <= MAX_PIXELS ? nearest : fit(Math.floor)
}
