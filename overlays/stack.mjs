import { readFileSync } from 'node:fs'
import { transformHistoryBadge } from './history-badge.mjs'
import { applyStructural } from './structural.mjs'

const historyPath = 'frontend/src/sheets.jsx'
const layers = ['worker', 'pwa', 'training']
const readLayer = name => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'))

export function overlayEdits(readSource) {
  const source = readSource(historyPath)
  const updates = new Map([[historyPath, transformHistoryBadge(source)]])
  for (const layer of layers) {
    for (const [path, edits] of Object.entries(readLayer(layer))) {
      try {
        updates.set(path, applyStructural(path, updates.get(path) ?? readSource(path), edits))
      } catch (error) {
        throw new Error(`${layer}: ${error.message}`)
      }
    }
  }
  return updates
}

export const addedFiles = [
  'frontend/src/lib/adaptive-progression.js',
  'frontend/src/lib/record-period.js',
  'frontend/src/lib/tenrm.test.js',
]
