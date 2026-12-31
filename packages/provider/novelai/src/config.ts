import { Schema } from '@chatluna/schema'
import { baseURL, registrationName, routeApiKey } from '@chatluna/provider-registry/configs'
import { NOISE_SCHEDULES, type Sampler, SAMPLERS, SIZES, UC_PRESETS, type UcPreset } from './models'
import type { CredentialReference } from '@chatluna/runtime-credentials'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export const OFFICIAL_URL = 'https://image.novelai.net'
export const REFERENCE_MODES = ['vibe', 'character', 'off'] as const

/** Values shared by the provider configuration and the per-request options. */
interface GenerationOptions {
  negativePrompt?: string
  steps?: number
  scale?: number
  sampler?: Sampler
}

interface GenerationDefaults {
  ucPreset: UcPreset
  /** Prepend the model's recommended quality tags. */
  qualityToggle: boolean
  noiseSchedule: (typeof NOISE_SCHEDULES)[number]
  cfgRescale: number
  /** V5 only. */
  transparent: boolean
  referenceMode: (typeof REFERENCE_MODES)[number]
  referenceStrength: number
  /** Precise Reference only. */
  referenceFidelity: number
}

export interface Config extends GenerationOptions, GenerationDefaults {
  name?: string
  baseURL: string
  apiKey?: string | CredentialReference
  keyLabels?: string[]
  /** Whole-call budget in seconds. */
  timeout: number
  size: (typeof SIZES)[number]
  displayName?: string
  description?: string
}

export interface CharacterPrompt {
  prompt: string
  negativePrompt?: string
  /** A1 to E5 on a 5x5 grid, or `x,y` between 0 and 1. */
  position?: string
}

export interface RequestOptions extends GenerationOptions, Partial<GenerationDefaults> {
  characters?: CharacterPrompt[]
}

const unit = () => Schema.number().min(0).max(1)
const ucPreset = () => Schema.enum(Object.keys(UC_PRESETS) as UcPreset[])

/** Fields left empty here follow the model's own default. */
const generation = {
  negativePrompt: Schema.string().role('textarea'),
  steps: Schema.number().min(1).max(50).step(1),
  scale: Schema.number().min(0).max(30),
  sampler: Schema.enum(SAMPLERS)
}

/** The form shown by the provider editor. */
export const Config: Schema<Config> = Schema.intersect([
  Schema.object({
    name: registrationName.default('novelai').hidden(),
    baseURL: baseURL.default(OFFICIAL_URL),
    apiKey: routeApiKey.role('secret'),
    keyLabels: Schema.array(Schema.string()).hidden(),
    timeout: Schema.number().min(1).default(300)
  }).i18n({ zh: zh._settings['basic'], en: en._settings['basic'] }),
  Schema.object({
    size: Schema.enum(SIZES).default('832x1216'),
    ...generation,
    ucPreset: ucPreset().default('heavy'),
    qualityToggle: Schema.boolean().default(false),
    noiseSchedule: Schema.enum(NOISE_SCHEDULES).default('karras'),
    cfgRescale: unit().default(0),
    transparent: Schema.boolean().default(false)
  }).i18n({ zh: zh._settings['generation'], en: en._settings['generation'] }),
  Schema.object({
    referenceMode: Schema.enum(REFERENCE_MODES).default('vibe'),
    referenceStrength: unit().default(0.6),
    referenceFidelity: unit().default(1)
  }).i18n({ zh: zh._settings['reference'], en: en._settings['reference'] }),
  Schema.object({
    displayName: Schema.string(),
    description: Schema.string()
  })
    .collapse()
    .i18n({ zh: zh._settings['display'], en: en._settings['display'] })
])

/** `providerOptions.novelai`: every field overrides the provider's configuration for one call. */
export const RequestOptions: Schema<RequestOptions> = Schema.object({
  ...generation,
  ucPreset: ucPreset(),
  qualityToggle: Schema.boolean(),
  noiseSchedule: Schema.enum(NOISE_SCHEDULES),
  cfgRescale: unit(),
  transparent: Schema.boolean(),
  referenceMode: Schema.enum(REFERENCE_MODES),
  referenceStrength: unit(),
  referenceFidelity: unit(),
  characters: Schema.array(
    Schema.object({
      prompt: Schema.string().required(),
      negativePrompt: Schema.string(),
      position: Schema.string()
    })
  )
})
