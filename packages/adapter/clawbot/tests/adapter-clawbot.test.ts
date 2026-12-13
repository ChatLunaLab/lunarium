import { test, type TestContext } from 'vitest'
import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from 'cordis'
import HTTP from '@cordisjs/plugin-http'
import { h, Satori, type Session } from '@satorijs/core'
import { isClawBot, ClawBot } from 'chatluna-plugin-adapter-clawbot'

/** One request the fake channel received. */
interface Call {
  path: string
  headers: IncomingMessage['headers']
  /** The body as JSON, when it was JSON. */
  json: any
  /** The body as sent, which is how an upload arrives. */
  raw: Buffer
}

interface Channel {
  baseUrl: string
  calls: Call[]
  /** Queue the next `getupdates` answers; an empty queue keeps the long poll waiting. */
  push(...answers: unknown[]): void
  /** Serve `data` from `/media`, sealed with `key` when the item advertises one. */
  serveMedia(data: Buffer, key?: Buffer): void
  close(): Promise<void>
}

const PLAIN_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

async function startChannel(): Promise<Channel> {
  const queued: unknown[] = []
  let media = Buffer.alloc(0)
  let mediaKey: Buffer | undefined
  let waiting: ServerResponse | undefined
  const calls: Call[] = []
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const raw = Buffer.concat(chunks)
      const path = request.url ?? ''
      const type = request.headers['content-type']
      calls.push({
        path,
        headers: request.headers,
        json: typeof type === 'string' && type.includes('json') ? JSON.parse(raw.toString('utf8')) : undefined,
        raw
      })
      if (path.startsWith('/ilink/bot/getupdates')) {
        const answer = queued.shift()
        // An empty queue holds the poll open, exactly like a channel with nothing to say.
        if (answer === undefined) {
          waiting = response
          return
        }
        return send(response, answer)
      }
      if (path === '/media') {
        // Sealed media, as the CDN serves it, under the key the item advertises.
        response.writeHead(200, { 'content-type': 'application/octet-stream' })
        response.end(mediaKey === undefined ? media : seal(mediaKey, media))
        return
      }
      if (path === '/plain') {
        response.writeHead(200, { 'content-type': 'application/octet-stream' })
        response.end(media)
        return
      }
      if (path.startsWith('/upload')) {
        response.writeHead(200, { 'x-encrypted-param': 'sealed-param' })
        response.end()
        return
      }
      if (path.startsWith('/ilink/bot/getuploadurl')) {
        return send(response, { ret: 0, upload_full_url: `${base}/upload?upload_param=upload-param` })
      }
      send(response, { ret: 0 })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address !== null && typeof address === 'object', 'the fake channel is listening')
  const base = `http://127.0.0.1:${address.port}`
  return {
    baseUrl: base,
    calls,
    push(...answers) {
      // A real channel answers the poll that is already waiting, not only the next one.
      for (const answer of answers) {
        if (waiting === undefined) {
          queued.push(answer)
          continue
        }
        const response = waiting
        waiting = undefined
        send(response, answer)
      }
    },
    serveMedia(data, key) {
      media = data
      mediaKey = key
    },
    close: async () => {
      waiting?.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}

function send(response: ServerResponse, value: unknown): void {
  // The real channel labels its JSON as raw bytes.
  response.writeHead(200, { 'content-type': 'application/octet-stream' })
  response.end(JSON.stringify(value))
}

interface Booted {
  ctx: Context
  bot: ClawBot
  channel: Channel
  sessions: Session[]
  /** The `CHATLUNA_DATA` root the adapter wrote its runtime state under. */
  store: string
  settle(): Promise<void>
}

async function boot(t: TestContext): Promise<Booted> {
  const store = useDataDir(t)
  const channel = await startChannel()
  t.onTestFinished(() => channel.close())
  const ctx = new Context()
  t.onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(HTTP)
  await ctx.plugin(Satori)
  const sessions: Session[] = []
  ctx.on('message', (session) => {
    sessions.push(session)
  })
  await ctx.plugin(ClawBot, {
    selfId: 'self-1',
    token: 'wx-token',
    baseUrl: channel.baseUrl,
    pollTimeout: 1,
    retryInterval: 0.02
  })
  const bot = ctx.bots.find((bot) => isClawBot(bot))
  assert.ok(bot !== undefined, 'the bot registered itself')
  // Starting is asynchronous: a fiber disposed while `start()` is in flight makes the framework
  // report to a context that is gone, so no test may end before the bot is online.
  await waitFor(() => bot.status === ONLINE)
  return { ctx, bot, channel, sessions, store, settle: () => sleep(20) }
}

/** `Universal.Status.ONLINE`; the enum is declared const, which this build cannot reference. */
const ONLINE = 1

/** `CHATLUNA_DATA` is where the adapter keeps its runtime state; every test gets its own. */
function useDataDir(t: TestContext): string {
  const data = mkdtempSync(join(tmpdir(), 'chatluna-clawbot-'))
  const previous = process.env['CHATLUNA_DATA']
  const store = join(data, 'store')
  process.env['CHATLUNA_DATA'] = store
  t.onTestFinished(() => {
    if (previous === undefined) delete process.env['CHATLUNA_DATA']
    else process.env['CHATLUNA_DATA'] = previous
    rmSync(data, { recursive: true, force: true })
  })
  return store
}

function textMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ret: 0,
    get_updates_buf: 'cursor-1',
    msgs: [
      {
        seq: 7,
        // A uint64 sent as a JSON number: reading it as a number would round it.
        message_id: 7300000000000000000,
        from_user_id: 'u-1',
        message_type: 1,
        message_state: 2,
        create_time_ms: 1_760_000_000_000,
        context_token: 'ctx-1',
        item_list: [{ type: 1, text_item: { text: '你好' } }],
        ...overrides
      }
    ]
  }
}

function seal(key: Buffer, data: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', key, null)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

function unseal(key: Buffer, data: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', key, null)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

function last(channel: Channel, suffix: string): Call {
  const call = channel.calls.filter((item) => item.path.startsWith(suffix)).at(-1)
  assert.ok(call !== undefined, `the channel received ${suffix}`)
  return call
}

test('clawbot: an inbound message becomes a direct session', async (t) => {
  const { channel, sessions } = await boot(t)
  // A successful poll may carry neither `ret` nor `errcode`, and a direct message may carry an empty group id and no kind.
  channel.push({ ...textMessage({ group_id: '', message_type: undefined }), ret: undefined })
  await waitFor(() => sessions.length > 0)
  const [session] = sessions
  assert.equal(session.content, '你好')
  assert.equal(session.isDirect, true)
  assert.equal(session.channelId, 'u-1')
  assert.equal(session.userId, 'u-1')
  assert.equal(session.timestamp, 1_760_000_000_000)
  // The message id came from the sequence, because the uint64 above does not survive JSON.
  assert.equal(session.messageId, 'clawbot-7')
})

test('clawbot: media, transcripts and the payloads the channel does not carry', async (t) => {
  const { channel, sessions } = await boot(t)
  const key = randomBytes(16)
  channel.serveMedia(PLAIN_PNG, key)
  channel.push({
    ret: 0,
    msgs: [
      {
        seq: 1,
        from_user_id: 'u-1',
        message_type: 1,
        message_state: 2,
        context_token: 'ctx-1',
        item_list: [
          { type: 2, image_item: { aeskey: key.toString('hex'), media: { full_url: `${channel.baseUrl}/media` } } },
          { type: 3, voice_item: { text: '语音转写' } },
          { type: 4, file_item: { media: { full_url: `${channel.baseUrl}/plain` }, file_name: '报表.xlsx' } },
          { type: 1, text_item: { text: '结束' }, ref_msg: { svr_id: '9001', title: '上一条' } }
        ]
      }
    ]
  })
  await waitFor(() => sessions.length > 0)
  const elements = sessions[0].event.message?.elements ?? []
  // The media really was fetched, sealed as the channel serves it.
  assert.ok(
    channel.calls.some((call) => call.path.startsWith('/media')),
    'the encrypted image was downloaded'
  )
  assert.deepEqual(
    elements.map((element) => element.type),
    ['img', 'text', 'file', 'quote', 'text']
  )
  const image = String(elements[0].attrs['src'])
  assert.ok(image.startsWith('data:image/png;base64,'), `the image is inlined: ${image.slice(0, 24)}`)
  assert.deepEqual(Buffer.from(image.slice('data:image/png;base64,'.length), 'base64'), PLAIN_PNG)
  assert.equal(elements[1].attrs['content'], '语音转写')
  assert.equal(elements[2].attrs['filename'], '报表.xlsx')
  assert.equal(elements[3].attrs['id'], '9001')

  // A group message and a message still being generated are not this bot's conversation.
  channel.push({
    ret: 0,
    msgs: [
      {
        seq: 2,
        group_id: 'g-1',
        from_user_id: 'u-1',
        message_type: 1,
        item_list: [{ type: 1, text_item: { text: '群消息' } }]
      },
      {
        seq: 3,
        from_user_id: 'u-1',
        message_type: 1,
        message_state: 1,
        item_list: [{ type: 1, text_item: { text: '还在生成' } }]
      }
    ]
  })
  await sleep(50)
  assert.equal(sessions.length, 1)
})

test('clawbot: a reply carries one item, the context token and the channel headers', async (t) => {
  const { bot, channel, sessions } = await boot(t)
  channel.push(textMessage())
  await waitFor(() => sessions.length > 0)
  const [id] = await bot.sendPrivateMessage('u-1', '收到')
  const call = last(channel, '/ilink/bot/sendmessage')
  assert.equal(call.headers['authorization'], 'Bearer wx-token')
  assert.equal(call.headers['ilink-app-id'], 'bot')
  assert.match(Buffer.from(String(call.headers['x-wechat-uin']), 'base64').toString('utf8'), /^\d+$/)
  assert.equal(call.json.base_info.bot_agent, 'ChatLuna')
  assert.deepEqual(call.json.msg.item_list, [{ type: 1, text_item: { text: '收到' } }])
  assert.equal(call.json.msg.context_token, 'ctx-1')
  assert.equal(call.json.msg.to_user_id, 'u-1')
  assert.equal(call.json.msg.from_user_id, '')
  assert.equal(call.json.msg.message_type, 2)
  assert.equal(call.json.msg.message_state, 2)
  assert.equal(call.json.msg.client_id, id)
})

test('clawbot: a rendered <message> goes out as its text', async (t) => {
  const { bot, channel, sessions } = await boot(t)
  channel.push(textMessage())
  await waitFor(() => sessions.length > 0)
  // The chat renderer sends each parsed <message> element as it is, next to a quote the channel cannot show.
  const ids = await bot.sendPrivateMessage('u-1', [h('quote', { id: 'm' }), h('message', {}, ['什么', h('b', '指令')])])
  assert.equal(ids.length, 1)
  assert.deepEqual(last(channel, '/ilink/bot/sendmessage').json.msg.item_list, [
    { type: 1, text_item: { text: '什么指令' } }
  ])
})

test('clawbot: an image is sealed with a fresh key and referenced by the upload param', async (t) => {
  const { bot, channel, sessions } = await boot(t)
  channel.push(textMessage())
  await waitFor(() => sessions.length > 0)
  await bot.sendPrivateMessage('u-1', h('img', { src: `data:image/png;base64,${PLAIN_PNG.toString('base64')}` }))

  const prepared = last(channel, '/ilink/bot/getuploadurl')
  assert.equal(prepared.json.media_type, 1)
  assert.equal(prepared.json.rawsize, PLAIN_PNG.length)
  // The sealed copy carries a whole PKCS#7 block on top of the plaintext.
  assert.equal(prepared.json.filesize, Math.ceil((PLAIN_PNG.length + 1) / 16) * 16)
  assert.equal(prepared.json.no_need_thumb, true)
  assert.match(prepared.json.aeskey, /^[0-9a-f]{32}$/)

  const uploaded = last(channel, '/upload')
  assert.equal(uploaded.headers['content-type'], 'application/octet-stream')
  assert.deepEqual(unseal(Buffer.from(prepared.json.aeskey, 'hex'), uploaded.raw), PLAIN_PNG)

  const sent = last(channel, '/ilink/bot/sendmessage')
  assert.deepEqual(sent.json.msg.item_list, [
    {
      type: 2,
      image_item: {
        // The key travels as the base64 of its 32 hex characters, not of the 16 raw bytes.
        media: {
          encrypt_query_param: 'sealed-param',
          aes_key: Buffer.from(prepared.json.aeskey).toString('base64'),
          encrypt_type: 1
        },
        mid_size: prepared.json.filesize
      }
    }
  ])
})

test('clawbot: sending before that person messages the bot is refused', async (t) => {
  const { bot } = await boot(t)
  await assert.rejects(() => bot.sendPrivateMessage('u-9', '在吗'), /还没有给机器人发过消息/)
})

test('clawbot: a dead token takes the bot offline with the reason the card acts on', async (t) => {
  const { bot, channel, store } = await boot(t)
  // One good poll first, so there is a cursor worth keeping; then the channel says the token is dead.
  channel.push(textMessage())
  channel.push({ errcode: -14, errmsg: 'session expired' })
  await waitFor(() => bot.error !== undefined)
  assert.equal(bot.status, 0)
  assert.equal(Reflect.get(bot.error, 'reason'), 'login-expired')
  // The loop stopped instead of retrying a token that cannot come back.
  const polls = channel.calls.filter((call) => call.path.startsWith('/ilink/bot/getupdates')).length
  await sleep(50)
  assert.equal(channel.calls.filter((call) => call.path.startsWith('/ilink/bot/getupdates')).length, polls)
  const state = readFileSync(join(store, 'adapter-clawbot', 'self-1', 'state.json'), 'utf8')
  assert.equal(JSON.parse(state).cursor, 'cursor-1')
})

test('clawbot: the cursor and the context token survive a restart', async (t) => {
  const store = useDataDir(t)
  const channel = await startChannel()
  t.onTestFinished(() => channel.close())
  const config = { selfId: 'self-1', token: 'wx-token', baseUrl: channel.baseUrl, pollTimeout: 1, retryInterval: 0.02 }
  const first = new Context()
  t.onTestFinished(() => first.fiber.dispose())
  await first.plugin(HTTP)
  await first.plugin(Satori)
  await first.plugin(ClawBot, config)
  const bot = first.bots.find((bot) => isClawBot(bot))
  assert.ok(bot !== undefined, 'the first bot registered itself')
  channel.push(textMessage())
  await waitFor(() => bot.contextToken('u-1') === 'ctx-1')
  await first.fiber.dispose()

  const second = new Context()
  t.onTestFinished(() => second.fiber.dispose())
  await second.plugin(HTTP)
  await second.plugin(Satori)
  await second.plugin(ClawBot, config)
  const resumed = second.bots.find((bot) => isClawBot(bot))
  assert.ok(resumed !== undefined, 'the second bot registered itself')
  assert.equal(resumed.cursor, 'cursor-1')
  assert.equal(resumed.contextToken('u-1'), 'ctx-1')
  assert.match(readFileSync(join(store, 'adapter-clawbot', 'self-1', 'state.json'), 'utf8'), /cursor-1/)
  await waitFor(() => resumed.status === ONLINE)
})

async function waitFor(condition: () => boolean, timeout = 3_000): Promise<void> {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeout) throw new Error('waited for a condition that never held')
    await sleep(5)
  }
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
