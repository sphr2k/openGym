// Set-adaptive progression (`forecast`) and the guards against jumps and test sets that this fork
// adds to the progression engine. progression.ts only calls in here.
import { progressionRepRange, forecastRirOf, nextAdaptiveSet as adaptiveSet } from './adaptive-progression.js'
import { rirOf } from './effort.ts'
import { isAssisted } from './exercises.ts'
import { isBw, isPerSide, repStep } from './history.ts'
import { stepWeight } from './progression.ts'
import { isPyramid } from './pyramid.js'
import { isSideSet, isWarmupRow } from './workout-model.ts'
import type { Entry, SetRow, State } from '../types/model.ts'
import type { ExerciseCfg, Prescription, Session, Why } from '../types/training.ts'

export { progressionRepRange, forecastRirOf, usesAdaptiveProgression } from './adaptive-progression.js'

// Conservative *automation* guard, not a physiological threshold: when the
// smallest available load step is too large relative to the working weight,
// the program should not silently prescribe it as the next working load.
// Lifters remain free to choose a heavier load manually.
export const MAX_AUTO_LOAD_JUMP_PCT = 15
export function excessiveLoadJump(current: number, next: number): boolean {
  return current > 0 && next > current && (next - current) / current * 100 > MAX_AUTO_LOAD_JUMP_PCT + 1e-9
}

/** Greyskull's optional double jump is too large while the regular one is not. */
export const doubleJumpTooLarge = (weight: number, single: number, double: number): boolean =>
  excessiveLoadJump(weight, double) && !excessiveLoadJump(weight, single)

/** Holds the load instead of a raise that is too large. */
export function excessiveJumpHold(policy: string, unit: string, weight: number, next: number, extra: Partial<Prescription> = {}): Prescription | null {
  if (!excessiveLoadJump(weight, next)) return null
  const percent = Math.round((next - weight) / weight * 100)
  return { policy, kind: 'hold', weight, ...extra, why: [
    'The next available weight ({0} {1}) would increase the load by {2}%, above the {3}% automatic-step limit. Hold the load or progress manually.',
    next, unit, percent, MAX_AUTO_LOAD_JUMP_PCT
  ] }
}

// A user-entered load increment, pinned unit or machine/dumbbell inventory
// is an explicit progression decision, not the app's generic default step.
// Preserve those preferences; the guard only protects automatic defaults.
export const guardsJumps = (S: State, cfg: ExerciseCfg, owned: number[] | null): boolean =>
  !(isAssisted(cfg) || isBw(cfg) || owned || cfg.inc! > 0 ||
    (S.exUnit as Record<string, { unit?: unknown } | undefined> | undefined)?.[cfg.id!]?.unit)

// A user may test a heavier weight on one set, or drop weight mid-session.
// The highest/lowest recorded weight is a real achievement, but it is NOT
// necessarily the weight the next session should prescribe for every set.
// Use the most frequent completed work weight as a safe baseline; a tie
// prefers the session's recorded target, then its first completed work set.
function mixedWorkLoads(sets: SetRow[], target: ExerciseCfg | null | undefined): { mixedLoads: boolean; workingWeight: number } {
  const weights = sets.filter(s => s.done).map(s => Number(s.w) || 0)
  if (!weights.length) return { mixedLoads: false, workingWeight: 0 }
  const counts = new Map<number, number>()
  for (const w of weights) counts.set(w, (counts.get(w) || 0) + 1)
  const count = Math.max(...counts.values())
  const candidates = [...counts.keys()].filter(w => counts.get(w) === count)
  const prescribed = Number(target?.weight)
  const workingWeight = candidates.includes(prescribed) ? prescribed : weights.find(w => candidates.includes(w))!
  return { mixedLoads: counts.size > 1, workingWeight }
}

/** The load of a session: upstream's `top`, or the usual work load when a session mixed loads. */
export function sessionLoad(entry: Entry | null | undefined, sets: SetRow[], target: ExerciseCfg, backoffStep: number, top: number): { mixedLoads: boolean; workingWeight: number; weight: number } {
  // Prescribed back-off rows intentionally have different loads; preserve their
  // usual top-set progression instead of interpreting them as an ad hoc test.
  // Imported/freestyle history and assisted machines keep their historical
  // top-set (or minimum-help) semantics: only a session with an explicit set
  // prescription can distinguish a trial load from its regular work sets.
  const mix = backoffStep > 0 || !(Number(entry?.target?.sets) > 0) || isAssisted(entry)
    ? { mixedLoads: false, workingWeight: top }
    : mixedWorkLoads(sets, target)
  return { ...mix, weight: mix.mixedLoads ? mix.workingWeight : top }
}

// A mixed-load session cannot establish that its heaviest experimental set
// is the new baseline for *all* prescribed sets. Keep the most frequently
// performed load instead; do not count this ambiguous session as a stall.
export function mixedLoadHold(last: Session, policy: string, unit: string): Prescription | null {
  if (last.mode !== 'reps' || !last.mixedLoads) return null
  const rows = policy === 'triple' && Array.isArray(last.target?.rowReps) ? last.target.rowReps : null
  return {
    policy, kind: 'hold', weight: last.workingWeight,
    ...(rows ? { sets: rows.length, rowReps: rows, reps: rows[0] } : {}),
    why: ['Mixed working weights last time. Hold {0} {1}; a heavier test set alone does not progress the whole session.', last.workingWeight!, unit]
  }
}

/** Keeps the logged rows with a session for the forecast, out of sight of everything else. */
export function withRows(session: Session, entry: Entry): Session {
  return Object.defineProperty(session, 'rows', { value: entry.sets })
}

/** The sessions as the forecast reads them: the planned work rows and the usual load on them. */
export const forecastSessions = (sessions: Session[], cfg: ExerciseCfg): Session[] => sessions.map(session => {
  const workSets = (session.rows || []).filter(s => !isWarmupRow(s)).slice(0, cfg.sets || 1)
  // Imported sessions can mix loads even when they did not save a plan.
  const mix = mixedWorkLoads(workSets, session.target)
  return { ...session, workSets, ...mix, weight: mix.workingWeight }
})

export const forecastStart = (cfg: ExerciseCfg): Prescription => ({
  policy: 'forecast', kind: 'first', reps: progressionRepRange('forecast', cfg, repStep(cfg)).repsMin,
  why: ['Nothing logged yet, so this session sets the baseline.'],
})

// The set-adaptive recommendation for the next planned work set (lib/adaptive-progression.js).
export function nextAdaptiveSet(S: State, entry: Entry): { index: number; weight: number; reps: number; rir: number | null } | null {
  return adaptiveSet(S, entry, { stepWeight, maxLoadJumpPct: MAX_AUTO_LOAD_JUMP_PCT })
}

// The load forecast (`forecast`): from the last two sessions' logged sets, estimate the load the
// next rep target is reachable at, and move the weight only after two complete confirmations.
interface ForecastDeps {
  policy: string; unit: string; inc: number; owned: number[] | null
  harder: (weight: number, step: number) => number
  topped: (weight: number) => boolean
  toppedOut: (weight: number, extra?: Partial<Prescription>) => Prescription
}
export function forecastPrescription(cfg: ExerciseCfg, sessions: Session[], { policy, unit, inc, owned, harder, topped, toppedOut }: ForecastDeps): Prescription {
  const last = sessions.at(-1)!
  const lastSets: SetRow[] = last.workSets || []
  const weight = last.weight
  const { reps: top, repsMin: bottom } = progressionRepRange(policy, cfg, repStep(cfg))
  const count = Math.max(1, cfg.sets || 1)
  if (!(weight > 0) || isBw(cfg) || isAssisted(cfg) || isPerSide(cfg) || cfg.backoff || (cfg.intensifier?.type && cfg.intensifier.type !== 'straight') || isPyramid(cfg)) {
    return { policy, kind: 'hold', why: ['The load forecast needs straight sets with an external load.'] }
  }
  const targetRir = forecastRirOf(cfg)
  const inModel = (reps: number): boolean => reps >= 6 && reps <= 15
  const targetFitsModel = inModel(bottom + targetRir) && inModel(top + targetRir)
  const effectiveReps = (set: SetRow): number => {
    const rir = Number(rirOf(set) ?? 0)
    return rir >= 0 ? Number(set.r) + rir : NaN
  }
  let weakest = -1
  const rows = Array.from({ length: count }, (_, i) => {
    const set = lastSets[i]
    const logged = Number(set?.w)
    const achieved = Number(set?.r)
    if (!set?.done || !(logged > 0 && achieved > 0)) return { weight, reps: bottom }
    if (!last.mixedLoads && (weakest < 0 || achieved < Number(lastSets[weakest]!.r))) weakest = i
    return { weight: logged, reps: achieved }
  })
  const hold = (why: Why): Prescription => ({
    policy, kind: 'hold', weight, reps: Math.min(...rows.map(row => row.reps)),
    rowReps: rows.map(row => row.reps), rowWeights: rows.map(row => row.weight), why
  })
  const latest = sessions.slice(-2)
  const confirmed = latest.filter(session => (session.workSets || []).length === count &&
    (!session.target.sets || Number(session.target.sets) === count) &&
    !session.target.backoffStep && (!session.target.intensifier?.type || session.target.intensifier.type === 'straight') &&
    (session.workSets || []).every(s => s.done && !isSideSet(s) && Math.abs(Number(s.w) - weight) < 0.001 && Number(s.r) >= top)
  )
  if (confirmed.length < 2) {
    if (weakest >= 0 && rows[weakest]!.reps < top && lastSets.length === count &&
        lastSets.every(set => set.done && Number(set.r) > 0)) rows[weakest]!.reps++
    if (rows.some(row => row.weight !== weight)) {
      const target = rows.map(row => row.weight + ' ' + unit + ' × ' + row.reps).join(' / ')
      return hold(['Next working sets: {0}.', target])
    }
    const targets = rows.map(row => row.reps)
    const target = targets.every(reps => reps === targets[0]) ? targets[0]! : targets.join(' / ')
    return hold(['Same weight, aim for {0} reps this time.', target])
  }
  if (topped(weight)) return toppedOut(weight, { reps: Math.min(...rows.map(row => row.reps)),
    rowReps: rows.map(row => row.reps) })
  if (!(owned || cfg.inc! > 0)) return hold(['Set the actual equipment increment before raising the weight.'])
  const next = harder(weight, inc)
  if (!(next > weight)) return toppedOut(weight, { rowReps: rows.map(row => row.reps) })
  if (!targetFitsModel) {
    return hold(['Rep target confirmed twice. You can try {0} {1} manually.', next, unit])
  }
  const effective = confirmed.flatMap(session => (session.workSets || []).map(effectiveReps))
  if (!effective.every(inModel)) {
    return hold(['The logged sets are outside the reliable range for the load forecast.'])
  }
  const baseline = weight * (30 + Math.min(...effective)) / 40
  const expected = 40 * baseline / next - 30 - targetRir
  if (expected + 1e-9 < bottom) {
    // A large increment may need more than the usual upper bound. Build reps at the
    // current weight only while the next step can be supported inside the model.
    const needed = (next / weight) * (30 + bottom + targetRir) - 30
    if (weakest >= 0 && needed <= 15 && effectiveReps(lastSets[weakest]!) + 1 <= 15) rows[weakest]!.reps++
    return hold(['The next weight is forecast below {0} reps. Keep the current weight.', bottom])
  }
  return { policy, kind: 'up', weight: next, reps: bottom, why: [
    'Rep target confirmed twice. The next weight is forecast to reach {0} reps.', bottom
  ] }
}
