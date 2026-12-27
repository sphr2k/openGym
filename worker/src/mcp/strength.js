/* get_strength_progress and estimate_1rm. Both read an exercise from its records: the current record
   phase and, for an exercise kept per gym, the place it is done now (record-period.js). */
import { z } from 'zod'
import { getState } from '../../../upstream/mcp/src/state.js'
import { estimate1rm as upstreamEstimate } from '../../../upstream/mcp/src/tools.js'
import { strengthProgress, BASELINE_FORMULA, explainEstimate } from '../../../upstream/shared/strength/e10rm.ts'
import { currentDbLoad, historyAs } from '../../../upstream/frontend/src/lib/dumbbells.ts'
import { isAssisted } from '../../../upstream/frontend/src/lib/exercises.ts'
import { isBw } from '../../../upstream/frontend/src/lib/history.ts'
import { allTimeHistory, recordHistory, recordPhase, RECORD_PHASE_GAP_WEEKS } from '../../../upstream/frontend/src/lib/record-period.js'
import { exerciseName, noState, placeOf, withState } from './profile.js'

const list = v => (Array.isArray(v) ? v : [])
const pad = n => String(n).padStart(2, '0')
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const share = (part, whole) => (part > 0 && whole > 0 ? Math.round(part / whole * 100) : null)

const phaseOf = (S, id) => {
  const p = recordPhase(S, id)
  return { start: p.start == null ? null : localIso(new Date(p.start)), gap_weeks: RECORD_PHASE_GAP_WEEKS, comeback: p.comeback }
}

const PHASES = 'Records are per record phase: after a break of 26 weeks or more an exercise starts again.'
const PER_GYM = 'An exercise kept per gym is read only at the place it is done now (per_gym).'

export const getStrengthProgress = {
  name: 'get_strength_progress',
  description: `Show estimated 10RM, recent trend and the PR for an exercise, using the same strength model as the app. ${PER_GYM} ${PHASES} \`all_time_pr\` is the best of the current phase, \`phase\` says when it began and \`comeback\` whether it follows a break; \`all_time_best\` is the best ever logged (the same place), \`pct_of_all_time\` the phase best as a share of it. \`trend\` is the current level: the median of the last up to 5 sessions within 84 days before the last session of this exercise, not a slope. \`trend_as_of\` and \`days_since_last\` say how old it is; \`trend_rir_sources\` counts its sets by logged RIR/RPE or failure versus an assumed RIR of 0. Includes the formula, RIR assumptions and historical calibration evidence. This replaces e1RM as the preferred strength-progress measure.`,
  schema: { exercise_id: z.string().min(1).describe('Exercise id from a routine or get_workout') },
  handler: ({ exercise_id: id }) => {
    const S = getState()
    if (!S) return noState()
    const sample = list(S.workouts).flatMap(w => list(w.entries)).find(e => String(e.id) === String(id))
    if (isAssisted(id) || sample?.target?.assisted || isBw({ ...sample?.target, id })) {
      return { exercise_id: id, error: 'bodyweight/assisted exercises are not comparable by stack load' }
    }
    // The series, the trend and the calibration read the whole comparable history. Only the PR is
    // the record phase's (#78), with the best ever logged beside it.
    const load = currentDbLoad(S, id)
    const all = strengthProgress(historyAs(allTimeHistory(S, id), id, load).workouts || [], id)
    const pr = strengthProgress(historyAs(recordHistory(S, id), id, load).workouts || [], id).all_time_pr
    const unit = S.unit || 'kg'
    return {
      ...all,
      all_time_pr: pr,
      exercise_name: exerciseName(S, id),
      unit,
      per_gym: placeOf(S, id),
      phase: phaseOf(S, id),
      all_time_best: all.all_time_pr ? { value: all.all_time_pr.value, date: all.all_time_pr.date } : null,
      pct_of_all_time: share(pr?.value, all.all_time_pr?.value),
      explanation: pr ? explainEstimate(pr, all.model, 'en', unit) : null,
      baseline_formula: BASELINE_FORMULA,
    }
  },
}

/** The profile with every entry outside its exercise's records left out, for the PR table. */
function recordsOnly(S) {
  const ids = new Set(list(S.workouts).flatMap(w => list(w.entries).map(e => e.id)))
  const kept = new Set()
  for (const id of ids) {
    for (const w of recordHistory(S, id).workouts || []) for (const e of list(w.entries)) if (e.id === id) kept.add(e)
  }
  return { ...S, workouts: list(S.workouts).map(w => ({ ...w, entries: list(w.entries).filter(e => kept.has(e)) })) }
}

export const estimate1rm = {
  ...upstreamEstimate,
  description: `${upstreamEstimate.description} ${PER_GYM} ${PHASES} \`best\` is the best of the current phase, \`phase\` says when it began and \`comeback\` whether it follows a break; \`all_time_best\` is the best ever logged (the same place) and \`pct_of_all_time\` the phase best as a share of it.`,
  handler: params => {
    const S = getState()
    if (!S) return noState()
    const id = params.exercise_id
    if (!id) {
      const table = withState(recordsOnly(S), () => upstreamEstimate.handler(params))
      return { ...table, pr_table: list(table.pr_table).map(row => {
        const place = placeOf(S, row.exId)
        return place ? { ...row, per_gym: place } : row
      }) }
    }
    const now = withState(recordHistory(S, id), () => upstreamEstimate.handler(params))
    const ever = withState(allTimeHistory(S, id), () => upstreamEstimate.handler(params))
    const place = placeOf(S, id)
    const here = list(allTimeHistory(S, id).workouts).some(w => list(w.entries).some(e => e.id === id))
    return {
      ...now,
      no_estimate_reason: place && !here
        ? 'This exercise is kept per gym and has no sets at the place it is done now (per_gym).'
        : now.no_estimate_reason,
      phase: phaseOf(S, id),
      all_time_best: ever.best,
      pct_of_all_time: share(now.best?.est, ever.best?.est),
      per_gym: place,
    }
  },
}
