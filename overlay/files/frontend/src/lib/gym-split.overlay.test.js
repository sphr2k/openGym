import { describe, it, expect } from 'vitest'
import { isGymSplit, brandAt, withExGym, gymSplitView, matchesContext, splitLabel, placesOf, onlyPlace, cleanBrand, currentGymId, contextOf } from './gym-split.js'
import { lastEntryFor } from './history.ts'
import { nextPrescription } from './progression.ts'
import { buildCompletedWorkout } from './finish-workout.ts'
import { mergeStates, STAMPED_MAPS } from './sync-merge.ts'
import { STAMPED_MAPS as API_STAMPED_MAPS } from '../../../api/sync-stamps.js'

// 0160 is a cable row in the catalogue; the numbers are what matters here.
const EX = '0160'
const set = (w, r = 10) => ({ w, r, done: true })
const workout = (id, d, gym, w, brand) => ({
  id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'),
  ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' } } : {}),
  entries: [{ id: EX, sets: [set(w), set(w), set(w)], target: { id: EX, sets: 3, reps: 10, weight: w }, ...(brand ? { brand } : {}) }, { id: '0025', sets: [set(60, 5)] }],
})
const base = over => ({
  unit: 'kg', activeEquipId: 'a',
  equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }],
  workouts: [workout('w0', '2026-10-01', null, 12), workout('w1', '2026-10-05', 'a', 15), workout('w2', '2026-10-07', 'b', 10)],
  ...over,
})
const split = (brands) => ({ [EX]: { split: true, ...(brands ? { brands } : {}), _ts: 1 } })

describe('gymSplitView with an explicit place (#69)', () => {
  it('reads the same workouts for the current place given explicitly, and another gym\'s history for its own place', () => {
    const S = base({ exGym: split() })
    const here = gymSplitView(S, EX)
    expect(gymSplitView(S, EX, contextOf(S, EX)).workouts).toEqual(here.workouts)
    const atA = gymSplitView(S, EX, { gym: 'a', brand: '' })
    expect(atA.workouts.filter(w => w.entries.some(e => e.id === EX)).map(w => w.id)).toEqual(['w1'])
  })
})
