import { Lang, parse } from '@ast-grep/napi'

const parseJsx = source => parse(Lang.JavaScript, source).root()
const sessionMap = 'h.sessions.map(s => $BODY)'
const improvedBadge = "const pr = liveRecordsOn(st) && s.mode === 'reps' ? recs.some(kinds => kinds.length > 0) : s.pr"

function exactlyOne(nodes, description) {
  if (nodes.length !== 1) throw new Error(`History badges: expected one ${description}, found ${nodes.length}`)
  return nodes[0]
}

function historyBody(root) {
  const history = exactlyOne(root.findAll({
    rule: { kind: 'function_declaration', has: { field: 'name', pattern: 'ExerciseHistory' } },
  }), 'ExerciseHistory function')
  return exactlyOne(history.findAll(sessionMap), 'session map').getMatch('BODY')
}

export function transformHistoryBadge(source) {
  const root = parseJsx(source)
  const body = historyBody(root)
  if (body.kind() === 'statement_block' &&
      body.find('const recs = recsOf(s)') && body.find(improvedBadge) &&
      body.find('pr && <span className="pr"><Icon name="trophy" />PR</span>')) return source

  const oldBadge = exactlyOne(body.findAll('s.pr && <span className="pr"><Icon name="trophy" />PR</span>'), 'session badge')
  const records = exactlyOne(body.findAll('(recs => $SETS)(recsOf(s))'), 'set record renderer')
  const updated = root.commitEdits([
    oldBadge.replace('pr && <span className="pr"><Icon name="trophy" />PR</span>'),
    records.replace(records.getMatch('SETS').text()),
  ])
  const edited = parseJsx(updated)
  const jsx = historyBody(edited)
  const lines = jsx.text().split('\n')
  const replacement = [
    '{',
    '        const recs = recsOf(s)',
    `        ${improvedBadge}`,
    `        return ${lines[0]}`,
    ...lines.slice(1).map(line => `  ${line}`),
    '      }',
  ].join('\n')
  const result = edited.commitEdits([jsx.replace(replacement)])
  const verified = historyBody(parseJsx(result))
  if (!verified.find(improvedBadge) || verified.find({ rule: { kind: 'ERROR' } })) {
    throw new Error('History badges: the rewritten session map failed to parse')
  }
  return result
}
