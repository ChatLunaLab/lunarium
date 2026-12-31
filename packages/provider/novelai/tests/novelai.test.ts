import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { PhotonImage } from '@cf-wasm/photon/node'
import AIService from '@chatluna/ai-runtime'
import { type ChatFileBlock, type DrawParams, ModelError } from '@chatluna/ai'
import { probeImageDimensions } from '@chatluna/utils/media-sniff'
import Http from '@cordisjs/http'
import { Context } from 'cordis'
import { afterEach, beforeEach, describe, onTestFinished, test, vi } from 'vitest'
import * as plugin from '../src/index'
import { resolveSize } from '../src/models'
import { parsePosition } from '../src/request'

function picture(width: number, height: number, format: 'png' | 'jpeg' = 'png'): Buffer {
  const image = new PhotonImage(new Uint8Array(width * height * 4).fill(255), width, height)
  return Buffer.from(format === 'png' ? image.get_bytes() : image.get_bytes_jpeg(90))
}

const PNG = picture(4, 4)

let data: string
beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'novelai-test-'))
  vi.stubEnv('CHATLUNA_DATA', data)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(data, { recursive: true, force: true })
})

function zip(name: string, data: Buffer, deflate = true): Buffer {
  const body = deflate ? deflateRawSync(data) : data
  const file = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(deflate ? 8 : 0, 8)
  local.writeUInt16LE(file.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(deflate ? 8 : 0, 10)
  central.writeUInt32LE(crc32(data), 16)
  central.writeUInt32LE(body.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(file.length, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(46 + file.length, 12)
  end.writeUInt32LE(30 + file.length + body.length, 16)
  return Buffer.concat([local, file, body, central, file, end])
}

interface Call {
  path: string
  key: string
  headers: IncomingMessage['headers']
  body: any
}
type Reply = { status?: number; body: Buffer | string }

async function setup(config: Record<string, unknown> = {}, reply?: (call: Call, index: number) => Reply) {
  const calls: Call[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString()
    const call: Call = {
      path: req.url!,
      key: (req.headers.authorization ?? '').replace('Bearer ', ''),
      headers: req.headers,
      body: text ? JSON.parse(text) : undefined
    }
    calls.push(call)
    const { status = 200, body } = reply?.(call, calls.length - 1) ?? {
      body: call.path === '/ai/encode-vibe' ? 'vibe' : zip('image_0.png', PNG)
    }
    res.writeHead(status).end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    server.close()
  })
  await ctx.use(Http)
  await ctx.use(AIService, {})
  const provide = vi.spyOn(AIService.prototype, 'provide')
  await ctx.use(plugin, plugin.Config({ apiKey: 'pst-one', baseURL, ...config } as never))
  const provider = provide.mock.lastCall![1]
  const draw = (params: Partial<DrawParams> & Record<string, unknown>, model = 'nai-diffusion-4-5-full') =>
    provider.draw!(model as never).draw({ params: { prompt: '1girl', ...params } })
  return { ctx, provider, draw, calls, baseURL }
}

const file = (data: Buffer, mediaType = 'image/png'): ChatFileBlock => ({
  type: 'file',
  mediaType,
  data: { type: 'data', data: data.toString('base64') }
})

const failsWith = (code: string, message?: RegExp) => (error: unknown) => {
  assert.ok(ModelError.is(error), String(error))
  assert.equal(error.failure.code, code)
  if (message) assert.match(error.message, message)
  return true
}

describe('generation', () => {
  test('V5 through ctx.ai', async () => {
    const { ctx, calls } = await setup({ transparent: true, negativePrompt: 'blurry' })
    const bound = await ctx.ai.draw('novelai:nai-diffusion-5-full').bind({})
    const { images } = await bound.call({ prompt: '1girl', size: '1024x1024' })
    assert.equal(images.length, 1)
    assert.equal(images[0]!.mediaType, 'image/png')
    assert.deepEqual(images[0]!.data, { type: 'data', data: PNG.toString('base64') })
    const { path, key, headers, body } = calls[0]!
    assert.equal(path, '/ai/generate-image')
    assert.equal(key, 'pst-one')
    assert.equal(headers.referer, 'https://novelai.net/')
    assert.equal(body.model, 'nai-diffusion-5-full')
    const { parameters } = body
    assert.equal(parameters.params_version, 4)
    assert.equal(parameters.steps, 28)
    assert.equal(parameters.scale, 4)
    assert.equal(parameters.width, 1024)
    assert.equal(parameters.straight_alpha, true)
    assert.equal(parameters.cfg_rescale, 0)
    assert.equal(parameters.prefer_brownian, true)
    assert.equal(parameters.v4_prompt.caption.base_caption, '1girl')
    assert.equal(parameters.v4_negative_prompt.caption.base_caption, 'blurry')
    assert.deepEqual([parameters.ucPreset, parameters.ucPresetId, parameters.tag_hint_uc_preset], [0, 'heavy', 2])
  })

  test('Medium Effort pins steps and sampler; V4 never gets the alpha field', async () => {
    const { draw, calls } = await setup({ steps: 40, sampler: 'k_euler', transparent: true, cfgRescale: 0.5 })
    await draw({}, 'nai-diffusion-5-full-medium')
    await draw({}, 'nai-diffusion-4-full')
    const [medium, v4] = calls.map((call) => call.body.parameters)
    assert.equal(medium.steps, 14)
    assert.equal(medium.sampler, 'k_euler_ancestral')
    assert.ok(!('cfg_rescale' in medium))
    assert.equal(v4.params_version, 3)
    assert.equal(v4.steps, 40)
    assert.equal(v4.cfg_rescale, 0.5)
    assert.ok(!('straight_alpha' in v4) && !('prefer_brownian' in v4))
  })

  test('request options override the configuration', async () => {
    const { draw, calls } = await setup({ negativePrompt: 'config', steps: 20 })
    await draw({
      seed: 7,
      negativePrompt: 'request',
      providerOptions: {
        novelai: {
          steps: 30,
          ucPreset: 'none',
          qualityToggle: true,
          characters: [
            { prompt: 'girl', position: 'B4' },
            { prompt: 'boy', negativePrompt: 'hat' }
          ]
        }
      }
    })
    const { parameters } = calls[0]!.body
    assert.equal(parameters.seed, 7)
    assert.equal(parameters.steps, 30)
    assert.equal(parameters.ucPreset, 3)
    assert.equal(parameters.negative_prompt, 'request')
    assert.match(parameters.prompt, /^location, very aesthetic.*, 1girl$/)
    assert.equal(parameters.use_coords, true)
    assert.deepEqual(parameters.v4_prompt.caption.char_captions, [
      { char_caption: 'girl', centers: [{ x: 0.3, y: 0.7 }] },
      { char_caption: 'boy', centers: [{ x: 0.5, y: 0.5 }] }
    ])
    assert.equal(parameters.v4_negative_prompt.caption.char_captions[1].char_caption, 'hat')
    await assert.rejects(draw({ providerOptions: { novelai: { steps: 'many' } } }), failsWith('UNSUPPORTED'))
    await assert.rejects(draw({ seed: -1 }), failsWith('UNSUPPORTED'))
    assert.equal(calls.length, 1)
  })

  test('n draws sequentially with consecutive seeds and keeps paid images on a late failure', async () => {
    const { draw, calls } = await setup({}, (_call, index) =>
      index === 2 ? { status: 402, body: '{}' } : { body: zip('image_0.png', PNG, false) }
    )
    const { images } = await draw({ n: 3, seed: 0xffffffff })
    assert.equal(images.length, 2)
    assert.deepEqual(
      calls.map((call) => call.body.parameters.seed),
      [0xffffffff, 0, 1]
    )
    await assert.rejects(draw({ n: 9 }), failsWith('UNSUPPORTED'))
  })

  test('responses: bare images pass, everything else is a protocol error', async () => {
    const bodies = [PNG, 'PK broken', '{"error":"no credits"}', zip('readme.txt', Buffer.from('hi')), '']
    const { draw } = await setup({}, (_call, index) => ({ body: bodies[index]! }))
    assert.equal((await draw({})).images.length, 1)
    await assert.rejects(draw({}), failsWith('PROTOCOL', /ZIP/))
    await assert.rejects(draw({}), failsWith('PROTOCOL', /no credits/))
    await assert.rejects(draw({}), failsWith('PROTOCOL', /no image/))
    await assert.rejects(draw({}), failsWith('PROTOCOL', /empty/))
  })
})

describe('references', () => {
  test('vibe images are encoded first', async () => {
    const { draw, calls } = await setup({ referenceStrength: 0.4 })
    await draw({ images: [file(PNG), file(picture(8, 8, 'jpeg'), 'image/jpeg')] }, 'nai-diffusion-4-full')
    assert.deepEqual(
      calls.map((call) => call.path),
      ['/ai/encode-vibe', '/ai/encode-vibe', '/ai/generate-image']
    )
    assert.equal(calls[0]!.body.image, PNG.toString('base64'))
    assert.deepEqual(probeImageDimensions(Buffer.from(calls[1]!.body.image, 'base64'))?.width, 8)
    const { parameters } = calls[2]!.body
    assert.deepEqual(parameters.reference_image_multiple, Array(2).fill(Buffer.from('vibe').toString('base64')))
    assert.deepEqual(parameters.reference_strength_multiple, [0.4, 0.4])
  })

  test('character images are fitted to an official canvas', async () => {
    const { draw, calls } = await setup({ referenceMode: 'character' })
    await draw({ images: [file(picture(20, 40))] })
    const { parameters } = calls[0]!.body
    const png = Buffer.from(parameters.director_reference_images[0], 'base64')
    const { width, height } = probeImageDimensions(png)!
    assert.deepEqual([width, height], [1024, 1536])
    const pixels = PhotonImage.new_from_byteslice(png).get_raw_pixels()
    const pixel = (x: number, y: number) => [...pixels.subarray((y * 1024 + x) * 4, (y * 1024 + x) * 4 + 4)]
    assert.deepEqual(pixel(0, 768), [0, 0, 0, 255])
    assert.deepEqual(pixel(512, 768), [255, 255, 255, 255])
  })

  test('unsupported references fail before any request', async () => {
    const { draw, calls } = await setup()
    await assert.rejects(draw({ images: [file(PNG)] }, 'nai-diffusion-5-full'), failsWith('UNSUPPORTED', /vibe/))
    await assert.rejects(draw({ images: [file(PNG), file(Buffer.from('junk'))] }), failsWith('UNSUPPORTED'))
    await assert.rejects(
      draw({ images: [file(PNG)], providerOptions: { novelai: { referenceMode: 'off' } } }),
      failsWith('UNSUPPORTED', /turned off/)
    )
    assert.equal(calls.length, 0)
  })

  test('reference URLs are fetched without the API key', async () => {
    const { draw, calls, baseURL } = await setup({}, (call) => ({
      body: call.path === '/ref.png' ? PNG : call.path === '/ai/encode-vibe' ? 'vibe' : PNG
    }))
    await draw({ images: [{ type: 'file', mediaType: 'image/png', data: { type: 'url', url: `${baseURL}/ref.png` } }] })
    assert.equal(calls[0]!.path, '/ref.png')
    assert.equal(calls[0]!.key, '')
  })
})

describe('vibe cache', () => {
  const encodes = (calls: Call[]) => calls.filter((call) => call.path === '/ai/encode-vibe').length
  const images = [file(PNG)]

  test('survives a restart and is separate per model and image', async () => {
    const { draw, calls, ctx, baseURL } = await setup()
    await draw({ images: [file(PNG), file(PNG)] })
    await draw({ images })
    assert.equal(encodes(calls), 1)
    const vibe = Buffer.from('vibe').toString('base64')
    assert.deepEqual(calls.at(-1)!.body.parameters.reference_image_multiple, [vibe])
    await ctx.fiber.dispose()

    const restarted = await setup({ baseURL })
    await restarted.draw({ images })
    assert.equal(encodes(calls), 1)
    await restarted.draw({ images }, 'nai-diffusion-4-full')
    await restarted.draw({ images: [file(picture(5, 5))] })
    assert.equal(encodes(calls), 3)
  })

  test('concurrent calls share one encoding', async () => {
    const { draw, calls } = await setup()
    await Promise.all([draw({ images }), draw({ images }), draw({ images })])
    assert.equal(encodes(calls), 1)
  })

  test('failures are not cached, nor passed on to a waiting call', async () => {
    const replies: Reply[] = [{ status: 500, body: '' }, { body: '{"error":"no credits"}' }]
    const { draw, calls } = await setup({}, (call) =>
      call.path === '/ai/encode-vibe' ? (replies.shift() ?? { body: 'vibe' }) : { body: PNG }
    )
    const results = await Promise.allSettled([draw({ images }), draw({ images }), draw({ images })])
    assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected', 'rejected'])
    await draw({ images })
    assert.equal(encodes(calls), 3)
  })

  test('an unwritable directory does not lose the paid encoding', async () => {
    const { draw } = await setup()
    await writeFile(join(data, 'provider-novelai'), '')
    assert.equal((await draw({ images })).images.length, 1)
  })

  test('evicts the least recently used encodings', async () => {
    const { draw } = await setup()
    await draw({ images })
    const dir = join(data, 'provider-novelai', 'vibes')
    const [kept] = await readdir(dir)
    for (let i = 0; i < 500; i++) {
      await writeFile(join(dir, `${i}.vibe`), 'x')
      await utimes(join(dir, `${i}.vibe`), i + 1, i + 1)
    }
    await draw({ images: [file(picture(5, 5))] })
    const names = await readdir(dir)
    assert.equal(names.length, 500)
    assert.ok(
      names.includes(kept!) && !names.includes('0.vibe') && !names.includes('1.vibe') && names.includes('2.vibe')
    )
  })
})

describe('keys and errors', () => {
  test('a busy key hands over to the next', async () => {
    const { draw, calls, provider } = await setup({ apiKey: 'pst-one, pst-two' }, (call) =>
      call.key === 'pst-one' ? { status: 429, body: '{"message":"Concurrent generation is locked"}' } : { body: PNG }
    )
    await draw({})
    assert.deepEqual(
      calls.map((call) => call.key),
      ['pst-one', 'pst-two']
    )
    assert.deepEqual(
      provider.keyStates!().map((state) => state.resting),
      [true, false]
    )
  })

  test.each([
    [400, 'PROTOCOL', false],
    [401, 'AUTH', false],
    [402, 'QUOTA_EXHAUSTED', false],
    [403, 'AUTH', false],
    [429, 'RATE_LIMIT', false],
    [500, 'TRANSPORT', true],
    [504, 'TIMEOUT', false]
  ])('HTTP %d is %s', async (status, code, retryable) => {
    const { draw } = await setup({}, () => ({ status, body: '{"message":"upstream says"}' }))
    await assert.rejects(draw({}), (error) => {
      failsWith(code, /upstream says/)(error)
      assert.equal((error as ModelError).failure.retryable, retryable)
      assert.equal((error as ModelError).failure.providerStatus, status)
      return true
    })
  })

  test('a missing key is reported when drawing', async () => {
    const { draw } = await setup({ apiKey: '' })
    await assert.rejects(draw({}), failsWith('AUTH', /No NovelAI API key/))
  })

  test('probe rejects a bad key and tolerates relays without the account endpoint', async () => {
    const { provider, baseURL, calls } = await setup({}, (call) =>
      call.key === 'bad' ? { status: 401, body: '{}' } : { status: 404, body: '' }
    )
    assert.equal((await provider.probe!({ baseURL, apiKey: 'good' })).length, 7)
    assert.equal(calls[0]!.path, '/user/subscription')
    await assert.rejects(provider.probe!({ baseURL, apiKey: 'good, bad' }), failsWith('AUTH'))
  })
})

test('only draw models are listed, under the configured id', async () => {
  const { provider } = await setup({ id: 'nai-second', displayName: 'Second' })
  assert.equal(provider.name, 'Second')
  assert.equal((await provider.list!('draw')).length, 7)
  assert.deepEqual(await provider.list!('chat'), [])
  assert.equal(provider.chat, undefined)
  assert.throws(() => provider.draw!('unknown' as never), failsWith('NO_MODEL'))
})

test('sizes and positions', () => {
  assert.deepEqual(resolveSize('2:3'), { width: 832, height: 1216 })
  assert.deepEqual(resolveSize('1000x1000'), { width: 1024, height: 1024 })
  assert.deepEqual(resolveSize('10x10'), { width: 64, height: 64 })
  for (const size of ['2048x2048', '4096x1024', '1800x1790', '99999x1']) {
    const { width, height } = resolveSize(size)
    assert.ok(width % 64 === 0 && height % 64 === 0 && Math.max(width, height) <= 2048 && width * height <= 3_211_264)
  }
  assert.throws(() => resolveSize('huge'), failsWith('UNSUPPORTED'))
  assert.deepEqual(parsePosition('a1'), { x: 0.1, y: 0.1 })
  assert.deepEqual(parsePosition('0.25, 0.7'), { x: 0.25, y: 0.7 })
  assert.throws(() => parsePosition('F9'), failsWith('UNSUPPORTED'))
})
