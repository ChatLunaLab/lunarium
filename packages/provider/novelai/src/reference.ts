import { type ChatFileBlock, RequestTooLargeError, UnsupportedError } from '@chatluna/ai'
import { probeImageDimensions, sniffMediaType } from '@chatluna/utils/media-sniff'
import type { NovelAIClient } from './client'
import type { ModelProfile } from './models'
import type { Settings } from './request'
import { encodeVibe } from './vibe'

const MAX_VIBES = 16
const MAX_CHARACTER_REFERENCES = 6
const MAX_DECODE_PIXELS = 50_000_000
/** NovelAI's limit on one base64 image field. */
const MAX_BASE64 = 4_000_000
/** Precise Reference always works on one of these canvases. */
const CANVASES = [
  [1024, 1536],
  [1536, 1024],
  [1472, 1472]
] as const

/** Request fields for the reference images. Anything the model cannot use is an error, never dropped silently. */
export async function referenceFields(
  client: NovelAIClient,
  profile: ModelProfile,
  settings: Settings,
  images: readonly ChatFileBlock[],
  signal: AbortSignal | undefined
): Promise<Record<string, unknown>> {
  const { referenceMode: mode, referenceStrength, referenceFidelity } = settings
  if (!images.length) return {}
  if (mode === 'off') {
    throw new UnsupportedError({ message: 'Reference images are turned off for this NovelAI provider' })
  }
  if (!profile[mode]) {
    const supported =
      mode === 'vibe' ? 'V4 and V4.5 models support vibe transfer' : 'V4.5 models support precise reference'
    throw new UnsupportedError({ message: `${profile.name} cannot use these reference images: only ${supported}` })
  }
  const limit = mode === 'vibe' ? MAX_VIBES : MAX_CHARACTER_REFERENCES
  if (images.length > limit) {
    throw new UnsupportedError({ message: `NovelAI accepts at most ${limit} reference images in ${mode} mode` })
  }

  // Convert every image before the first paid call, so a bad one costs nothing.
  const encoded: string[] = []
  for (const image of images) encoded.push(await encodeImage(await client.read(image, signal), mode))
  const strengths = images.map(() => referenceStrength)

  if (mode === 'vibe') {
    const vibes: string[] = []
    for (const image of encoded) vibes.push(await encodeVibe(client, profile.id, image, signal))
    return {
      reference_image_multiple: vibes,
      reference_strength_multiple: strengths,
      normalize_reference_strength_multiple: true
    }
  }
  return {
    normalize_reference_strength_multiple: true,
    director_reference_images: encoded,
    director_reference_descriptions: images.map(() => ({
      caption: { base_caption: 'character&style', char_captions: [] },
      legacy_uc: false
    })),
    director_reference_information_extracted: images.map(() => 1),
    director_reference_strength_values: strengths,
    director_reference_secondary_strength_values: images.map(() => referenceFidelity)
  }
}

export async function encodeImage(bytes: Buffer, mode: 'vibe' | 'character'): Promise<string> {
  const size = probeImageDimensions(bytes)
  if (!size) throw new UnsupportedError({ message: 'The reference image is damaged or in an unsupported format' })
  if (size.width * size.height > MAX_DECODE_PIXELS) {
    throw new RequestTooLargeError({ message: 'The reference image has too many pixels' })
  }
  const isPng = sniffMediaType(bytes) === 'image/png'
  const fits = mode === 'vibe' || CANVASES.some(([width, height]) => width === size.width && height === size.height)
  const png = isPng && fits ? bytes : await convert(bytes, mode === 'character')
  const base64 = png.toString('base64')
  if (base64.length > MAX_BASE64) {
    throw new RequestTooLargeError({
      message: "The reference image is over NovelAI's limit of about 2.9 MB as PNG; crop or shrink it and try again"
    })
  }
  return base64
}

async function convert(bytes: Buffer, toCanvas: boolean): Promise<Buffer> {
  const { PhotonImage, resize, SamplingFilter } = await import('@cf-wasm/photon/node')
  let source
  try {
    source = PhotonImage.new_from_byteslice(bytes)
  } catch (error) {
    throw new UnsupportedError({ message: 'The reference image could not be decoded' }, { cause: error })
  }
  try {
    if (!toCanvas) return Buffer.from(source.get_bytes())
    const width = source.get_width()
    const height = source.get_height()
    const ratio = width / height
    const [canvasWidth, canvasHeight] = CANVASES.reduce((best, item) =>
      Math.abs(item[0] / item[1] - ratio) < Math.abs(best[0] / best[1] - ratio) ? item : best
    )
    const scale = Math.min(canvasWidth / width, canvasHeight / height)
    const innerWidth = Math.max(1, Math.round(width * scale))
    const innerHeight = Math.max(1, Math.round(height * scale))

    // Flatten onto black before scaling, so hidden colors under transparent pixels do not bleed into the edges.
    const pixels = source.get_raw_pixels()
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3]! / 255
      for (let channel = i; channel < i + 3; channel++) pixels[channel] = Math.round(pixels[channel]! * alpha)
      pixels[i + 3] = 255
    }
    using flat = new PhotonImage(pixels, width, height)
    using scaled = resize(flat, innerWidth, innerHeight, SamplingFilter.Triangle)
    const inner = scaled.get_raw_pixels()
    const canvas = Buffer.alloc(canvasWidth * canvasHeight * 4)
    for (let i = 3; i < canvas.length; i += 4) canvas[i] = 255
    const left = Math.floor((canvasWidth - innerWidth) / 2)
    const top = Math.floor((canvasHeight - innerHeight) / 2)
    for (let y = 0; y < innerHeight; y++) {
      const row = y * innerWidth * 4
      canvas.set(inner.subarray(row, row + innerWidth * 4), ((y + top) * canvasWidth + left) * 4)
    }
    using result = new PhotonImage(canvas, canvasWidth, canvasHeight)
    return Buffer.from(result.get_bytes())
  } finally {
    source.free()
  }
}
