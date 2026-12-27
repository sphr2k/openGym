// @vitest-environment happy-dom
// A failed entry module behind Cloudflare Access: the page navigates once to get the login.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../index.html'), 'utf8')
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1])
const bootMarkup = html.match(/<div id="boot"[\s\S]*?<\/svg>\s*<\/div>/)[0]

let page
let added = []
const realAdd = window.addEventListener.bind(window)
beforeEach(() => {
  vi.useFakeTimers()
  added = []
  // Each test runs the script afresh; its listeners are taken off again afterwards.
  vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, opts) => { added.push([type, fn, opts]); realAdd(type, fn, opts) })
  document.body.innerHTML = bootMarkup + '<div id="root"></div>'
  page = { href: 'https://gym.test/?plan=1#today', replace: vi.fn() }
  for (const body of inline) new Function('location', body)(page)
})
afterEach(() => {
  for (const [type, fn, opts] of added) window.removeEventListener(type, fn, opts)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const boot = () => document.getElementById('boot')

describe('boot watchdog behind Access', () => {
  it('retries a failed entry module once and keeps manual recovery available', () => {
    const onError = added.find(([type]) => type === 'error')[1]
    const event = { target: { tagName: 'SCRIPT', type: 'module', src: 'https://gym.test/assets/index-B93PyrcZ.js' } }
    onError(event)
    expect(page.replace).toHaveBeenCalledWith(expect.stringMatching(/plan=1&gymRetry=\d+#today$/))
    page.href = page.replace.mock.calls[0][0]
    for (const body of inline) new Function('location', body)(page)
    added.filter(([type]) => type === 'error').at(-1)[1](event)
    expect(page.replace).toHaveBeenCalledTimes(1)
    boot().querySelector('button').click()
    expect(page.replace).toHaveBeenCalledTimes(2)
  })
})
