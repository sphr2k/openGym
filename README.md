# openGym

My openGym: [upstream](https://github.com/DuarteSantos8/openGym) as an unmodified submodule, my
changes as an overlay on top, and a Cloudflare Worker as the server. The Worker `opengym` serves the
web app at `opengym.janwerner.de` and the MCP endpoint at `opengym-mcp.janw.eu`.

| Path | What it is |
|---|---|
| `upstream/` | Submodule, pinned to an upstream commit. |
| `overlay/files/` | Files of our own, at the path they get in `upstream/`. |
| `overlay/edits/` | Small edits to upstream files, one `.yml` per file. |
| `overlay/locales/` | Our German strings. |
| `overlay/upstream-tests.yml` | Upstream tests that fail on purpose, each file with its reason. |
| `worker/` | The Worker: app server, storage, nightly backup, MCP tools ([README](worker/README.md)). |
| `tools/exercise-families/` | Generates the short exercise names of the workout chips from the catalogue. |

## Work on it

```sh
git clone --recurse-submodules --shallow-submodules https://github.com/sphr2k/openGym.git
mise run install    # overlay on the submodule, dependencies
mise run check      # types, frontend tests, Worker tests
mise run build      # what Cloudflare runs
```

Change upstream files in `upstream/`, then save the change as an overlay:

```sh
git -C upstream diff      # what is not saved yet
mise run capture          # writes overlay/, the diff is empty again
```

An edit looks like this. `find` is a piece of upstream code that occurs once; line breaks, spaces and
the `.js`/`.ts` in import paths do not matter.

```yaml
- find: .sessionTarget ? null
  replace: .sessionTarget || extras.adaptive ? null

- find: "{loadLine(String(i))}"      # or `before`; `top` and `end` for the file's ends
  after: <AdaptiveSuggestion x={extras} />

- find: "<div style={{ height: 12 }} />"
  to: exDone + '/' + A.entries.length)}      # everything from `find` to here
  replace: <WorkoutEnd />
```

## Update upstream

```sh
mise run upgrade            # upstream's latest commit, or `mise run upgrade v1.5.0`
```

The overlay moves along by itself where its edits still fit, also when upstream renamed a file from
`.js` to `.ts`. For the rest Git merges the file and the command lists it: resolve the markers in
`upstream/`, run `mise run capture`, then `mise run check`. Commit `upstream` and `overlay/` together.
A test in the output that fails because of a deliberate change goes on the list with
`node upstream-tests.ts --accept`; write its reason. When upstream added or renamed exercises, run
`node tools/exercise-families/classify.mjs`.

## Deploy

Every merge to `main` deploys: Cloudflare Workers Builds runs `./build.sh` and then
`npm run deploy --prefix worker`.

The code is AGPL-3.0-or-later like upstream's. The exercise media are licensed separately, see
`upstream/NOTICE.md`.
