// A routine saved as "2 × 10" has to open as 2 × 10 (Discord report, #275). Every scenario starts
// the session the way beginWorkout does (buildCombinedEntries → buildSessionEntries) and logs it
// the way the finish path does (buildCompletedWorkout), so the history each one reads has the
// exact shape the app saves — `target`, `rid` and all.
import { describe, it, expect } from 'vitest'
import { buildCombinedEntries } from './session-merge.js'
import { buildSessionEntries } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { POLICIES } from './progression.ts'
import { isWarmupRow } from './workout-model.ts'

const BENCH = '0025'   // barbell bench press — loaded, 2.5 kg step
const work = e => e.sets.filter(s => !isWarmupRow(s))
const reps = e => work(e).map(s => s.r)
const clone = v => JSON.parse(JSON.stringify(v))
const state = (routines, extra = {}) => ({ unit: 'kg', exWeights: {}, routines: clone(routines), workouts: [], week: {}, dayPlan: {}, ...extra })
const cfgOf = (st, rid, exId = BENCH) => st.routines.find(r => r.id === rid).ex.find(c => c.id === exId)
const start = (st, rids) => buildCombinedEntries(st, rids).entries

// Train the given routines: start them for real, optionally type something else into the work
// rows (`typed`: an object, or a function of the row index), tick everything and finish.
let day = 1
function train(st, rids, typed) {
  const entries = start(st, rids).map(e => {
    let i = -1
    return { ...e, sets: e.sets.map(s => {
      if (isWarmupRow(s)) return { ...s, done: true }
      i++
      return { ...s, ...(typeof typed === 'function' ? typed(i) : typed || {}), done: true }
    }) }
  })
  const d = `2026-08-${String(day).padStart(2, '0')}`
  const active = { id: 'w' + day, d, start: day * 1000, routineIds: rids, name: 'x', entries }
  day++
  st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
}

it('opens the next Full Body workout with the set targets from the logged reverse fly and lat pulldown', () => {
  const fly = '11254'
  const pulldown = '2291'
  const st = state([{ id: 'A', name: 'Full Body', prog: 'off', ex: [
    { id: fly, mode: 'reps', sets: 3, reps: 10, weight: 6 },
    { id: pulldown, mode: 'reps', sets: 3, reps: 10, weight: 64 },
  ] }])
  const first = [[6, 18], [6, 16], [6, 14], [71, 10], [57, 15], [57, 15]]
  const latest = [[6, 18, 1], [6, 9, 0], [6, 11, 0], [64, 13], [64, 12], [64, 7]]
  for (const session of [first, latest]) {
    let i = 0
    train(st, ['A'], () => {
      const [w, r, rir] = session[i++]
      return { w, r, rir }
    })
  }
  st.routines[0].prog = 'forecast'
  const [f, l] = start(st, ['A'])
  expect(work(f).map(s => [s.w, s.r])).toEqual([[6, 18], [6, 10], [6, 11]])
  expect(work(l).map(s => [s.w, s.r])).toEqual([[64, 13], [64, 12], [64, 8]])
})
