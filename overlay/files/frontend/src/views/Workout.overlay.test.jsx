// @vitest-environment happy-dom
// What this fork adds to the workout screen (components/WorkoutExtras.jsx), in the real one.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const BENCH = '0025'

let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); root = container = null })

const open = (w, r) => ({ w, r, done: false })
const done = (w, r) => ({ w, r, done: true })
const session = (d, ...sets) => ({ id: d, d, start: Date.parse(d + 'T18:00:00'), name: 'Push', entries: [{ id: BENCH, target: { mode: 'reps', sets: sets.length, reps: 8 }, sets }] })

function mount({ entry, entries = [{ id: BENCH, target: { mode: 'reps', sets: 1, reps: 8 }, sets: [open(60, 8)], ...entry }], ...patch } = {}) {
  const S = { ...clone(DEF), unit: 'kg', workouts: [], ...patch }
  S.active = { id: 'a', d: '2026-08-29', start: Date.now(), routineId: null, name: 'Push', bw: null, cur: 0, workoutView: 'list', entries }
  useStore.setState({ S, user: null })
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const $ = selector => container.querySelector(selector)
const texts = selector => [...container.querySelectorAll(selector)].map(el => el.textContent)
const click = el => act(async () => { el.click() })
const sets = () => useStore.getState().S.active.entries[0].sets
const tick = i => click(container.querySelectorAll('.setrow .chk')[i])

describe('best set and last time', () => {
  const workouts = [session('2026-08-10', done(80, 5)), session('2026-08-21', done(75, 12)), session('2026-08-26', done(55, 8), done(55, 7))]

  it('the pill switches between the heaviest set and the best estimated 10RM', async () => {
    mount({ workouts })
    expect($('.wk-best-set').textContent).toBe('Best: 80×5')
    await click($('.wk-best-set'))
    expect($('.wk-best-set').textContent).toBe('≈ 10RM 78.8 kg · 75×12')
    await click($('.wk-best-set'))
    expect($('.wk-best-set').textContent).toBe('Best: 80×5')
  })

  it('reads the recorded weight and reps of a hard set', async () => {
    mount({ workouts: [session('2026-08-10', { ...done(14, 7), rir: 0 })] })
    await click($('.wk-best-set'))
    expect($('.wk-best-set').textContent).toBe('≈ 10RM 13 kg · 14×7')
  })

  it('each set shows its own last time, and the rest goes on one line', () => {
    mount({ workouts })
    expect(texts('.wk-set-meta .refline')).toEqual(['55×8'])
    expect($('.wk-set-meta .refline').getAttribute('aria-label')).toMatch(/^Last time \(3 days ago, .+2026\): 55×8\. Show your best set instead$/)
    expect($('.wk-extra-ref').textContent).toBe('More sets last time: 55×7')
  })
})

describe('RIR 0 as the default and the estimated 10RM of a set', () => {
  it('shows the proposal and stores it with the tick', async () => {
    mount({ effort: 'rir', defaultRir: true })
    expect($('.wk-tenrm-info').textContent).toContain('≈ 10RM 57 kg')
    expect($('.effcell-stp .val').textContent).toBe('0')
    expect(sets()[0].rir).toBeUndefined()
    await tick(0)
    expect(sets()[0]).toMatchObject({ done: true, rir: 0 })
  })

  it('stores nothing with the default switched off', async () => {
    mount({ effort: 'rir' })
    await tick(0)
    expect(sets()[0].done).toBe(true)
    expect(sets()[0].rir).toBeUndefined()
  })

  it('marks an extrapolated estimate and explains it', async () => {
    mount({ entry: { sets: [open(60, 8), open(60, 18)] } })
    const [normal, extrapolated] = container.querySelectorAll('.wk-tenrm-info')
    expect(normal.classList.contains('extrapolated')).toBe(false)
    expect(extrapolated.getAttribute('aria-label')).toContain('Extrapolated')
    await click(extrapolated)
    expect(useUI.getState().sheets).toHaveLength(1)
  })
})

describe('set-adaptive progression', () => {
  const row = (...rows) => ({
    id: '2661', target: { mode: 'reps', sets: 3, reps: 10, weight: 84, inc: 7, forecastRir: 1 },
    planned: { sets: 3, reps: 12, repsMin: 10 }, plan: { policy: 'forecast', kind: 'hold', why: ['Same weight, aim for {0} reps this time.', 10] },
    sets: rows,
  })
  const advice = () => $('button[aria-label*="Apply suggestion"]')

  it('suggests the next set from the last rating, one tap to take it', async () => {
    mount({ effort: 'rir', entries: [row({ ...done(84, 10), rir: 2 }, open(84, 10), open(84, 10))] })
    expect($('.planline, .progline')).toBeNull()
    expect(advice().getAttribute('aria-label')).toMatch(/RIR 2.*84 kg.*11/)
    await click(advice())
    expect(sets().map(s => [s.w, s.r, s.done])).toEqual([[84, 10, true], [84, 11, false], [84, 10, false]])
    expect(advice()).toBeNull()
  })

  it('reads the visible RIR default of a ticked set', async () => {
    mount({ effort: 'rir', defaultRir: true, entries: [row(open(84, 10), open(84, 10), open(84, 10))] })
    expect(advice()).toBeNull()
    await tick(0)
    expect(advice().getAttribute('aria-label')).toMatch(/RIR 0.*77 kg.*10/)
  })
})

describe('the end of the workout', () => {
  const two = () => [BENCH, '0160'].map(id => ({ id, target: { mode: 'reps', sets: 1, reps: 8 }, sets: [open(60, 8)] }))
  const named = name => $(`button[aria-label="${name}"]`)

  it('moves the current exercise', async () => {
    mount({ wc: { exerciseButtons: true }, entries: two() })
    expect(named('Move earlier').disabled).toBe(true)
    await click(named('Move later'))
    expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual(['0160', BENCH])
  })

  it('offers Finish only once every set is done', () => {
    mount({ entries: two() })
    expect(texts('.btn.primary')).not.toContain('Finish workout')
    act(() => root.unmount()); container.remove()
    mount({ entries: two().map(e => ({ ...e, sets: [done(60, 8)] })) })
    expect(texts('.btn.primary')).toContain('Finish workout')
  })
})
