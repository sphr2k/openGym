/* What this fork adds to the workout screen: the best set in the card's header, last time under
   each set, the estimated 10RM of a set and the set-adaptive suggestion. Workout.jsx only places
   these, so a change upstream makes to the card meets as little of this as possible. */
import { Fragment, useState } from 'react'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import './workout-overlay.css'
import { calibrate, estimateSet, explainEstimate } from '../../../shared/strength/e10rm.ts'
import { usesAdaptiveProgression } from '../lib/adaptive-progression.js'
import { usesBands } from '../lib/bands.js'
import { isoDir } from '../lib/bidi.js'
import { proposedRir } from '../lib/default-rir.js'
import { entryDbLoad, historyAs } from '../lib/dumbbells.ts'
import { bestSetFor } from '../lib/exercise-history.js'
import { isAssisted } from '../lib/exercises.ts'
import { nextAdaptiveSet, progressionRepRange } from '../lib/forecast-progression.ts'
import { fmtDate, fmtDaysAgo, fmtNum, fmtWeight, todayISO } from '../lib/format.ts'
import { gymSplitView } from '../lib/gym-split.js'
import { isBw, isPerSide, setLabel } from '../lib/history.ts'
import { getLang, t } from '../lib/i18n.js'
import { recordHistory } from '../lib/record-period.js'
import { speedUnitOf } from '../lib/speed.js'
import { best10RMFor } from '../lib/tenrm.js'
import { isSideSet, isWarmupRow, setSideField, WEIGHT_ORIGIN_MANUAL } from '../lib/workout-model.ts'
import { referenceGroups } from '../lib/workout-reference-sets.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

const loadedReps = (entry, mode) => mode === 'reps' && !isAssisted(entry.id) && !isBw({ ...entry.target, id: entry.id })

/** What the card's extras read: the last time, the best set and the strength model of its exercise. */
export function useWorkoutExtras({ S, H, entry, mode, last, bestLoad, editing }) {
  const [estimateFor, setEstimateFor] = useState(null)
  const update = useStore(s => s.update)
  const as = entryDbLoad(entry)
  const bands = mode === 'reps' && usesBands(S, entry.id, entry.target)
  const adaptive = !editing && !bands && usesAdaptiveProgression(entry)
  const model = calibrate(historyAs(gymSplitView(S, entry.id), entry.id, as)?.workouts || [], entry.id)
  const loaded = mode === 'reps' && !bands && !isAssisted(entry.id) && bestLoad > 0
  const best = loaded || S.logRef === 'best' ? bestSetFor(H, entry.id, mode, as) : null
  // A loaded best set can also be read as the best estimated 10RM: the pill switches between them.
  const canEstimate = loaded && best?.set.w > 0
  const ten = canEstimate ? best10RMFor(historyAs(recordHistory(H, entry.id), entry.id, as), entry.id, model) : null
  return {
    S, entry, mode, last, model, best, canEstimate, ten, adaptive,
    showBest: canEstimate || S.logRef === 'best',
    estimate: estimateFor === entry.id ? ten : null,
    toggleEstimate: () => setEstimateFor(estimateFor === entry.id ? null : entry.id),
    setReference: ref => update(s => { s.logRef = ref }),
    suggestion: adaptive ? nextAdaptiveSet(S, entry) : null,
    groups: referenceGroups(entry.sets, last?.sets),
  }
}

/** The plan as the plan line shows it: a forecast's own rep range, and nothing while each set gets its suggestion. */
export function shownPlan(entry, mode, editing) {
  const planned = entry.planned && mode !== 'cardio' ? entry.planned : null
  if (!planned || mode !== 'reps' || entry.plan?.policy !== 'forecast') return planned
  if (!editing && usesAdaptiveProgression(entry)) return null
  return { ...planned, ...progressionRepRange('forecast', planned, isPerSide(entry.target) ? 2 : 1) }
}

const Values = ({ labels }) => <span className="wk-ref-values">{labels.map((label, i) =>
  <Fragment key={i}>{i ? ', ' : ''}<bdi className="wk-ref-value" dir={isoDir(label)}>{label}</bdi></Fragment>)}</span>

const spoken = (x, name, d, labels) => `${name} (${fmtDaysAgo(d, x.S.active.d || todayISO())}, ${fmtDate(d, true, true)}): ${labels.join(', ')}`
const labelsOf = (x, sets, target) => sets.map(s => setLabel(x.entry.id, s, target, speedUnitOf(x.S)))

/** The header's best set. `fallback` is upstream's own "Best" tag. */
export function BestSetPill({ x, fallback }) {
  if (!x.showBest || !(x.best || x.last)) return fallback
  const { estimate, best } = x
  if (!best) {
    const none = t('Best set: nothing logged this way yet')
    const action = t('Show last time instead')
    return <button type="button" className="tag nocap wk-best-set" title={none + '. ' + action} aria-label={none + '. ' + action}
      onClick={() => x.setReference('last')}><Icon name="trophy" /><span className="wk-ref-values">{none}</span></button>
  }
  const name = estimate ? `≈ 10RM ${fmtNum(estimate.value)} ${x.S.unit}` : t('Best set')
  const labels = estimate ? labelsOf(x, [{ w: estimate.w, r: estimate.r }]) : labelsOf(x, [best.set], best.target)
  const text = spoken(x, name, estimate ? estimate.d : best.d, labels)
  if (x.canEstimate && !x.ten) return <span className="tag nocap" title={text}>{t('Best:')} {labels[0]}</span>
  const action = estimate ? t('Show your best set instead') : x.canEstimate ? '10RM' : t('Show last time instead')
  return <button type="button" className="tag nocap wk-best-set" title={text + '. ' + action} aria-label={text + '. ' + action}
    onClick={() => (x.canEstimate ? x.toggleEstimate() : x.setReference('last'))}>
    <Icon name="trophy" /><span>{estimate ? name + ' ·' : t('Best:')} </span><Values labels={labels} />
  </button>
}

function LastTime({ x, rows, extra = false }) {
  const labels = labelsOf(x, rows, x.last?.target)
  const text = spoken(x, t('Last time'), x.last.d, labels) + '. ' + t('Show your best set instead')
  return <button type="button" className="refline" title={text} aria-label={text} onClick={() => x.setReference('best')}>
    <Icon name="history" />{extra && <span>{t('More sets last time')}: </span>}<Values labels={labels} />
  </button>
}

/** Under a set: what it was last time, and the 10RM its load and reps stand for. */
export function SetMeta({ x, i, dense, className = '' }) {
  const s = x.entry.sets[i]
  if (isWarmupRow(s)) return null
  const rows = dense ? [] : x.groups.byIndex.get(i) || []
  const estimate = loadedReps(x.entry, x.mode) && !isSideSet(s) ? estimateSet({ ...s, done: true }, x.model) : null
  if (!estimate && !rows.length) return null
  const extrapolated = estimate?.range_quality === 'high_rep_extrapolation'
  const label = estimate && `≈ 10RM ${fmtNum(estimate.value)} ${x.S.unit}`
  const why = t('How was this 10RM estimated?')
  return <div className={'wk-set-meta' + className + (isSideSet(s) ? ' per-side' : '')}>
    {rows.length > 0 && <LastTime x={x} rows={rows} />}
    {estimate && <button type="button" className={'wk-tenrm-info' + (extrapolated ? ' extrapolated' : '')} aria-haspopup="dialog"
      aria-label={label + (extrapolated ? ' · ' + t('Extrapolated') : '') + '. ' + why} title={extrapolated ? t('Extrapolated') : why}
      onClick={() => estimateSheet(estimate, x.model, x.S.unit)}>
      <span>{label}</span><Icon name={extrapolated ? 'warning' : 'info'} />
    </button>}
  </div>
}

/** Last time's sets past today's count. */
export const MoreLastTime = ({ x }) => x.groups.extra.length > 0 &&
  <div className="wk-extra-ref"><LastTime x={x} rows={x.groups.extra} extra /></div>

function estimateSheet(estimate, model, unit) {
  useUI.getState().openSheet(close => <div style={{ textAlign: 'left', lineHeight: 1.55 }}>
    <h3 style={{ marginBottom: 12 }}>≈ 10RM {fmtNum(estimate.value)} {unit}</h3>
    <p style={{ marginBottom: 18 }}>{explainEstimate(estimate, model, getLang(), unit)}</p>
    <button type="button" className="btn primary" onClick={close}>{t('Close')}</button>
  </div>, { kind: 'center', wide: true })
}

/** The set-adaptive suggestion for the next set, one tap to take it. */
export function AdaptiveSuggestion({ x, i, name, onApply }) {
  const s = x.entry.sets[i]
  const next = x.suggestion
  if (next?.index !== i || (s.w === next.weight && s.r === next.reps)) return null
  const weight = fmtWeight(next.weight, x.S.unit)
  const label = t('After RIR {0}: {1} × {2}', fmtNum(next.rir), weight, fmtNum(next.reps))
  return <button type="button" className="setnote-line" title={label} aria-label={name(t('Apply suggestion · {0}', label))}
    onClick={() => onApply(row => (row.done ? row : {
      ...row, w: next.weight, r: next.reps, ...(row.w !== next.weight ? { weightOrigin: WEIGHT_ORIGIN_MANUAL } : {}),
    }))}>
    <Icon name="lightbulb" /><span>{t('Apply {0} × {1}', weight, fmtNum(next.reps))}</span>
  </button>
}

/** What the arrow on a set number compares: the estimated 1RM or the weight. */
export const trendMetric = (trend, unit) => {
  const metric = trend.by === 'e1rm' ? 'RM' : trend.by === 'w' && trend.dir ? unit : ''
  return metric && <span className="wk-trend-metric"> {metric}</span>
}

/** The RIR an effort cell shows before anything is rated. */
export const proposedEffort = (S, entry, row, col, set) => (col.eff === 'rir' ? proposedRir(S, entry, row, set) : null)

/** Ticking a set stores the RIR its effort cell proposed. */
export function storeProposedRir(S, entry, i, side) {
  const row = entry.sets[i]
  const rir = proposedRir(S, entry, row, side ? row.sides[side] : row)
  if (rir == null) return
  if (side) entry.sets[i] = setSideField(row, side, 'rir', rir)
  else row.rir = rir
}

/** The end of the workout: move the current exercise, and finish once every set is done. */
export function WorkoutEnd({ workout, editing, canMove, onMove, onFinish }) {
  const done = workout.entries.length > 0 && workout.entries.every(e => e.sets.length && e.sets.every(s => s.done))
  return <>
    {canMove && workout.entries.length > 0 && <div className="row wk-reorder">
      <Button size="sm" icon="chevronUp" aria-label={t('Move earlier')} disabled={!canMove(-1)} onClick={() => onMove(-1)}>{t('Move earlier')}</Button>
      <Button size="sm" trailingIcon="chevronDown" aria-label={t('Move later')} disabled={!canMove(1)} onClick={() => onMove(1)}>{t('Move later')}</Button>
    </div>}
    {(editing || done) && <button className="btn primary" style={{ marginTop: 16 }} onClick={onFinish}>
      {editing ? t('Save changes') : t('Finish workout')}
    </button>}
  </>
}
