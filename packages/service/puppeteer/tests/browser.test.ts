import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { describe, test, type TestContext } from 'vitest'
import { Context } from 'cordis'
import puppeteer, { type Browser, type LaunchOptions } from 'puppeteer-core'
import { BrowserSession, findExecutable } from '../src/browser'
import { Config } from '../src/config'
import * as plugin from '../src/index'

function makeConfig(overrides: Partial<Config> = {}): Config {
  return Config({
    executablePath: process.execPath,
    reconnectInterval: 20,
    maxReconnectRetries: 3,
    ...overrides
  })
}

function createFakePage() {
  const emitter = new EventEmitter()
  let closed = false
  return Object.assign(emitter, {
    setDefaultTimeout() {},
    async setContent() {},
    async evaluate() {},
    async waitForFunction() {
      return { async dispose() {} }
    },
    isClosed() {
      return closed
    },
    url() {
      return 'about:blank'
    },
    async close() {
      if (closed) return
      closed = true
      emitter.emit('close')
    }
  })
}

function createFakeBrowser(
  options: {
    proc?: ReturnType<typeof spawn> | null
    onClose?: () => Promise<void>
    onNewPage?: () => Promise<unknown>
    onProbe?: () => Promise<void>
    onVersion?: () => Promise<string>
  } = {}
) {
  let connected = true
  let disconnected = false
  let closeCalls = 0
  let probeCalls = 0
  const pages: ReturnType<typeof createFakePage>[] = []

  const browser = {
    get connected() {
      return connected
    },
    get closeCalls() {
      return closeCalls
    },
    get probeCalls() {
      return probeCalls
    },
    get disconnected() {
      return disconnected
    },
    setConnected(value: boolean) {
      connected = value
    },
    process() {
      return options.proc ?? null
    },
    target() {
      return {
        async createCDPSession() {
          return {
            async send(method: string) {
              assert.equal(method, 'Browser.getVersion')
              probeCalls++
              if (options.onProbe) await options.onProbe()
              return { product: 'Chrome/test' }
            },
            async detach() {}
          }
        }
      }
    },
    async version() {
      if (options.onVersion) return options.onVersion()
      return 'Chrome/test'
    },
    async pages() {
      return pages.filter((p) => !p.isClosed())
    },
    async newPage() {
      if (options.onNewPage) return options.onNewPage()
      const page = createFakePage()
      pages.push(page)
      return page
    },
    async createBrowserContext() {
      return {
        async newPage() {
          const page = createFakePage()
          pages.push(page)
          return page
        },
        async close() {}
      }
    },
    async close() {
      closeCalls++
      if (options.onClose) {
        await options.onClose()
      }
      connected = false
    },
    async disconnect() {
      disconnected = true
      connected = false
    }
  }
  return browser
}

function stubLaunch(t: TestContext, impl: (options?: LaunchOptions) => Promise<unknown>) {
  const original = puppeteer.launch
  puppeteer.launch = impl as typeof puppeteer.launch
  t.onTestFinished(() => {
    puppeteer.launch = original
  })
}

describe('BrowserSession lifecycle and leak prevention', () => {
  test('early fiber disposal immediately aborts failing launch retries and kills launch signal', async (t) => {
    let attempts = 0
    let launchAborted = false
    let releaseAttempt1!: () => void

    stubLaunch(t, (options) => {
      attempts++
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener(
          'abort',
          () => {
            launchAborted = true
            reject(options.signal?.reason ?? new Error('aborted'))
          },
          { once: true }
        )
        releaseAttempt1 = () => reject(new Error('launch failed'))
      })
    })

    const ctx = new Context()
    const fiber = ctx.use(plugin, {
      enablePuppeteer: true,
      immediateClose: false,
      executablePath: process.execPath,
      reconnectInterval: 200,
      maxReconnectRetries: 5
    })

    await new Promise((r) => setTimeout(r, 30))
    assert.equal(attempts, 1)
    await fiber.dispose()
    releaseAttempt1?.()

    assert.equal(launchAborted, true)
    assert.equal(attempts, 1)
  })

  test('failed launch attempt aborts its per-attempt signal immediately to kill lingering browser processes', async (t) => {
    const attemptSignals: AbortSignal[] = []
    stubLaunch(t, async (options) => {
      assert.ok(options?.signal)
      attemptSignals.push(options.signal)
      if (attemptSignals.length === 1) {
        throw new Error('startup timeout')
      }
      return createFakeBrowser() as unknown as Browser
    })

    const ctx = new Context()
    const session = new BrowserSession(ctx, makeConfig({ reconnectInterval: 10, maxReconnectRetries: 3 }))
    t.onTestFinished(() => session.dispose())

    await session.start()
    assert.equal(attemptSignals.length, 2)
    assert.equal(attemptSignals[0]!.aborted, true)
    assert.equal(attemptSignals[1]!.aborted, false)
  })

  test('unawaited disposal serializes subsequent local launches so rapid reloads never overlap browsers', async (t) => {
    let activeCount = 0
    let maxActive = 0
    let totalLaunches = 0

    stubLaunch(t, async () => {
      totalLaunches++
      activeCount++
      maxActive = Math.max(maxActive, activeCount)
      return createFakeBrowser({
        async onClose() {
          await new Promise((r) => setTimeout(r, 80))
          activeCount--
        }
      }) as unknown as Browser
    })

    const ctx = new Context()
    const s1 = new BrowserSession(ctx, makeConfig())
    await s1.start()
    assert.equal(activeCount, 1)

    // Dispose without awaiting (simulating plugin-loader disabling/reloading immediately).
    const disposing = s1.dispose()
    const s2 = new BrowserSession(ctx, makeConfig())
    await s2.start()
    await disposing
    await s2.dispose()

    assert.equal(totalLaunches, 2)
    assert.equal(maxActive, 1)
    assert.equal(activeCount, 0)
  })

  test('force-kills local child process when browser.close() fails or leaves the process alive', async (t) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: process.platform !== 'win32',
      stdio: 'ignore'
    })
    t.onTestFinished(() => {
      try {
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL')
        }
      } catch {
        // Already exited.
      }
    })

    stubLaunch(t, async () => {
      return createFakeBrowser({
        proc: child,
        async onClose() {
          // Simulate browser.close() swallowing failure without actually terminating the OS process.
        }
      }) as unknown as Browser
    })

    const ctx = new Context()
    const session = new BrowserSession(ctx, makeConfig())
    await session.start()
    assert.equal(child.exitCode, null)
    assert.equal(child.signalCode, null)

    await session.dispose()
    assert.ok(child.exitCode !== null || child.signalCode !== null, 'expected orphaned child process to be terminated')
  })

  test('dispose unblocks immediately when a queued operation is hung on the browser', async (t) => {
    let rejectNewPage!: (error: Error) => void
    const browser = createFakeBrowser({
      onNewPage() {
        return new Promise((_resolve, reject) => {
          rejectNewPage = reject
        })
      },
      async onClose() {
        rejectNewPage?.(new Error('Target closed'))
      }
    })

    stubLaunch(t, async () => browser as unknown as Browser)

    const ctx = new Context()
    const session = new BrowserSession(ctx, makeConfig())
    await session.start()

    const hungPage = session.page()
    await new Promise((r) => setTimeout(r, 20))

    await session.dispose()
    await assert.rejects(hungPage, /Target closed/)
    assert.equal(browser.closeCalls, 1)
  })

  test('health performs uncached CDP probes, recovers unhealthy browsers, and respects enableReconnect=false', async (t) => {
    let launches = 0
    let shouldFailProbe = false
    const browsers: ReturnType<typeof createFakeBrowser>[] = []

    stubLaunch(t, async () => {
      launches++
      const browser = createFakeBrowser({
        async onProbe() {
          if (shouldFailProbe) throw new Error('CDP unresponsive')
        }
      })
      browsers.push(browser)
      return browser as unknown as Browser
    })

    const ctx = new Context()
    const session = new BrowserSession(ctx, makeConfig({ enableReconnect: true }))
    t.onTestFinished(() => session.dispose())

    await session.start()
    await session.health()
    await session.health()
    assert.equal(launches, 1)
    assert.equal(browsers[0]!.probeCalls, 2)

    shouldFailProbe = true
    await session.health()
    assert.equal(launches, 2)
    assert.equal(browsers[0]!.closeCalls, 1)

    // When enableReconnect is false, health() must close the unhealthy browser and refuse to reconnect.
    const noReconnect = new BrowserSession(ctx, makeConfig({ enableReconnect: false }))
    t.onTestFinished(() => noReconnect.dispose())
    shouldFailProbe = false
    await noReconnect.start()
    assert.equal(launches, 3)

    shouldFailProbe = true
    await assert.rejects(noReconnect.health(), /automatic reconnect is disabled/)
    assert.equal(launches, 3)
    assert.equal(browsers[2]!.closeCalls, 1)
  })

  test('immediateClose cleans up cleanly even if the browser already disconnected before page close', async (t) => {
    const browser = createFakeBrowser()
    stubLaunch(t, async () => browser as unknown as Browser)

    const ctx = new Context()
    const session = new BrowserSession(ctx, makeConfig({ immediateClose: true }))
    t.onTestFinished(() => session.dispose())

    const page = await session.page()
    browser.setConnected(false)
    await page.close()
    await new Promise((r) => setTimeout(r, 30))

    assert.equal(browser.closeCalls, 1)
  })

  test('Service.init settles immediately while browser pre-warms in the background', async (t) => {
    let releaseLaunch!: () => void
    let markLaunchStarted!: () => void
    const launchStarted = new Promise<void>((resolve) => {
      markLaunchStarted = resolve
    })
    const browser = createFakeBrowser()
    stubLaunch(t, () => {
      markLaunchStarted()
      return new Promise((resolve) => {
        releaseLaunch = () => resolve(browser as unknown as Browser)
      })
    })

    const ctx = new Context()
    const fiber = ctx.use(plugin, {
      enablePuppeteer: true,
      immediateClose: false,
      executablePath: process.execPath
    })
    t.onTestFinished(() => fiber.dispose())

    const settled = await Promise.race([
      fiber.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 100))
    ])
    assert.equal(settled, true)

    await launchStarted
    const pagePromise = ctx.puppeteer.page()
    releaseLaunch()
    const page = await pagePromise
    await page.close()
  })

  test('findExecutable runs asynchronously without blocking the event loop and honors AbortSignal', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await assert.rejects(findExecutable(controller.signal))

    let ticks = 0
    const timer = setInterval(() => {
      ticks++
    }, 20)
    try {
      const start = performance.now()
      const executable = await findExecutable()
      const elapsed = performance.now() - start
      assert.ok(executable.length > 0)
      if (elapsed > 100) {
        assert.ok(ticks > 0, `expected event loop ticks during ${Math.round(elapsed)}ms discovery`)
      }
      // Second call uses the cached path immediately.
      const cachedStart = performance.now()
      assert.equal(await findExecutable(), executable)
      assert.ok(performance.now() - cachedStart < 100)
    } finally {
      clearInterval(timer)
    }
  }, 30_000)
})
