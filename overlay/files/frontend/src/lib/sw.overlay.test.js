/* frontend/public/sw.js against a stand-in worker environment.
 *
 * The one thing the worker must never do is take the build that is already on the device away
 * without having a working one to put there: its cache is what a home-screen app reopened
 * without a network comes back from. So an install that did not get the shell fails, and the
 * previous build's cache is swept only once this build's shell is in its own. */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'

class FakeCache {
  constructor(name) { this.name = name; this.m = new Map() }
  async put(req, res) { this.m.set(String(req.url || req), res) }
  async add(u) { const r = await globalThis.fetch(u); if (!r.ok) throw new Error('add failed ' + u); this.m.set(String(u), r) }
  async match(req) { return this.m.get(String(req.url || req)) }
  keys() { return [...this.m.keys()] }
}
class FakeCaches {
  constructor() { this.c = new Map() }
  async open(n) { if (!this.c.has(n)) this.c.set(n, new FakeCache(n)); return this.c.get(n) }
  async keys() { return [...this.c.keys()] }
  async delete(n) { return this.c.delete(n) }
  async match(req) { for (const c of this.c.values()) { const hit = await c.match(req); if (hit) return hit } return undefined }
}

const CACHE = 'opengym-rt-__BUILD__'   // the placeholder the build rewrites (vite.config.js swStamp)
const handlers = {}
let skipWaiting = 0

// A fresh copy of the worker each time: it registers its listeners at import, so the module
// cache has to be stepped around with a query string.
async function loadSW() {
  for (const k of Object.keys(handlers)) delete handlers[k]
  skipWaiting = 0
  globalThis.self = {
    addEventListener: (type, fn) => { handlers[type] = fn },
    skipWaiting: () => { skipWaiting++ },
    clients: { claim: async () => {}, matchAll: async () => [], openWindow: async () => {} },
    registration: { getNotifications: async () => [], showNotification: async () => {}, pushManager: {} }
  }
  globalThis.location = { origin: 'https://gym.test' }
  globalThis.caches = new FakeCaches()
  await import('../../public/sw.js?load=' + Math.random())
}
// What waitUntil was handed is what the browser judges the install by, so it is awaited (and its
// rejection is the install failing).
const fire = async (type, ev = {}) => {
  const e = { ...ev, waitUntil: p => { e._done = p }, respondWith: p => { e._res = p } }
  handlers[type](e)
  if (e._done) await e._done
  return e
}
const previousBuild = async () => {
  const old = await globalThis.caches.open('opengym-rt-oldbuild')
  await old.put('index.html', { ok: true, body: 'the shell already on this device' })
  return old
}
const shellHtml = '<html><head><script src="./assets/index-new.js"></script></head></html>'

beforeEach(() => { delete globalThis.self })

describe('what the fork adds to the service worker', () => {
  it('a resumed page can request its old chunk while fresh navigations use the current shell', async () => {
    await loadSW()
    await (await globalThis.caches.open('opengym-rt-evenolder')).put('index.html', new Response('oldest'))
    const previous = await previousBuild()
    const chunk = 'https://gym.test/assets/Stats-abcdef12.js'
    await previous.put(chunk, new Response('old but still needed'))
    await (await globalThis.caches.open('opengym-rt-incomplete')).put(chunk, new Response('incomplete install'))
    await (await globalThis.caches.open(CACHE)).put('index.html', new Response('current shell'))

    await fire('activate')
    expect(await globalThis.caches.keys()).toEqual(['opengym-rt-oldbuild', CACHE])
    globalThis.fetch = async () => { throw new Error('offline') }
    const resume = await fire('fetch', { request: { url: chunk, method: 'GET', mode: 'cors' } })
    expect(await (await resume._res).text()).toBe('old but still needed')
    const fresh = await fire('fetch', { request: { url: 'https://gym.test/', method: 'GET', mode: 'navigate' } })
    expect(await (await fresh._res).text()).toBe('current shell')
  })
})
