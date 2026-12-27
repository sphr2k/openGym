import { describe, expect, it } from 'vitest'
import { recordBaseline, recordKindsOf, entryRecords, savedEntryRecords, recordHint, repRecordTable, repsRecordAt, repFactor, liveRecordsOn, recordHintsOn, recordSoundOn } from './set-records.js'
import { sessionPrs, isWeightPr } from './finish-workout.ts'
import { is1RMRecord } from './onerm.ts'

const BENCH = '0025'
const ASSISTED = '0017'
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const wo = (id, d, sets, exId = BENCH) => ({ id, d, start: Date.parse(d + 'T10:00:00'), entries: [{ id: exId, sets }] })
const S0 = (workouts, extra = {}) => ({ workouts, bodyweight: [], exWeights: {}, ...extra })

  it('extrapolated high-repetition sets cannot trigger a workout PR through weight fallback', () => {
    const history = S0([wo('a', '2026-10-01', [set(5, 10)])])
    const high = { id: BENCH, sets: [set(6, 21)] }
    expect(sessionPrs(history, [high]).prs).toEqual([])
  })

it('reads every workout for an exercise that is not split, ignoring a stored recordSince', () => {
  const old = wo('old', '2026-10-01', [set(120, 5)])
  const restart = wo('restart', '2026-11-01', [set(80, 5)])
  const current = wo('current', '2026-11-02', [set(85, 5)])
  const S = { ...S0([old, restart]), recordSince: restart.d }
  expect(recordBaseline(S, BENCH).weight).toBe(120)
  expect(repRecordTable(S, BENCH)[4].best).toEqual({ w: 120, r: 5, d: old.d })
  expect(savedEntryRecords(S, current, current.entries[0])[0]).not.toContain('weight')
  expect(savedEntryRecords(S, restart, restart.entries[0])[0]).toEqual([])
  expect(S.workouts).toEqual([old, restart])
})

// A split exercise (#68) keeps its numbers per gym: the trophy and the finish PR follow the place.
describe('records follow the gym split (#68)', () => {
  const SPLIT = { [BENCH]: { split: true, _ts: 1 } }
  const at = (id, d, gym, sets) => ({ id, d, start: Date.parse(d + 'T10:00:00'), gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' }, entries: [{ id: BENCH, sets }] })
  const gyms = { equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }] }
  // Gym A was heavier (100 kg); gym B's machine is lighter, so 90 kg there is a new record.
  const history = [at('a1', '2026-10-01', 'a', [set(90, 5)]), at('a2', '2026-10-05', 'a', [set(100, 5)]), at('b1', '2026-10-07', 'b', [set(80, 5)])]

  it('a split exercise sets a weight trophy at the new gym, a non-split one does not', () => {
    const split = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    expect(recordKindsOf(set(90, 5), recordBaseline(split, BENCH))).toContain('weight')
    expect(isWeightPr(split, BENCH, 90)).toBe(true)

    const plain = S0(history, { ...gyms, activeEquipId: 'b' })
    expect(recordKindsOf(set(90, 5), recordBaseline(plain, BENCH))).not.toContain('weight')
    expect(isWeightPr(plain, BENCH, 90)).toBe(false)
  })

  it('a split exercise is held against its own gym: a load beating gym B\'s best is a PR, equal is not', () => {
    const split = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    expect(isWeightPr(split, BENCH, 80)).toBe(false)
    expect(isWeightPr(split, BENCH, 85)).toBe(true)
  })

  it('a saved session keeps the trophies of the place it was done at, not the place of today', () => {
    const current = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    const a2 = history[1]
    // Against today's gym B there is nothing before a2 at all; against gym A's own history it is a record.
    expect(savedEntryRecords(current, a2, a2.entries[0])[0]).toContain('weight')
  })

  it('the rep-record table of a split exercise reads the current gym', () => {
    const split = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    expect(repRecordTable(split, BENCH)[4].best).toEqual({ w: 80, r: 5, d: '2026-10-07' })
    expect(repRecordTable(S0(history, { ...gyms, activeEquipId: 'b' }), BENCH)[4].best).toEqual({ w: 100, r: 5, d: '2026-10-05' })
  })
})

describe('1RM record follows the gym split (#68)', () => {
  it('is1RMRecord reads the exercise at the current gym when split', () => {
    const at = (id, d, gym, w) => ({ id, d, start: Date.parse(d + 'T10:00:00'), gym: { id: gym, name: gym }, entries: [{ id: BENCH, sets: [set(w, 5)] }] })
    const workouts = [at('a', '2026-10-05', 'a', 100), at('b', '2026-10-07', 'b', 80)]
    const entry = { id: BENCH, sets: [set(90, 5)] }
    const split = { workouts, activeEquipId: 'b', exGym: { [BENCH]: { split: true, _ts: 1 } } }
    expect(is1RMRecord(split, BENCH, entry)).not.toBeNull()
    expect(is1RMRecord({ ...split, exGym: {} }, BENCH, entry)).toBeNull()
  })
})


// Record phases (#78): a set is judged against its own phase, and the live trophy against now.
describe('record phases in the set trophies (#78)', () => {
  const at = d => Date.parse(d + 'T10:00:00')
  // A 2025 best of 14 kg, then 342 days off, then 12 and 13 kg back in the gym.
  const H = S0([
    wo('a', '2024-12-01', [set(12, 10)]),
    wo('b', '2025-01-10', [set(14, 10)]),
    wo('c', '2025-12-18', [set(12, 10)]),
    wo('d', '2026-01-08', [set(13, 10)]),
  ])

  it('the live trophy after the break is read against the comeback phase, not the old best', () => {
    // Today (no moment given) the phase is the comeback's: 13 kg beats its 12 kg, 14 kg is a new best.
    const base = recordBaseline(H, BENCH, { at: at('2026-01-20') })
    expect(base.weight).toBe(13)
    expect(recordKindsOf(set(13.5, 10), base)).toContain('weight')
    expect(recordKindsOf(set(13, 10), base)).not.toContain('weight')
  })

  it('a saved session is judged in the phase it belongs to', () => {
    // The 14 kg session of January 2025 still sets its weight record against its own phase.
    const b = wo('b', '2025-01-10', [set(14, 10)])
    expect(savedEntryRecords(H, b, b.entries[0])[0]).toContain('weight')
    // The comeback's first session has nothing before it in its phase.
    const c = wo('c', '2025-12-18', [set(12, 10)])
    expect(savedEntryRecords(H, c, c.entries[0])[0]).not.toContain('weight')
    // The next one beats its 12 kg, and reads nothing from the phase before the break.
    const d = wo('d', '2026-01-08', [set(13, 10)])
    expect(savedEntryRecords(H, d, d.entries[0])[0]).toContain('weight')
  })

  it('the cache follows the moment, so the same history judged at two times gives two answers', () => {
    const early = recordBaseline(H, BENCH, { at: at('2025-01-10') })
    const late = recordBaseline(H, BENCH, { at: at('2026-01-20') })
    expect(early.weight).toBe(12)
    expect(late.weight).toBe(13)
  })
})
