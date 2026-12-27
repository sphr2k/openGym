// The Worker's tools on upstream's demo profile: what they add to upstream's answers.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { buildDemoState } from '../../../upstream/frontend/src/lib/demoSeed.js'
import { _seedStateForTests } from '../../../upstream/mcp/src/state.js'
import { TOOLS } from '../../src/mcp/server.js'

const FAKE_TODAY_ISO = '2026-07-27'
const LEG_PRESS_ID = '0739'
let S = null
const call = (name, params = {}) => TOOLS.find(tool => tool.name === name).handler(params)

beforeAll(() => { vi.useFakeTimers({ now: new Date(FAKE_TODAY_ISO + 'T12:00:00'), toFake: ['Date'] }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  S = { ...buildDemoState(), unit: 'kg' }
  _seedStateForTests(S)
})

test('get_workout without arguments answers with the latest completed one', () => {
  expect(call('get_workout', {}).status).toBe('completed')
})

describe('get_workout set timeline', () => {
  test('exposes checked-off timestamps and sorts the real set order across exercises', () => {
    const [firstId, secondId] = [S.routines[0].ex[0].id, S.routines[1].ex[0].id]
    expect(firstId).not.toBe(secondId)
    const start = Date.parse('2026-07-25T09:00:00.000Z')
    S.workouts = [{
      id: 'out-of-order', d: '2026-07-25', start, end: start + 600000, name: 'Chronological',
      entries: [
        { id: firstId, sets: [
          { w: 60, r: 10, done: true, at: start + 120000, rir: 2, id: 'set-a1' },
          { w: 60, r: 8, done: true, at: start + 360000, rpe: 9 },
          { w: 20, r: 5, done: true, phase: 'warmup' },
        ] },
        { id: secondId, sets: [{ w: 30, r: 12, done: true, at: start + 240000, failure: true }] },
      ]
    }]
    _seedStateForTests(S)
    const w = call('get_workout', { workout_id: 'out-of-order' })
    expect(w.started_at_ms).toBe(start)
    expect(w.ended_at).toBe(new Date(start + 600000).toISOString())
    expect(w.entries[0].sets[0]).toMatchObject({
      set_number: 1, w: 60, r: 10, rir: 2, set_id: 'set-a1',
      completed_at_ms: start + 120000, completed_at: new Date(start + 120000).toISOString()
    })
    expect(w.entries[0].sets[1].rpe).toBe(9)
    expect(w.entries[0].sets[2].warmup).toBe(true)
    expect(w.entries[0].sets[2]).not.toHaveProperty('completed_at')
    expect(w.set_timeline.map(e => [e.exercise_id, e.set_number])).toEqual([
      [firstId, 1], [secondId, 1], [firstId, 2],
    ])
    expect(w.set_timeline.map(e => e.completion_order)).toEqual([1, 2, 3])
    expect(w.set_timeline.map(e => e.seconds_since_previous_completion)).toEqual([null, 120, 120])
    expect(w.set_timeline.map(e => e.seconds_since_previous_same_exercise_completion)).toEqual([null, null, 240])
    expect(w.timing_note).toMatch(/not measured rest/)
  })

  test('never invents timings for imported, incomplete or invalid set timestamps', () => {
    const firstId = S.routines[0].ex[0].id
    const start = Date.parse('2026-07-25T09:00:00.000Z')
    S.workouts = [{
      id: 'legacy', d: '2026-07-25', start, end: start + 300000, name: 'Legacy',
      entries: [{ id: firstId, sets: [
        { w: 50, r: 8, done: true },
        { w: 55, r: 8, done: false, at: start + 100000 },
        { w: 60, r: 8, done: true, at: NaN },
        { w: 60, r: 8, done: true, at: '2026-07-25T09:03:00Z' },
        { w: 60, r: 8, done: true, at: start + 220000 },
      ] }]
    }]
    _seedStateForTests(S)
    const w = call('get_workout', { workout_id: 'legacy' })
    expect(w.set_timeline).toHaveLength(1)
    expect(w.set_timeline[0].set_number).toBe(5)
    expect(w.set_timeline[0].seconds_since_previous_completion).toBeNull()
    w.entries[0].sets.slice(0, 4).forEach(s => expect(s).not.toHaveProperty('completed_at_ms'))
  })

  test('sorts equal completion timestamps deterministically by row position', () => {
    const [a, b] = [S.routines[0].ex[0].id, S.routines[1].ex[0].id]
    S.workouts = [{id:'same-tick',d:'2026-07-25',start:1000,end:60000,entries:[
      {id:a,sets:[{w:20,r:6,done:true,at:5000}]},
      {id:b,sets:[{w:30,r:7,done:true,at:5000}]},
    ]}]
    _seedStateForTests(S)
    const w = call('get_workout', {workout_id:'same-tick'})
    expect(w.set_timeline.map(x=>x.exercise_id)).toEqual([a,b])
    expect(w.set_timeline[1].seconds_since_previous_completion).toBe(0)
  })
})

/* ---------- record phases (#78) ---------- */

describe('record phases in the strength tools (#78)', () => {
  // Eight reps: the strength model reads 6 to 15 (shared/strength/e10rm.ts), where a PR is eligible.
  const sess = (id, d, w) => ({ id: 'mcp' + d, d, start: Date.parse(d + 'T10:00:00'), entries: [{ id, target: { mode: 'reps' }, sets: [{ w, r: 8, done: true }] }] })
  // A 2025 best of 200, then 507 days off, then 100 and 110 kg back.
  const comeback = () => {
    S.workouts = [sess(LEG_PRESS_ID, '2025-01-10', 200), sess(LEG_PRESS_ID, '2026-06-01', 100), sess(LEG_PRESS_ID, '2026-07-06', 110)]
    _seedStateForTests(S)
  }

  test('estimate_1rm reads the comeback phase, with the all-time best and its share beside it', () => {
    comeback()
    const r = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(r.phase).toEqual({ start: '2026-06-01', gap_weeks: 26, comeback: true })
    expect(r.best).toMatchObject({ w: 110, r: 8, date: '2026-07-06' })
    expect(r.all_time_best).toMatchObject({ w: 200, r: 8, date: '2025-01-10' })
    expect(r.pct_of_all_time).toBe(Math.round(r.best.est / r.all_time_best.est * 100))
  })

  test('get_strength_progress names the phase and the all-time best too', () => {
    comeback()
    const r = call('get_strength_progress', { exercise_id: LEG_PRESS_ID })
    expect(r.phase).toEqual({ start: '2026-06-01', gap_weeks: 26, comeback: true })
    expect(r.all_time_best.value).toBeGreaterThan(r.all_time_pr.value)
    expect(r.pct_of_all_time).toBe(Math.round(r.all_time_pr.value / r.all_time_best.value * 100))
  })

  test('an exercise with no break reads one phase, and no all-time best apart from it', () => {
    S.workouts = [sess(LEG_PRESS_ID, '2026-06-01', 100), sess(LEG_PRESS_ID, '2026-07-06', 110)]
    _seedStateForTests(S)
    const r = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(r.phase.comeback).toBe(false)
    expect(r.all_time_best.w).toBe(110)
    expect(r.pct_of_all_time).toBe(100)
  })
})

/* ---------- in-progress workouts (Cloudflare MCP projection) ---------- */
test('list_workouts and get_workout share live and completed session semantics', () => {
  const now = Date.now()
  const active = {id:'live-test',d:FAKE_TODAY_ISO,start:now-600000,
    name:'Live workout',routineIds:['r-live'],
    entries:[{id:LEG_PRESS_ID,sets:[
      {w:100,r:10,done:true,at:now-60000},
      {w:100,r:10,done:false}
    ]}],
    updated_at:now-60000,synced_at:now}
  S._liveWorkouts=[active]
  _seedStateForTests(S)
  const list=call('list_workouts')
  expect(list.workouts[0]).toMatchObject({
    id:'live-test',status:'in_progress',sets_done:1,sets_planned:2,
    stale:false,routine_id:'r-live'
  })
  expect(list.workouts[0].synced_at).toBe(new Date(now).toISOString())
  const w=call('get_workout')
  expect(w).toMatchObject({id:'live-test',status:'in_progress',sets_done:1,sets_planned:2})
  expect(w.entries[0].sets.map(s=>s.done)).toEqual([true,false])
  expect(w.set_timeline).toHaveLength(1)
  expect(call('get_workout',{workout_id:'live-test'}).id).toBe('live-test')
  expect(call('get_workout',{status:'completed'}).status).toBe('completed')
  expect(call('get_workout',{date:FAKE_TODAY_ISO,status:'in_progress'}).id).toBe('live-test')

  // Two concurrent devices on the same day require an ID for precision.
  S._liveWorkouts.push({...active,id:'another-device',synced_at:now-1000})
  expect(call('get_workout',{date:FAKE_TODAY_ISO}).ambiguous).toBe(true)
  expect(call('get_workout').ambiguous).toBe(true)

  // Finishing the same workout takes precedence, even while a stale device
  // snapshot remains in the durable-object table.
  S.workouts.push({...active,end:now,prs:[]})
  expect(call('list_workouts').workouts.filter(w=>w.id==='live-test')).toHaveLength(1)
  expect(call('get_workout',{workout_id:'live-test'}).status).toBe('completed')

  S.workouts=S.workouts.filter(w=>w.id!=='live-test')
  S._liveWorkouts=[{...active,synced_at:now-6*60*1000}]
  expect(call('list_workouts').workouts[0].stale).toBe(true)
  expect(call('get_workout').status).toBe('completed') // stale snapshot does not hijack default lookup
  S._liveWorkouts=[{...active,synced_at:now-25*60*60*1000}]
  expect(call('list_workouts').workouts.some(w=>w.status==='in_progress')).toBe(false)
})

describe('get_strength_progress', () => {
  test('normalizes historical each/total dumbbell loads for MCP PR and trend', () => {
    const id = '0289'
    S.workouts = [
      {id:'a',d:'2026-10-01',entries:[{id,target:{dbLoad:'each'},sets:[{w:20,r:10,done:true}]}]},
      {id:'b',d:'2026-10-08',entries:[{id,target:{dbLoad:'total'},sets:[{w:40,r:10,done:true}]}]},
    ]
    S.dbLoad = { ...(S.dbLoad || {}), [id]: {mode:'each',_ts:1} }
    _seedStateForTests(S)
    const p = call('get_strength_progress', {exercise_id:id})
    expect(p.series.map(s=>s.value)).toEqual([20,20])
    expect(p.all_time_pr.value).toBe(20)
    expect(p.trend).toBe(20)
  })
  test('exposes correct pounds units in the MCP explanation', () => {
    const id = '0289'
    S.unit = 'lb'
    S.workouts=[{id:'a',d:'2026-10-01',entries:[{id,sets:[{w:40,r:10,done:true}]}]}]
    _seedStateForTests(S)
    const p=call('get_strength_progress',{exercise_id:id})
    expect(p.unit).toBe('lb')
    expect(p.explanation).toContain('40.0 lb')
    expect(p.explanation).not.toContain('40.0 kg')
  })
  test('trend is windowed to the last 84 days and says how old it is (#73)', () => {
    const id = '0289'
    S.workouts = [
      {id:'a',d:'2025-01-09',entries:[{id,sets:[{w:80,r:10,done:true}]}]},
      {id:'b',d:'2026-09-01',entries:[{id,sets:[{w:90,r:10,done:true}]}]},
      {id:'c',d:'2026-10-01',entries:[{id,sets:[{w:50,r:10,done:true}]}]},
      {id:'d',d:'2026-11-29',entries:[{id,sets:[{w:54,r:10,done:true}]}]},
    ]
    _seedStateForTests(S)
    const p = call('get_strength_progress', {exercise_id:id})
    expect(p.trend).toBe(52)
    expect(p.trend_sample_count).toBe(2)
    expect(p.trend_as_of).toBe('2026-11-29')
    expect(p.trend_window_days).toBe(84)
    expect(p.trend_span_days).toBe(59)
    expect(p.series_count).toBe(4)
    expect(p.trend_rir_sources).toEqual({logged:0,assumed_zero:2})
    expect(typeof p.days_since_last).toBe('number')
    expect(p.model_version).toBe('1.2.0')
  })
})

/* ---------- records follow the records period and the gym split (#68) ---------- */

// A small hand-built profile: one exercise (a cable row, kept per gym in the split cases) logged
// at two gyms, the older one heavier. Dates are well before the faked "today".
describe('records period and gym split (#68)', () => {
  const ROW = '0160'
  const set = (w, r = 10) => ({ w, r, done: true })
  const session = (id, d, gym, w) => ({
    id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'),
    ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Vita Fitness' : 'B9' } } : {}),
    entries: [{ id: ROW, sets: [set(w)], target: { id: ROW, sets: 1, reps: 10, weight: w } }],
    ...(w ? { prs: [ROW] } : {}),
  })
  const base = over => ({
    unit: 'kg', activeEquipId: 'a',
    equipProfiles: [{ id: 'a', name: 'Vita Fitness', equipment: [] }, { id: 'b', name: 'B9', equipment: [] }],
    workouts: [session('old', '2026-03-02', 'a', 100), session('new', '2026-05-04', 'b', 80)],
    ...over,
  })
  const seed = s => { S = s; _seedStateForTests(s) }

  test('estimate_1rm: a plain exercise reads all history, a stored recordSince is ignored', () => {
    seed(base({ recordSince: '2026-04-01' }))
    const r = call('estimate_1rm', { exercise_id: ROW })
    expect(r.best.w).toBe(100)
    expect(r).not.toHaveProperty('record_since')
    expect(r.trend.map(p => p.date)).toEqual(['2026-03-02', '2026-05-04'])
    seed(base())
    expect(call('estimate_1rm', { exercise_id: ROW }).best.w).toBe(100)
  })

  test('estimate_1rm: a split exercise is read at the place it is done now, and says which', () => {
    seed(base({ exGym: { [ROW]: { split: true, _ts: 1 } } }))
    const r = call('estimate_1rm', { exercise_id: ROW })
    expect(r.best.w).toBe(100)
    expect(r.per_gym).toEqual({ gym: 'Vita Fitness', brand: null })
    seed(base({ exGym: { [ROW]: { split: true, _ts: 1 } }, activeEquipId: 'b' }))
    expect(call('estimate_1rm', { exercise_id: ROW }).best.w).toBe(80)
    expect(call('estimate_1rm', { exercise_id: ROW }).per_gym).toEqual({ gym: 'B9', brand: null })
    seed(base())
    expect(call('estimate_1rm', { exercise_id: ROW }).per_gym).toBeNull()
    expect(call('estimate_1rm', { exercise_id: ROW }).best.w).toBe(100)
  })

  test('estimate_1rm: the PR table reads each exercise the same way', () => {
    seed(base({ exGym: { [ROW]: { split: true, _ts: 1 } }, activeEquipId: 'b' }))
    const row = call('estimate_1rm', {}).pr_table.find(p => p.exId === ROW)
    expect(row.w).toBe(80)
    expect(row.per_gym).toEqual({ gym: 'B9', brand: null })
    seed(base())
    const plain = call('estimate_1rm', {}).pr_table.find(p => p.exId === ROW)
    expect(plain.w).toBe(100)
    expect(plain).not.toHaveProperty('per_gym')
  })

  test('get_strength_progress reads all history and names the gym of a split exercise', () => {
    seed(base({ recordSince: '2026-04-01' }))
    const r = call('get_strength_progress', { exercise_id: ROW })
    expect(r).not.toHaveProperty('record_since')
    seed(base())
    expect(call('get_strength_progress', { exercise_id: ROW }).all_time_pr.workout_id).toBe('old')
    seed(base({ exGym: { [ROW]: { split: true, _ts: 1 } }, activeEquipId: 'b' }))
    expect(call('get_strength_progress', { exercise_id: ROW }).per_gym).toEqual({ gym: 'B9', brand: null })
  })

  test('list_workouts and get_workout keep every trophy, a stored recordSince is ignored', () => {
    seed(base({ recordSince: '2026-04-01' }))
    const list = call('list_workouts', { from: '2026-01-01' })
    expect(list).not.toHaveProperty('record_since')
    expect(list.workouts.find(w => w.id === 'old').prs).toBe(1)
    expect(list.workouts.find(w => w.id === 'new').prs).toBe(1)
    expect(call('get_workout', { workout_id: 'old' }).prs).toHaveLength(1)
    expect(call('get_workout', { workout_id: 'new' }).prs).toHaveLength(1)
  })
})
