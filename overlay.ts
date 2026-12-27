#!/usr/bin/env node
// Puts the overlay on the upstream submodule and turns edits made there back into overlay files.
// The submodule's Git index holds the last applied overlay, so `git -C upstream diff` shows
// exactly the edits that `capture` has not saved yet.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { parse, stringify } from "yaml";
import { type Edit, applyEdits, captureEdits, regions } from "./lib/edits.ts";
import { applyLocale, diffLocale } from "./lib/locales.ts";

const here = import.meta.dirname;
const root = join(here, "upstream");
const dirs = { files: join(here, "overlay/files"), edits: join(here, "overlay/edits"), locales: join(here, "overlay/locales") };
const localeDir = "frontend/src/locales";

const git = (args: string[], cwd = root, ok = [0]) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (!ok.includes(result.status ?? -1)) throw new Error(`git ${args.join(" ")}\n${result.stderr}`);
  return result.stdout;
};
const lines = (text: string) => text.split("\n").filter(Boolean);
const list = (dir: string) => !existsSync(dir) ? [] : readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => posix.join(entry.parentPath.slice(dir.length + 1), entry.name))
  .sort();
const read = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : null;
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

// Upstream is moving from JavaScript to TypeScript, so a file may have changed its extension.
const siblings = (path: string) => {
  const match = /^(.*\.)([jt]s)(x?)$/.exec(path);
  return match ? [path, `${match[1]}${match[2] === "js" ? "ts" : "js"}${match[3]}`] : [path];
};

type Problem = { path: string; edits: string[] };
type Plan = { files: Map<string, string>; problems: Problem[] };

/** Everything the overlay writes on top of the upstream revision `ref`. */
function plan(ref: string): Plan {
  const tree = new Set(lines(git(["ls-tree", "-r", "--name-only", ref])));
  const show = (path: string) => git(["show", `${ref}:${path}`]);
  const files = new Map<string, string>();
  const problems: Problem[] = [];

  for (const path of list(dirs.files)) {
    if (tree.has(path)) problems.push({ path, edits: ["upstream now has a file at this path"] });
    files.set(path, readFileSync(join(dirs.files, path), "utf8"));
  }
  for (const name of list(dirs.edits)) {
    const wanted = name.replace(/\.yml$/, "");
    const path = siblings(wanted).find((candidate) => tree.has(candidate));
    const edits: Edit[] = parse(readFileSync(join(dirs.edits, name), "utf8"));
    if (!path) {
      problems.push({ path: wanted, edits: ["upstream no longer has this file"] });
      continue;
    }
    const { text, failed } = applyEdits(show(path), edits);
    if (failed.length) problems.push({ path, edits: failed });
    files.set(path, text);
  }
  for (const name of list(dirs.locales)) {
    const path = siblings(`${localeDir}/${name.replace(/\.json$/, ".js")}`).find((candidate) => tree.has(candidate));
    if (!path) problems.push({ path: name, edits: ["upstream no longer has this language"] });
    else files.set(path, applyLocale(show(path), JSON.parse(readFileSync(join(dirs.locales, name), "utf8"))));
  }
  for (const [path, text] of files) {
    if (/\.[jt]sx?$/.test(path)) files.set(path, fixImports(path, text, (file) => tree.has(file) || files.has(file)));
  }
  return { files, problems };
}

/** Relative imports of a file that upstream renamed between .js and .ts follow the rename. */
function fixImports(from: string, text: string, has: (path: string) => boolean): string {
  return text.replace(/(\bfrom\s*|\bimport\s*\(?\s*|\bmock\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g, (all, lead, quote, target) => {
    const resolved = posix.join(posix.dirname(from), target);
    if (has(resolved)) return all;
    const renamed = siblings(resolved).find(has);
    return renamed ? `${lead}${quote}${target.replace(/\.[^.]+$/, "")}${posix.extname(renamed)}${quote}` : all;
  });
}

const uncaptured = () => [
  ...lines(git(["diff", "--name-only"])),
  ...lines(git(["ls-files", "--others", "--exclude-standard"])),
];

function assertCaptured() {
  const open = uncaptured();
  if (open.length) throw new Error(`Run \`capture\` first, these edits in upstream/ are not in the overlay yet:\n  ${open.join("\n  ")}`);
}

function report(problems: Problem[], ref: string) {
  for (const { path, edits } of problems) console.error(`${path}\n  ${edits.join("\n  ")}`);
  if (problems.length) throw new Error(`The overlay does not fit ${ref}: ${problems.length} file(s).`);
}

/** Makes the working tree and the index equal to `files` on top of HEAD. Rewrites only what differs. */
function writeTree(files: Map<string, string>) {
  for (const path of lines(git(["diff", "--cached", "--name-only", "--no-renames"]))) {
    if (files.has(path)) continue;
    if (git(["ls-tree", "HEAD", path])) git(["checkout", "HEAD", "--", path]);
    else git(["rm", "-qf", path]);
  }
  for (const [path, text] of files) if (read(join(root, path)) !== text) write(join(root, path), text);
  git(["add", "-A"]);
}

function apply() {
  assertCaptured();
  const { files, problems } = plan("HEAD");
  report(problems, "HEAD");
  writeTree(files);
  console.log(`Overlay applied: ${files.size} files.`);
}

async function capture() {
  const { files, problems } = plan("HEAD");
  const changed = new Set([...uncaptured(), ...problems.map((problem) => problem.path)]);
  for (const path of changed) {
    const now = read(join(root, path));
    if (now && /^(<{7}|>{7}) /m.test(now)) throw new Error(`Conflict markers left in ${path}.`);
  }
  for (const path of [...changed].sort()) {
    const now = read(join(root, path));
    const upstream = git(["ls-tree", "HEAD", path]) ? git(["show", `HEAD:${path}`]) : null;
    if (upstream === null) {
      const file = join(dirs.files, path);
      if (now === null) rmSync(file, { force: true });
      else if (now !== files.get(path)) write(file, now);
      console.log(`${now === null ? "removed" : "saved"} overlay/files/${path}`);
      continue;
    }
    if (now === null) throw new Error(`${path} belongs to upstream. The overlay cannot delete it.`);
    if (path.startsWith(`${localeDir}/`)) {
      const file = join(dirs.locales, posix.basename(path).replace(/\.[jt]s$/, ".json"));
      const patch = diffLocale(await loadLocale(upstream), await loadLocale(now));
      if (Object.keys(patch).length) write(file, `${JSON.stringify(patch, null, 2)}\n`);
      else rmSync(file, { force: true });
      console.log(`saved ${file.slice(here.length + 1)}`);
      continue;
    }
    const old = siblings(path).map((name) => join(dirs.edits, `${name}.yml`)).find(existsSync);
    const { edits, lost } = captureEdits(upstream, hoistImports(upstream, now), old ? parse(readFileSync(old, "utf8")) : []);
    if (old) rmSync(old);
    const file = join(dirs.edits, `${path}.yml`);
    if (edits.length) write(file, stringify(edits, { lineWidth: 0, blockQuote: "literal" }).replace(/\n- /g, "\n\n- "));
    console.log(`saved overlay/edits/${path}.yml (${edits.length} edits)`);
    for (const why of lost) console.log(`  replaced an edit, its reason was: ${why}`);
  }
  const after = plan("HEAD");
  report(after.problems, "HEAD");
  writeTree(after.files);
}

/** Imports the overlay adds belong at the top: there they hang on nothing that upstream may change. */
function hoistImports(upstream: string, now: string): string {
  const line = /^import .*\bfrom (['"].*['"]);?$/gm;
  const theirs = new Map([...upstream.matchAll(line)].map(([text, from]) => [text, from]));
  const ours = [...now.matchAll(line)].map(([text]) => text);
  const changed = new Set([...theirs].filter(([text]) => !ours.includes(text)).map(([, from]) => from));
  const added = [...now.matchAll(line)].filter(([text, from]) => !theirs.has(text) && !changed.has(from)).map(([text]) => text);
  if (!added.length) return now;
  return `${added.join("\n")}\n${now.split("\n").filter((text) => !added.includes(text)).join("\n")}`;
}

async function loadLocale(source: string): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), "opengym-locale-"));
  try {
    // pt-BR spreads pt; only its own keys matter here.
    const file = join(dir, "locale.mjs");
    writeFileSync(file, source.replace(/^import (\w+) .*$/gm, "const $1 = {}"));
    return (await import(pathToFileURL(file).href)).default;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function resolveRef(ref?: string): string {
  git(["fetch", "--depth", "1", "origin", ref ?? "HEAD"]);
  return git(["rev-parse", "FETCH_HEAD"]).trim();
}

/** Moves the submodule. Where an edit no longer fits, Git merges the file and `capture` renews its edits. */
function upgrade(ref?: string) {
  assertCaptured();
  const next = resolveRef(ref);
  const before = plan("HEAD");
  const base = git(["rev-parse", "HEAD"]).trim();
  const after = plan(next);
  writeTree(new Map());
  git(["switch", "-q", "--detach", next]);
  writeTree(after.files);
  const open: string[] = [];
  for (const { path, edits } of after.problems) {
    const mine = siblings(path).map((name) => before.files.get(name)).find((text) => text !== undefined);
    const origin = siblings(path).find((name) => git(["ls-tree", base, name]));
    if (mine === undefined || !origin || !git(["ls-tree", next, path])) {
      open.push(`${path}: ${edits.join("; ")}`);
      continue;
    }
    const dir = mkdtempSync(join(tmpdir(), "opengym-merge-"));
    write(join(dir, "ours"), mine);
    write(join(dir, "base"), git(["show", `${base}:${origin}`]));
    write(join(dir, "theirs"), git(["show", `${next}:${path}`]));
    const merged = git(["merge-file", "-p", "--diff3", "-L", "overlay", "-L", "old upstream", "-L", "new upstream", "ours", "base", "theirs"], dir, [...Array(128).keys()]);
    rmSync(dir, { recursive: true, force: true });
    write(join(root, path), merged);
    open.push(`${path}: ${/^<{7} /m.test(merged) ? "conflict, resolve the markers" : "merged by Git, please read"}`);
  }
  for (const name of list(dirs.edits)) {
    const path = name.replace(/\.yml$/, "");
    const edits: Edit[] = parse(readFileSync(join(dirs.edits, name), "utf8"));
    if (!edits.some((edit) => edit.to !== undefined)) continue;
    const at = (ref: string) => {
      const file = siblings(path).find((candidate) => git(["ls-tree", ref, candidate]));
      return file ? regions(git(["show", `${ref}:${file}`]), edits) : [];
    };
    const then = at(base);
    at(next).forEach((region, i) => {
      if (region.text !== null && region.text !== then[i]?.text) open.push(`${path}: upstream changed code that the overlay replaces: ${region.edit.find!.split("\n")[0]}`);
    });
  }
  console.log(`Upstream ${base.slice(0, 9)} → ${next.slice(0, 9)}, ${after.files.size} overlay files.`);
  if (open.length) console.log(`These files need a look. Edit them in upstream/, then run \`capture\`:\n  ${open.join("\n  ")}`);
}

const [mode = "apply", arg] = process.argv.slice(2);
if (!existsSync(join(root, ".git"))) git(["submodule", "update", "--init", "--depth", "1", "upstream"], here);
if (mode === "apply") apply();
else if (mode === "capture") await capture();
else if (mode === "upgrade") upgrade(arg);
else if (mode === "check") {
  const ref = arg ? resolveRef(arg) : "HEAD";
  const { files, problems } = plan(ref);
  report(problems, arg ?? "HEAD");
  console.log(`The overlay fits ${arg ?? "the pinned upstream"}: ${files.size} files.`);
} else if (mode === "restore") {
  assertCaptured();
  writeTree(new Map());
  console.log("Submodule is plain upstream again.");
} else throw new Error("Usage: ./overlay.ts [apply | capture | check [ref] | upgrade [ref] | restore]");
