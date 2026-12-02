import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addedFiles, overlayEdits } from '../overlays/stack.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const forkBase = readFileSync(new URL('../overlays/fork-base', import.meta.url), 'utf8').trim()

function assemble(args) {
  if (args.length !== 2) throw new Error('Usage: node scripts/upstream-overlays.mjs <upstream-ref> <new-worktree-path>')
  const [ref, destination] = args
  const worktree = resolve(destination)
  if (existsSync(worktree)) throw new Error(`Choose a path that does not exist: ${worktree}`)

  const git = (cwd, ...command) => execFileSync('git', command, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim()
  const revision = git(root, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)
  git(root, 'worktree', 'add', '--detach', '--', worktree, revision)

  try {
    // The existing committed fork history integrates through Git's normal merge machinery.
    git(worktree, 'merge', '--no-commit', '--no-ff', forkBase)
    const updates = overlayEdits(path => readFileSync(resolve(worktree, path), 'utf8'))
    for (const path of addedFiles) {
      const contents = readFileSync(resolve(root, path), 'utf8')
      const target = resolve(worktree, path)
      if (existsSync(target) && readFileSync(target, 'utf8') !== contents) {
        throw new Error(`Overlay cannot add ${path}: upstream already has a different file there`)
      }
      updates.set(path, contents)
    }
    for (const [path, contents] of updates) writeFileSync(resolve(worktree, path), contents)
    console.log(`Overlay stack applied to ${updates.size} files at ${worktree}`)
  } catch (error) {
    throw new Error(`${error.message}\nInspect the candidate at ${worktree}.`)
  }
}

try {
  assemble(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
