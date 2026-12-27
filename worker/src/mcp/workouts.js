/* list_workouts and get_workout with the running sessions beside the finished ones, and with the
   real order of the sets. The running sessions are a separate view of the profile's Durable Object
   (`_liveWorkouts`), never part of the history the records read. */
import { z } from 'zod'
import { getState } from '../../../upstream/mcp/src/state.js'
import { getWorkout as upstreamGet, listWorkouts as upstreamList, isoDate } from '../../../upstream/mcp/src/tools.js'
import { t } from '../../../upstream/mcp/src/i18n.js'
import { friendlyDuration } from '../../../upstream/mcp/src/labels.js'
import { setNoteOf } from '../../../upstream/frontend/src/lib/set-notes.js'
import { setsDone, workoutVolume } from '../../../upstream/frontend/src/lib/history.ts'
import { hasCompletedWork, isFailureSet, isWarmupRow } from '../../../upstream/frontend/src/lib/workout-model.ts'
import { exerciseName, noState, withState } from './profile.js'
import { DEFAULT_SECONDS_PER_REP, estimatedRepDuration, estimateWorkoutRest } from './rest-estimation.js'
import { addMuscleOverlap, workoutMuscleProfiles } from './muscle-overlap.js'

const LIVE_TTL_MS = 24 * 60 * 60 * 1000
const LIVE_STALE_MS = 5 * 60 * 1000
const list = v => (Array.isArray(v) ? v : [])
const pad = n => String(n).padStart(2, '0')
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const iso = ms => new Date(ms).toISOString()
const isTime = v => typeof v === 'number' && v > 0 && Number.isFinite(new Date(v).getTime())
const number = v => v != null && Number.isFinite(Number(v))

// A finished workout wins over a running copy of itself: another device may still hold one.
function workoutViews(S) {
  const done = list(S.workouts).map(workout => ({ workout, status: 'completed' }))
  const finished = new Set(done.map(v => v.workout.id).filter(Boolean))
  const live = new Map()
  for (const w of list(S._liveWorkouts)) {
    if (!w || typeof w.id !== 'string' || !Array.isArray(w.entries) || !Number.isFinite(w.synced_at) ||
      Date.now() - w.synced_at >= LIVE_TTL_MS || finished.has(w.id)) continue
    if (!(live.get(w.id)?.synced_at >= w.synced_at)) live.set(w.id, w)
  }
  return [...[...live.values()].map(workout => ({ workout, status: 'in_progress' })), ...done].sort((a, b) =>
    (b.workout.d || '').localeCompare(a.workout.d || '') ||
    (b.workout.synced_at || b.workout.start || 0) - (a.workout.synced_at || a.workout.start || 0))
}

const isFresh = v => v.status === 'in_progress' && Date.now() - v.workout.synced_at <= LIVE_STALE_MS
const stateFields = v => v.status === 'completed' ? { status: v.status } : {
  status: v.status,
  updated_at: iso(Number.isFinite(v.workout.updated_at) ? v.workout.updated_at : v.workout.synced_at),
  synced_at: iso(v.workout.synced_at),
  stale: !isFresh(v),
}
const routineOf = w => w.routineId || w.routineIds?.[0] || null

export const listWorkouts = {
  ...upstreamList,
  description: `${upstreamList.description} Running sessions are listed too, with status in_progress, their checked-off and pending sets, when they were last synced and a stale flag.`,
  handler: params => {
    const S = getState()
    if (!S) return noState()
    // Upstream names workouts by id. A row without one gets a stand-in, so its status is found again.
    const views = new Map(workoutViews(S).map((v, i) => [v.workout.id || `no-id-${i}`, v]))
    // The Worker's day can still be yesterday when the client is past midnight.
    const lastLive = [...views.values()].filter(v => v.status === 'in_progress').map(v => v.workout.d).sort().at(-1)
    const to = params.to || (lastLive > today() ? lastLive : undefined)
    const workouts = [...views].map(([id, v]) => ({ ...v.workout, id }))
    const out = withState({ ...S, workouts }, () => upstreamList.handler({ ...params, ...(to ? { to } : {}) }))
    return { ...out, workouts: list(out.workouts).map(row => {
      const v = views.get(row.id)
      return { ...stateFields(v), ...row, id: v.workout.id || null, routine_id: row.routine_id || routineOf(v.workout) }
    }) }
  },
}

const effort = s => ({
  ...(typeof s.id === 'string' && s.id ? { set_id: s.id } : {}),
  ...(isWarmupRow(s) ? { warmup: true } : {}),
  ...(number(s.rir) ? { rir: Number(s.rir) } : {}),
  ...(number(s.rpe) ? { rpe: Number(s.rpe) } : {}),
})
const completed = s => hasCompletedWork(s) && isTime(s.at) ? { completed_at: iso(s.at), completed_at_ms: s.at } : {}

// The sets in the order they were checked off, across exercises. The gaps are between two checks:
// the next set's work and the walk to it are part of them. A set without a time is left out.
function setTimeline(w, S) {
  const events = list(w.entries).flatMap((e, entryIndex) => list(e.sets).flatMap((s, setIndex) => completed(s).completed_at ? [{
    exercise_id: e.id,
    exercise_name: exerciseName(S, e.id),
    entry_index: entryIndex,
    set_index: setIndex,
    set_number: setIndex + 1,
    ...completed(s),
    weight: Number(s.w) || 0,
    reps: Number(s.r) || 0,
    ...(Number(s.sec) > 0 ? { seconds: Number(s.sec) } : {}),
    ...(Number(s.min) > 0 ? { minutes: Number(s.min) } : {}),
    ...effort(s),
    ...(isFailureSet(s) ? { failure: true } : {}),
    ...(setNoteOf(s) ? { note: setNoteOf(s) } : {}),
  }] : []))
  events.sort((a, b) => a.completed_at_ms - b.completed_at_ms || a.entry_index - b.entry_index || a.set_index - b.set_index)
  const last = new Map()
  events.forEach((e, i) => {
    const since = previous => previous ? (e.completed_at_ms - previous.completed_at_ms) / 1000 : null
    e.completion_order = i + 1
    e.seconds_since_previous_completion = since(events[i - 1])
    e.seconds_since_previous_same_exercise_completion = since(last.get(e.exercise_id))
    last.set(e.exercise_id, e)
  })
  return events
}

// What the timeline knows about the pause before a set, repeated on the set itself.
const REST_FIELDS = [
  'estimated_idle_before_sec', 'estimated_idle_before_range_sec',
  'estimated_same_exercise_recovery_sec', 'estimated_same_exercise_recovery_range_sec',
  'estimated_passive_since_previous_same_exercise_sec', 'estimated_passive_since_previous_same_exercise_range_sec',
  'intervening_set_count', 'intervening_exercise_ids', 'rest_estimate_unavailable',
  'last_work_by_muscle', 'latest_overlapping_set', 'intervening_overlapping_sets', 'intervening_overlapping_set_count',
  'intervening_muscle_load', 'intervening_muscle_set_counts', 'intervening_suspect_timestamp_set_count', 'muscle_overlap_unavailable',
]

function select(S, { workout_id: id, date, status }) {
  const views = workoutViews(S).filter(v => !status || v.status === status)
  if (id) {
    const found = views.find(v => v.workout.id === id)
    if (!found) throw Object.assign(new Error(t('no_workout_id', { id })), { code: 'ENOENT' })
    return [found]
  }
  if (date) return views.filter(v => v.workout.d === date)
  if (status === 'in_progress') return views
  const fresh = views.filter(isFresh)
  if (fresh.length) return fresh
  const past = views.filter(v => v.status === 'completed' && v.workout.d <= today())
  return (past.length || status ? past : views).slice(0, 1)
}

export const getWorkout = {
  ...upstreamGet,
  description: `${upstreamGet.description} With status you pick a running or a completed workout; without arguments a running workout that synced in the last minutes is preferred, otherwise the latest completed one. set_timeline has the sets in the order they were checked off. The rest estimates are a model, not measured recovery; seconds_per_rep sets the assumed tempo (default 3).`,
  schema: {
    date: isoDate().optional().describe('The workout date as YYYY-MM-DD. If two sessions share that date, the answer lists them instead and asks for a workout_id.'),
    workout_id: z.string().min(1).optional().describe('The id from list_workouts. Preferred: it names one session even on a day with two.'),
    status: z.enum(['in_progress', 'completed']).optional().describe('Restrict selection to a running or completed workout.'),
    seconds_per_rep: z.number().min(1).max(8).optional().describe('Assumed average seconds per repetition for the rest and recovery estimates. Defaults to 3; the range given is +/- 1 second per rep, not a statistical confidence.'),
  },
  handler: params => {
    const S = getState()
    if (!S) return noState()
    const matching = select(S, params)
    if (!matching.length) throw Object.assign(new Error(params.date ? `no workout on ${params.date}` : 'no workout found'), { code: 'ENOENT' })
    if (matching.length > 1) return {
      ambiguous: true,
      ...(params.date ? { date: params.date } : {}),
      message: `${matching.length} workouts match — call get_workout with one of these workout_id values.`,
      workouts: matching.map(v => ({
        id: v.workout.id || null, ...stateFields(v), routine_name: v.workout.name || null,
        sets_done: setsDone(v.workout), volume: workoutVolume(v.workout),
        duration: v.workout.end && v.workout.start ? friendlyDuration(v.workout.end - v.workout.start) : null,
      })),
    }
    const [selected] = matching
    const w = selected.workout
    const id = w.id || 'selected'
    const others = list(S.workouts).filter(x => x !== w)
    const view = withState({ ...S, workouts: [...others, { ...w, id }] }, () => upstreamGet.handler({ workout_id: id }))

    const tempo = params.seconds_per_rep ?? DEFAULT_SECONDS_PER_REP
    const entries = list(w.entries)
    const profiles = workoutMuscleProfiles(entries, S)
    const { timeline, model } = estimateWorkoutRest(setTimeline(w, S), entries, tempo)
    const overlap = addMuscleOverlap(timeline, entries, profiles)
    const seen = view.entries.map((e, i) => ({ ...e, ...profiles[i], sets: e.sets.map((shown, j) => {
      const s = entries[i].sets[j]
      const time = estimatedRepDuration(s, e.mode, tempo)
      return {
        set_number: j + 1, ...shown, ...completed(s), ...effort(s),
        ...(time ? { estimated_set_duration_sec: time.seconds, estimated_set_duration_range_sec: [time.min, time.max] } : {}),
      }
    }) }))
    for (const event of timeline) {
      const set = seen[event.entry_index].sets[event.set_index]
      for (const key of REST_FIELDS) if (Object.hasOwn(event, key)) set[key] = event[key]
    }
    return {
      ...view,
      id: w.id || null,
      ...stateFields(selected),
      routine_id: view.routine_id || routineOf(w),
      entries: seen,
      ...(isTime(w.start) ? { started_at_ms: w.start } : {}),
      ...(isTime(w.end) ? { ended_at: iso(w.end), ended_at_ms: w.end } : {}),
      set_timeline: timeline,
      rest_estimation_model: model,
      muscle_overlap_model: overlap,
      timing_note: 'Completion timestamps are when sets were checked off, not precise end-of-effort measurements. Intervals between completions include the next set, transitions and any other exercises; they are not measured rest. Imported and older sets may have no timestamp.',
    }
  },
}
