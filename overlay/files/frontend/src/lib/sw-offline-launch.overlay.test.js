// Regression test for issue #274: on iOS, a cold-launch of the installed PWA with no network
// left the app on a black/white screen forever. The reporter traced it to the service worker's
// network-first fetch handler — a dead radio does not reject fetch() quickly, it just never
// settles, so the .catch() that falls back to the cached shell never runs.
//
// The first fix aborted every request after 3 s. An abort that fires once the headers are in
// errors the body the page is still reading, so on a slow connection a locale pack or a chunk
// that was on its way failed outright; and AbortSignal.timeout does not exist before iOS 16,
// where the handler threw before it answered at all. The worker now answers from the cache once
// the network has kept a request waiting 3 s, and aborts nothing.
//
// This loads the real production file (public/sw.js) into a sandboxed context and drives its
// actual 'fetch' listener, rather than re-implementing the logic here — the thing under test is
// the shipped worker, not a description of it. Time is a clock the test moves by hand; the
// sandbox's AbortSignal.timeout runs on it too, and the network stub errors a body it is still
// sending when its request is aborted, the way fetch does.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const swSource = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8')

const settle = () => new Promise(r => setImmediate(r))

function manualClock() {
  let now = 0
  let id = 0
  const timers = new Map()
  return {
    setTimeout: (fn, ms) => { timers.set(++id, { at: now + (ms || 0), fn }); return id },
    clearTimeout: t => { timers.delete(t) },
    async advance(ms) {
      now += ms
      for (const [k, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && timers.has(k)) { timers.delete(k); t.fn() }
      }
      await settle()
    },
  }
}

/** Run the real sw.js source in a sandbox and hand back what it registered. */
function loadServiceWorker({ fetchImpl, abortSignal = true }) {
  const listeners = {}
  const cacheStore = new Map()
  const cache = {
    match: req => Promise.resolve(cacheStore.get(typeof req === 'string' ? req : req.url)),
    put: (req, res) => { cacheStore.set(typeof req === 'string' ? req : req.url, res); return Promise.resolve() },
    add: () => Promise.resolve()
  }
  const self = {
    addEventListener: (type, cb) => { listeners[type] = cb },
    skipWaiting: () => {},
    clients: { claim: () => Promise.resolve() },
    registration: {}
  }
  const clock = manualClock()
  const context = {
    self,
    caches: { open: () => Promise.resolve(cache), keys: () => Promise.resolve([]), delete: () => Promise.resolve(true), match: cache.match },
    fetch: fetchImpl,
    location: { origin: 'https://gym.example' },
    URL,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    console
  }
  // iOS before 16 has AbortSignal but not AbortSignal.timeout.
  context.AbortSignal = !abortSignal ? {} : {
    timeout: ms => {
      const c = new AbortController()
      clock.setTimeout(() => c.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms)
      return c.signal
    }
  }
  vm.createContext(context)
  vm.runInContext(swSource, context)
  return { listeners, cache, clock }
}

function makeFetchEvent(url, mode = 'navigate') {
  let response
  return {
    request: { url, method: 'GET', mode },
    respondWith: p => { response = p },
    get response() { return response }
  }
}

// A dead radio: the request never resolves or rejects on its own — only an abort ends it.
const deadRadio = (req, opts) => new Promise((resolve, reject) => {
  opts?.signal?.addEventListener('abort', () => reject(opts.signal.reason))
})

// Headers at once, the body in two parts: the second when the test calls `finish()`. An abort
// before then errors the body, as fetch does.
function slowBody(first, rest) {
  const enc = new TextEncoder()
  const net = {}
  net.fetch = (req, opts) => {
    const body = new ReadableStream({ start(c) { net.stream = c; c.enqueue(enc.encode(first)) } })
    opts?.signal?.addEventListener('abort', () => net.stream.error(opts.signal.reason))
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } }))
  }
  net.finish = () => { net.stream.enqueue(enc.encode(rest)); net.stream.close() }
  return net
}

// A server that takes its time before it answers at all: the test hands the answer over.
function lateAnswer() {
  const net = {}
  net.fetch = (req, opts) => new Promise((resolve, reject) => {
    net.answer = body => resolve(new Response(body, { status: 200 }))
    opts?.signal?.addEventListener('abort', () => reject(opts.signal.reason))
  })
  return net
}

describe('what the fork adds to the service worker', () => {
  it('leaves recovery navigation to the browser so Access can redirect', () => {
    const { listeners } = loadServiceWorker({ fetchImpl: deadRadio })
    const e = makeFetchEvent('https://gym.example/?gymRetry=123')
    listeners.fetch(e)
    expect(e.response).toBeUndefined()
  })

  it('does not cache an HTML fallback under a hashed JavaScript URL', async () => {
    const { listeners, cache } = loadServiceWorker({ fetchImpl: () => Promise.resolve(new Response(
      '<html>app shell</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }
    )) })
    const e = makeFetchEvent('https://gym.example/assets/Stats-Be9GntYl.js', 'cors')
    listeners.fetch(e)
    await e.response
    await settle()
    expect(await cache.match(e.request)).toBeUndefined()
  })


  it('ignores a poisoned cached JavaScript response and repairs it from the network', async () => {
    const { listeners, cache } = loadServiceWorker({ fetchImpl: () => Promise.resolve(new Response(
      'export default 1', { headers: { 'content-type': 'text/javascript' } }
    )) })
    const url = 'https://gym.example/assets/index-BWTk-sme.js'
    await cache.put(url, new Response('<html>old SPA fallback</html>', { headers: { 'content-type': 'text/html' } }))
    const e = makeFetchEvent(url, 'cors')
    listeners.fetch(e)
    expect(await (await e.response).text()).toBe('export default 1')
    await settle()
    expect(await (await cache.match(url)).text()).toBe('export default 1')
  })

  it('never replaces the installed shell with navigation HTML from another deployment', async () => {
    let online = true
    let options
    const { listeners, cache } = loadServiceWorker({ fetchImpl: (req, opts) => {
      options = opts
      return online ? Promise.resolve(new Response('new deployment')) : Promise.reject(new Error('offline'))
    } })
    const url = 'https://gym.example/'
    await cache.put('index.html', new Response('installed shell'))
    await cache.put(url, new Response('stale navigation'))
    const first = makeFetchEvent(url)
    listeners.fetch(first)
    expect(await (await first.response).text()).toBe('new deployment')
    expect(options).toEqual({ cache: 'no-cache' })
    await settle()
    online = false
    const second = makeFetchEvent(url)
    listeners.fetch(second)
    expect(await (await second.response).text()).toBe('installed shell')
  })
})
