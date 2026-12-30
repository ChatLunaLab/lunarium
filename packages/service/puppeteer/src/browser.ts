import { type ChildProcess, execFile, execFileSync } from 'node:child_process'
import { access, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { promisify } from 'node:util'
import puppeteer, { type Browser, type BrowserContext, type BrowserContextOptions, type Page } from 'puppeteer-core'
import { type Context, Service } from 'cordis'
import type { Http } from '@cordisjs/http'
import { loggerOf } from '@chatluna/utils'
import { type Config, connectionOptions } from './config'

const execFileAsync = promisify(execFile)
const FINDER_SCRIPT = 'const { default: find } = await import(process.argv[1]); process.stdout.write(find())'
let cachedExecutable: string | undefined

const CLOSE_TIMEOUT_MS = 5000
const FORCE_EXIT_WAIT_MS = 2000
const HEALTH_PROBE_TIMEOUT_MS = 5000

const activeProcesses = new Set<ChildProcess>()
const pendingDisposals = new Set<Promise<void>>()
let exitHookRegistered = false

function ensureExitHook() {
  if (exitHookRegistered) return
  exitHookRegistered = true
  process.once('exit', () => {
    for (const proc of activeProcesses) {
      forceKillProcess(proc)
    }
    activeProcesses.clear()
  })
}

function trackProcess(proc: ChildProcess | null | undefined) {
  if (!proc) return
  ensureExitHook()
  activeProcesses.add(proc)
  proc.once('exit', () => {
    activeProcesses.delete(proc)
  })
}

function isProcessAlive(proc: ChildProcess | null | undefined): boolean {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null || !proc.pid) return false
  try {
    process.kill(proc.pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code !== 'ESRCH'
  }
}

function forceKillProcess(proc: ChildProcess | null | undefined) {
  if (!proc || !proc.pid || !isProcessAlive(proc)) return
  try {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
      } catch {
        proc.kill('SIGKILL')
      }
    } else {
      try {
        process.kill(-proc.pid, 'SIGKILL')
      } catch {
        proc.kill('SIGKILL')
      }
    }
  } catch {
    // Process may have exited concurrently.
  }
}

async function waitForProcessExit(proc: ChildProcess, timeoutMs: number) {
  if (!isProcessAlive(proc)) return
  await new Promise<void>((resolveExit) => {
    const timer = globalThis.setTimeout(() => {
      proc.off('exit', onExit)
      resolveExit()
    }, timeoutMs)
    timer.unref?.()
    const onExit = () => {
      globalThis.clearTimeout(timer)
      resolveExit()
    }
    proc.once('exit', onExit)
    if (!isProcessAlive(proc)) {
      proc.off('exit', onExit)
      onExit()
    }
  })
}

async function withTimeout<T>(task: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = globalThis.setTimeout(() => reject(new Error(message)), timeoutMs)
    timer.unref?.()
  })
  // Suppress late rejections from the losing task if the timeout wins.
  task.catch(() => {})
  try {
    return await Promise.race([task, timeout])
  } finally {
    if (timer !== undefined) globalThis.clearTimeout(timer)
  }
}

async function waitForPendingDisposals(signal: AbortSignal) {
  while (pendingDisposals.size > 0) {
    signal.throwIfAborted()
    const snapshot = [...pendingDisposals]
    await new Promise<void>((resolveWait, rejectWait) => {
      const onAbort = () => rejectWait(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      Promise.allSettled(snapshot).then(() => {
        signal.removeEventListener('abort', onAbort)
        resolveWait()
      })
    })
  }
}

interface Connection {
  browser: Browser
  proc: ChildProcess | null
  newPage: Browser['newPage']
  createContext: Browser['createBrowserContext']
  pages: Set<Page>
  contexts: Map<BrowserContext, () => Promise<void>>
}

export class BrowserSession {
  executable?: string
  private connection?: Connection
  private queue: Promise<unknown> = Promise.resolve()
  private readonly abort = new AbortController()
  private disposing?: Promise<void>

  constructor(
    private ctx: Context,
    private config: Config
  ) {}

  get browser(): Browser {
    if (!this.connection) throw new Error('Browser is idle; call puppeteer.page() to open it')
    return this.connection.browser
  }

  start() {
    return this.run(() => this.connect())
  }

  page() {
    return this.run(async () => {
      const connection = await this.connect()
      return this.trackPage(connection, await connection.newPage())
    })
  }

  stop() {
    return this.run(() => this.close())
  }

  restart() {
    return this.run(async () => {
      await this.close()
      await this.connect()
    })
  }

  health() {
    return this.run(async () => {
      const connection = this.connection
      if (connection) {
        try {
          if (
            connection.browser.connected &&
            (this.config.remote || !connection.proc || isProcessAlive(connection.proc))
          ) {
            await this.probe(connection.browser)
            return
          }
        } catch (error) {
          loggerOf(this.ctx).warn('Browser health check failed: %s', error)
        }
        await this.close()
        if (!this.config.enableReconnect) {
          throw new Error('Browser disconnected; automatic reconnect is disabled')
        }
      }
      await this.connect()
    })
  }

  abortPending(reason = new Error('Browser service disposed')) {
    if (!this.abort.signal.aborted) {
      this.abort.abort(reason)
    }
  }

  dispose() {
    if (this.disposing) return this.disposing
    this.abortPending()
    const task = (async () => {
      // Tear down any existing browser first so a stuck CDP call in `this.queue` cannot deadlock disposal.
      await this.close()
      await this.queue.catch(() => {})
      await this.close()
    })()
    this.disposing = task
    if (!this.config.remote) {
      pendingDisposals.add(task)
      task.finally(() => {
        pendingDisposals.delete(task)
      })
    }
    return task
  }

  private run<T>(callback: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => {
      this.abort.signal.throwIfAborted()
      return callback()
    })
    this.queue = result.catch(() => {})
    return result
  }

  private async probe(browser: Browser) {
    const timeoutMs =
      this.config.defaultTimeout > 0
        ? Math.min(this.config.defaultTimeout, HEALTH_PROBE_TIMEOUT_MS)
        : HEALTH_PROBE_TIMEOUT_MS
    await withTimeout(
      (async () => {
        if (typeof browser.target === 'function') {
          const target = browser.target()
          if (target && typeof target.createCDPSession === 'function') {
            const client = await target.createCDPSession()
            try {
              await client.send('Browser.getVersion')
            } finally {
              await client.detach().catch(() => {})
            }
            return
          }
        }
        await browser.version()
      })(),
      timeoutMs,
      'Browser health check timed out'
    )
  }

  private async connect(): Promise<Connection> {
    if (
      this.connection?.browser.connected &&
      (this.config.remote || !this.connection.proc || isProcessAlive(this.connection.proc))
    ) {
      return this.connection
    }
    if (this.connection && !this.config.enableReconnect)
      throw new Error('Browser disconnected; automatic reconnect is disabled')
    await this.close()
    for (let attempt = 1; ; attempt++) {
      this.abort.signal.throwIfAborted()
      try {
        if (!this.config.remote) {
          await waitForPendingDisposals(this.abort.signal)
          this.abort.signal.throwIfAborted()
        }
        const browser = this.config.remote
          ? await puppeteer.connect(connectionOptions(this.config))
          : await this.launch()
        const proc = !this.config.remote && typeof browser.process === 'function' ? browser.process() : null
        trackProcess(proc)
        if (this.abort.signal.aborted) {
          await this.teardownBrowser(browser, proc)
          this.abort.signal.throwIfAborted()
        }
        const connection: Connection = {
          browser,
          proc,
          newPage: browser.newPage.bind(browser),
          createContext: browser.createBrowserContext.bind(browser),
          pages: new Set(),
          contexts: new Map()
        }
        this.connection = connection
        // Factory adapters preserve raw browser callers without patching Page.close or counting targets.
        browser.newPage = () => this.page()
        browser.createBrowserContext = (options) => this.context(options)
        return connection
      } catch (error) {
        if (this.abort.signal.aborted || attempt >= this.config.maxReconnectRetries) throw error
        loggerOf(this.ctx).warn(
          'Browser connection failed, retrying (%d/%d): %s',
          attempt,
          this.config.maxReconnectRetries,
          error
        )
        await setTimeout(this.config.reconnectInterval, undefined, { signal: this.abort.signal })
      }
    }
  }

  private async launch() {
    const configured = this.config.executablePath
    const hasConfigured = Boolean(configured && (await pathExists(configured)))
    if (configured && !hasConfigured) loggerOf(this.ctx).warn('Browser executable not found; using discovery')
    this.executable = hasConfigured ? configured : await findExecutable(this.abort.signal)
    const args = [...this.config.args]
    const proxy = proxyAgentOf(this.ctx.get('std:http'))
    if (proxy && !args.some((arg) => arg.startsWith('--proxy-server'))) args.push(`--proxy-server=${proxy}`)
    const userDataDir = this.config.enableTempUserDataDir
      ? resolve(this.config.TempUserDataDir || join(tmpdir(), '.chatluna-puppeteer-userDataDir'))
      : undefined
    if (userDataDir) await mkdir(userDataDir, { recursive: true })
    // Link abort only for the launch phase so mid-launch disposal or failed startups kill the process immediately,
    // while already-running browsers still get a graceful close attempt before force-kill fallback.
    const launchAbort = new AbortController()
    const forwardAbort = () => launchAbort.abort(this.abort.signal.reason)
    if (this.abort.signal.aborted) {
      this.abort.signal.throwIfAborted()
    }
    this.abort.signal.addEventListener('abort', forwardAbort, { once: true })
    try {
      return await puppeteer.launch({
        executablePath: this.executable,
        headless: this.config.headless,
        args,
        userDataDir,
        defaultViewport: this.config.defaultViewport,
        acceptInsecureCerts: this.config.ignoreHTTPSErrors,
        signal: launchAbort.signal
      })
    } catch (error) {
      launchAbort.abort(error)
      throw error
    } finally {
      this.abort.signal.removeEventListener('abort', forwardAbort)
    }
  }

  private context(options?: BrowserContextOptions) {
    return this.run(async () => {
      const connection = await this.connect()
      const context = await connection.createContext(options)
      const close = context.close.bind(context)
      const newPage = context.newPage.bind(context)
      connection.contexts.set(context, close)
      context.newPage = () => this.run(async () => this.trackPage(connection, await newPage()))
      context.close = async () => {
        await close()
        connection.contexts.delete(context)
        if (!this.config.immediateClose || this.abort.signal.aborted) return
        await this.run(() => this.closeIfIdle(connection))
      }
      return context
    })
  }

  private trackPage(connection: Connection, page: Page) {
    connection.pages.add(page)
    page.once('close', () => {
      connection.pages.delete(page)
      if (!this.config.immediateClose || this.abort.signal.aborted) return
      this.run(() => this.closeIfIdle(connection)).catch((error) =>
        loggerOf(this.ctx).warn('Idle browser cleanup failed: %s', error)
      )
    })
    return page
  }

  private async closeIfIdle(connection: Connection) {
    if (
      !this.config.immediateClose ||
      this.connection !== connection ||
      connection.pages.size ||
      connection.contexts.size
    )
      return
    if (!connection.browser.connected) {
      await this.close()
      return
    }
    // A popup or an externally opened tab is not ours to retire.
    if ((await connection.browser.pages()).some((page) => page.url() !== 'about:blank')) return
    await this.close()
  }

  private async teardownBrowser(browser: Browser, proc: ChildProcess | null) {
    if (this.config.remote) {
      await browser.disconnect().catch(() => {})
      return
    }
    try {
      await withTimeout(browser.close(), CLOSE_TIMEOUT_MS, 'Browser close timed out')
    } catch (error) {
      loggerOf(this.ctx).warn('Browser graceful close failed, forcing termination: %s', error)
      await browser.disconnect().catch(() => {})
    }
    if (proc && isProcessAlive(proc)) {
      forceKillProcess(proc)
      await waitForProcessExit(proc, FORCE_EXIT_WAIT_MS)
    }
    if (proc && !isProcessAlive(proc)) {
      activeProcesses.delete(proc)
    }
  }

  private async close() {
    const connection = this.connection
    if (!connection) return
    this.connection = undefined
    if (!this.config.remote) {
      await this.teardownBrowser(connection.browser, connection.proc)
      return
    }
    try {
      if (!connection.browser.connected) return
      const results = await Promise.allSettled([
        ...[...connection.contexts.values()].map((close) => close()),
        ...[...connection.pages]
          .filter((page) => !connection.contexts.has(page.browserContext()))
          .map((page) => page.close())
      ])
      const errors = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
      if (errors.length) throw new AggregateError(errors, 'Failed to close owned browser resources')
    } finally {
      await connection.browser.disconnect()
    }
  }
}

function proxyAgentOf(http: Http | undefined): string | undefined {
  if (!http) return undefined
  if (typeof http[Service.resolveIntercept] === 'function') {
    const intercepted = http[Service.resolveIntercept]()?.proxyAgent
    if (intercepted) return intercepted
  }
  const rawConfig: unknown = Reflect.get(http, 'config')
  if (rawConfig && typeof rawConfig === 'object') {
    const value: unknown = Reflect.get(rawConfig, 'proxyAgent')
    if (typeof value === 'string') return value
  }
  return undefined
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function findExecutable(signal?: AbortSignal): Promise<string> {
  const termux = '/data/data/com.termux/files/usr/bin/chromium-browser'
  if (await pathExists(termux)) return termux
  if (cachedExecutable && (await pathExists(cachedExecutable))) return cachedExecutable
  const { stdout } = await execFileAsync(
    process.execPath,
    ['--input-type=module', '-e', FINDER_SCRIPT, import.meta.resolve('puppeteer-finder')],
    { signal, windowsHide: true, killSignal: 'SIGKILL' }
  )
  const executable = stdout.trim()
  if (!executable) throw new Error('no chrome installations found')
  cachedExecutable = executable
  return executable
}
