// Runs an upstream tool on a changed copy of the profile: the tools read whatever profile is current.
import { currentProfile, withProfile } from '../../../upstream/mcp/src/state.js'
import { t } from '../../../upstream/mcp/src/i18n.js'
import { EXIDX, exOr } from '../../../upstream/frontend/src/lib/exercises.ts'
import { brandAt, currentGymId, isGymSplit } from '../../../upstream/frontend/src/lib/gym-split.js'

const list = v => (Array.isArray(v) ? v : [])

export const withState = (state, fn) => withProfile({ user: { id: 'profile', name: '' }, ...currentProfile(), state }, fn)

export const noState = () => ({ error: t('no_state'), unit: 'kg' })

export const exerciseName = (S, id) => list(S.customEx).find(c => c?.id === id)?.n ?? EXIDX[id]?.n ?? exOr(id)?.n ?? String(id)

/** Where a split exercise's numbers are read: the gym's name and the brand there. Null when it is not split. */
export function placeOf(S, exId) {
  if (!isGymSplit(S, exId)) return null
  const gym = currentGymId(S)
  const name = list(S.equipProfiles).find(p => p.id === gym)?.name
  return { gym: String(name || '').trim() || null, brand: brandAt(S, exId, gym) || null }
}
