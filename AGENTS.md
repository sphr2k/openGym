# AGENTS.md

`upstream/` is somebody else's repository. Read [README.md](README.md) for the layout and commands,
and `upstream/CLAUDE.md` for upstream's code.

- **No patches, no fork.** Never commit inside `upstream/`, and commit no `.patch` files. Every change
  to upstream lives in `overlay/`. Edit the file in `upstream/`, then run `mise run capture`.
- **Hooks in edits, logic in files.** An edit calls our code; the code sits in its own file under
  `overlay/files/`, such as `components/WorkoutExtras.jsx` or `lib/forecast-progression.ts`. An edit
  longer than a few lines is a sign that something belongs in a file.
- **Upstream unused is fine.** Leave code that our edits make unused. Removing it only adds edits.
- **Settings before edits.** What a setting of the app already does needs no edit. Do not change
  defaults for new profiles: there is one user, and the profile has its settings.
- **Upstream tests stay as they are.** Our tests go into `*.overlay.test.*` under `overlay/files/`. An
  upstream test that fails because of a deliberate change goes into `overlay/upstream-tests.yml`.
- **`upstream/api` and `upstream/mcp` have no edits.** The Worker imports them. Our MCP tools and what
  we add to upstream's are in `worker/src/mcp/`.
- **Only the web app ships.** The native apps, watches, widgets, Docker images and the AI coach are not
  used here.
- **Exercise media** are licensed: 180 px only, never larger, never given to an AI tool.
- **A push to `main` deploys.** Ask before merging. GitHub knows this repository as a fork of upstream, so
  always name it: `gh pr create -R sphr2k/openGym`.
- Text the user sees is plain and human, without em dashes. Strings are English in the code and German
  in `overlay/locales/de.json`.
