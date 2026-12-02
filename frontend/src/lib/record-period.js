// Compare the calendar days stored with the workouts, independent of the viewing device's zone.
export const inRecordPeriod = (S, workout) =>
  !S?.recordSince || (typeof workout?.d === 'string' && workout.d >= S.recordSince)

export function recordHistory(S) {
  if (!S?.recordSince || !Array.isArray(S.workouts)) return S
  return { ...S, workouts: S.workouts.filter(w => inRecordPeriod(S, w)) }
}
