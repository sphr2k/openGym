import { nextAdaptiveSet } from './forecast-progression.ts'
import { describe, it, expect } from 'vitest'
import {
  readSession, sessionsFor, stallCount, nextPrescription, applyPrescription, plannedOf, planChanged,
  policyFor, defaultIncrement, weightIncrement, epley1RM, deloadTarget1RM,
  deloadFactorOf, DELOAD_FACTOR, POLICIES_FOR, DELOAD_AFTER, MAX_BW_SETS
} from './progression.ts'
import { entryExcluded } from './history.ts'
import { EXDB, isAssisted } from './exercises.ts'
import { makeSideSet } from './workout-model.ts'

// A plainly loaded lift: more weight is harder. The first match used to be `assisted chest dip`,
// whose stack takes weight off you and which therefore progresses downwards (issue #232) — these
// tests are about the ordinary direction, so the assistance machines are excluded by name here.
const LIFT = EXDB.find(e => e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp) && !['body weight', 'band', 'resistance band'].includes(e.eq) && !isAssisted(e.id)).id
const HEAVY = EXDB.find(e => e.bp === 'upper legs').id
const CARDIO = EXDB.find(e => e.bp === 'cardio').id

// Build a state whose history is a list of sessions given as [weight, ...repsPerSet].
// A rep count of null means "the set was never checked off".
const hist = (id, rows, target) => ({
  unit: 'kg',
  workouts: rows.map((row, i) => ({
    d: '2026-01-0' + (i + 1),
    entries: [{
      id,
      target: target || { sets: 3, reps: 5, weight: row[0] },
      sets: row.slice(1).map(r => (r === null ? { w: row[0], r: 0, done: false } : { w: row[0], r, done: true }))
    }]
  }))
})

// The same history with the plan each session was built from stamped on its entries, the way
// a session started since #275 saves them.
const stamped = (st, planned) => ({ ...st, workouts: st.workouts.map(w => ({ ...w, entries: w.entries.map(e => ({ ...e, planned })) })) })

describe('double progression with load forecast', () => {
  const cfg = { id: LIFT, mode: 'reps', prog: 'forecast', sets: 3, reps: 12, repsMin: 10, inc: 2.5 }
  const full = [52.5, 12, 12, 12]
  const plan = (rows, overrides = {}) => nextPrescription(hist(LIFT, rows), { ...cfg, ...overrides })

  it('only raises after two complete confirmations, starting at the bottom of the range', () => {
    expect(plan([full])).toMatchObject({ kind: 'hold', weight: 52.5, reps: 12 })
    expect(plan([full, [52.5, 12, 11, 11]])).toMatchObject({ kind: 'hold', weight: 52.5 })
    expect(plan([full, [52.5, 12, 12, null]])).toMatchObject({ kind: 'hold', weight: 52.5 })
    expect(plan([full, [...full, 6]])).toMatchObject({ kind: 'up', weight: 55, reps: 10 })
  })

  it('keeps the stronger reverse fly sets and advances the weakest by one rep', () => {
    const p = plan([[6, 18, 9, 11]])
    expect(p).toMatchObject({ kind: 'hold', weight: 6, reps: 10, rowReps: [18, 10, 11] })
    const rows = Array.from({ length: 3 }, () => ({ w: 6, r: 10, done: false }))
    expect(applyPrescription(rows, p).map(row => row.r)).toEqual([18, 10, 11])
  })

  it('keeps the lat pulldown load and adds one rep only to the weakest set', () => {
    const p = plan([[57, 15, 15, 15], [64, 13, 12, 7]], { inc: 7 })
    expect(p).toMatchObject({ kind: 'hold', weight: 64, rowWeights: [64, 64, 64], rowReps: [13, 12, 8] })
    const rows = Array.from({ length: 3 }, () => ({ w: 64, r: 10, done: false }))
    expect(applyPrescription(rows, p).map(row => [row.w, row.r])).toEqual([[64, 13], [64, 12], [64, 8]])
    const mixed = hist(LIFT, [[64, 13, 12, 7], [64, 12, 12, 10]])
    mixed.workouts[1].entries[0].sets[2].w = 57
    expect(nextPrescription(mixed, { ...cfg, inc: 7 })).toMatchObject({ rowWeights: [64, 64, 57] })
  })

  it('uses twelve as a check, and builds more reps when the next stack step needs them', () => {
    const p = plan([[64, 12, 12, 12], [64, 12, 12, 12]], { inc: 7 })
    expect(p).toMatchObject({ kind: 'hold', weight: 64, rowReps: [13, 12, 12] })
    expect(plan([[64, 15, 15, 15], [64, 15, 15, 15]], { inc: 7 })).toMatchObject({ kind: 'up', weight: 71, reps: 10 })
  })

  it('uses the weakest eligible planned set and subtracts the target RIR', () => {
    expect(plan([full, [52.5, 14, 14, 14]], { inc: 5 })).toMatchObject({ kind: 'hold', weight: 52.5 })
    expect(plan([full, full], { forecastRir: 1 })).toMatchObject({ kind: 'hold', weight: 52.5 })
    expect(plan([full, full], { inc: undefined })).toMatchObject({ kind: 'hold', weight: 52.5 })
    const rated = hist(LIFT, [full, full])
    rated.workouts.forEach(w => w.entries[0].sets.forEach(s => { s.rir = 1 }))
    expect(nextPrescription(rated, { ...cfg, forecastRir: 1 })).toMatchObject({ kind: 'up', weight: 55 })
  })

  it('keeps mixed loads out and treats high-rep progress as a manual trial', () => {
    const mixed = hist(LIFT, [full, full])
    mixed.workouts[1].entries[0].sets[0].w = 55
    expect(nextPrescription(mixed, cfg)).toMatchObject({ kind: 'hold', weight: 52.5, rowWeights: [55, 52.5, 52.5] })
    const legacy = hist(LIFT, [full, [...full, 6]])
    delete legacy.workouts[1].entries[0].target
    legacy.workouts[1].entries[0].sets[3].w = 60
    expect(nextPrescription(legacy, cfg)).toMatchObject({ kind: 'up', weight: 55 })
    const high = [52.5, 20, 20, 20]
    expect(plan([high, high], { reps: 20, repsMin: 16 })).toMatchObject({
      kind: 'hold', weight: 52.5, why: ['Rep target confirmed twice. You can try {0} {1} manually.', 55, 'kg']
    })
    expect(plan([[52.5, 16, 16, 16], full])).toMatchObject({ kind: 'hold', weight: 52.5 })
  })

  it('opens the first workout at the default lower bound', () => {
    const prescription = plan([], { reps: 9, repsMin: undefined })
    expect(prescription).toMatchObject({ kind: 'first', reps: 10 })
    expect(applyPrescription([{ w: 52.5, r: 9, done: false }], prescription)[0].r).toBe(10)
  })
})

describe('set-adaptive progression', () => {
  const state = { unit: 'kg' }
  const entry = rows => ({
    id: '2661',
    target: { mode: 'reps', sets: 3, reps: 10, inc: 7, forecastRir: 1 },
    planned: { sets: 3, reps: 12, repsMin: 10 },
    plan: { policy: 'forecast', kind: 'hold' },
    sets: rows.map(([w, r, done, rir]) => ({ w, r, done, rir })),
  })

  it('distinguishes a recorded zero from a missing rating', () => {
    expect(nextAdaptiveSet(state, entry([[84, 10, true], [84, 10, false]]))).toBeNull()
    expect(nextAdaptiveSet(state, entry([[84, 10, true, 0], [84, 10, false]])))
      .toMatchObject({ index: 1, weight: 77, reps: 10, rir: 0 })
    expect(nextAdaptiveSet(state, entry([[84, 10, true, 2], [84, 10, false]])))
      .toMatchObject({ index: 1, weight: 84, reps: 11, rir: 2 })
  })

  it('uses both ratings to adjust the third set when reserve drops at the same load', () => {
    const work = entry([[84, 10, true, 2], [84, 10, true, 0], [84, 10, false]])
    work.target.forecastRir = 0
    expect(nextAdaptiveSet(state, work)).toMatchObject({ index: 2, weight: 77, reps: 10 })
    work.sets[0].rir = 0
    expect(nextAdaptiveSet(state, work)).toMatchObject({ index: 2, weight: 84, reps: 10 })
  })
})
