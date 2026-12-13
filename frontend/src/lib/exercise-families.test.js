import { describe, expect, it } from 'vitest'
import { compactExerciseName } from './exercise-families.js'
import data from './exercise-families.json'

describe('semantic exercise families', () => {
  it.each([
    ['2267','Leg Press'],['2661','Row'],['0576','Chest Press'],
    ['2291','Lat Pulldown'],['11254','Reverse Fly'],['0599','Leg Curl'],
    ['0178','Lateral Raise'],['0175','Cable Crunch'],['0430','Triceps Ext.'],
    ['0294','Biceps Curl'],['0585','Leg Extension'],
  ])('labels exercise %s as %s', (id, name) => expect(compactExerciseName(id, 'Fallback')).toBe(name))
  it('falls back for unknown IDs', () => expect(compactExerciseName('custom-abc','My exercise')).toBe('My exercise'))
  it('has only valid, compact family references', () => {
    for (const family of Object.values(data.entries)) {
      expect(data.families[family]).toBeTruthy()
      expect(data.families[family].length).toBeLessThanOrEqual(24)
    }
    expect(new Set(Object.values(data.families)).size).toBe(Object.keys(data.families).length)
  })
  it('keeps variant distinctions and avoids dropping a compound movement', () => {
    expect(compactExerciseName('0035', 'Fallback')).toBe('Skullcrusher')
    expect(compactExerciseName('0316', 'Fallback')).toBe('Incline Press')
    expect(compactExerciseName('2920', 'Fallback')).toBe('Single-leg RDL')
    expect(compactExerciseName('10997', 'Fallback')).toBe('Handstand to Planche')
    expect(compactExerciseName('__proto__', 'Custom')).toBe('Custom')
  })
})
