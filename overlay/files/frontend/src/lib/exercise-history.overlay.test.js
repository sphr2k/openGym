import { describe, it, expect, vi } from 'vitest'
import { exerciseHistory, HISTORY_SESSIONS, bestSetFor } from './exercise-history.js'
import { EXDB } from './exercises-data.js'
import { estimate1RM, e1rmSeries } from './onerm.ts'
import { lastEntryFor } from './history.ts'
import { nextPrescription } from './progression.ts'

const DAY = 86400000
const T0 = Date.UTC(2026, 0, 5, 10)
const iso = i => new Date(T0 + i * DAY).toISOString().slice(0, 10)

// One workout on day `i` with a single bench entry made of the given rows.
const session = (i, rows, extra = {}) => ({
  id: 'w' + i, d: iso(i), start: T0 + i * DAY, entries: [{ id: 'bench', target: { mode: 'reps' }, sets: rows, ...extra }],
})
const work = (w, r, done = true) => ({ w, r, done })
const warm = (w, r) => ({ w, r, done: true, phase: 'warmup' })

describe('what the fork adds to the exercise history', () => {
  // After a break of 26 weeks (#78) the best is the comeback's, and the all-time best stays in view.
  it('after a comeback the best is the phase best, and the all-time best is the reference', () => {
    const dated = (d, w) => ({ id: 'w' + d, d, start: Date.parse(d + 'T10:00:00'), entries: [{ id: 'bench', target: { mode: 'reps' }, sets: [work(w, 5)] }] })
    const S = { workouts: [dated('2024-12-01', 12), dated('2025-01-10', 14), dated('2025-12-18', 12), dated('2026-01-08', 13)] }
    const h = exerciseHistory(S, 'bench')
    expect(h.best).toBe(13)
    expect(h.comeback).toEqual({ since: '2025-12-18', value: 14, pct: 93 })
    // Without a break there is no line, and the history sheet's all-time view is off where the records are not per gym.
    expect(exerciseHistory({ workouts: [dated('2025-01-10', 14), dated('2025-02-01', 13)] }, 'bench').comeback).toBeNull()
    expect(exerciseHistory(S, 'bench', { perGym: false }).comeback).toBeNull()
  })


// The best and PR markers of a split exercise are per the gym it is done at now (#68); the chart
// keeps every session. perGym false is the history sheet's chosen place: that choice is the group.
describe('exercise history records follow the gym split (#68)', () => {
  const EX = '0160'
  const at = (id, d, gym, w) => ({
    id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), gym: { id: gym, name: gym },
    entries: [{ id: EX, sets: [{ w, r: 10, done: true }], target: { id: EX, sets: 1, reps: 10, weight: w } }],
  })
  const workouts = [at('a', '2026-10-05', 'a', 100), at('b', '2026-10-07', 'b', 80)]
  const split = { workouts, activeEquipId: 'b', exGym: { [EX]: { split: true, _ts: 1 } } }
  const whole = { ...split, exGym: {} }

  it('the best and its PR marker are the current gym\'s, not the best of all gyms', () => {
    const h = exerciseHistory(split, EX)
    expect(h.best).toBe(80)
    expect(h.prId).toBe('b')
    expect(h.points.map(p => p.y)).toEqual([100, 80])
    expect(exerciseHistory(whole, EX).best).toBe(100)
    expect(exerciseHistory(whole, EX).prId).toBe('a')
  })

  it('the estimated 1RM best follows the same place', () => {
    const h = exerciseHistory(split, EX)
    expect(h.e1rmBest).toBe(h.e1rmPoints.find(p => p.d === '2026-10-07').y)
    expect(h.e1rmBest).toBeLessThan(exerciseHistory(whole, EX).e1rmBest)
  })

  it('perGym false counts every session the sheet shows', () => {
    const h = exerciseHistory(split, EX, { perGym: false })
    expect(h.best).toBe(100)
    expect(h.prId).toBe('a')
  })

  it('bestSetFor (the Best set line) reads the current gym', () => {
    expect(bestSetFor(split, EX, 'reps').set.w).toBe(80)
    expect(bestSetFor(whole, EX, 'reps').set.w).toBe(100)
  })
})
})
