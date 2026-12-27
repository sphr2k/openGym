// Small edits to an upstream file. Each one names the code it changes and must find it exactly once.
// Whitespace does not count, and neither does .js or .ts in an import path.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Edit = {
  why?: string;
  /** Lines for the start of the file, for example imports. */
  top?: string;
  /** Lines for the end of the file. */
  end?: string;
  find?: string;
  /** With `replace`: the edit reaches from `find` to the next match of this, whatever is between. */
  to?: string;
  replace?: string;
  /** Lines to insert above or below the line where `find` begins or ends. */
  before?: string;
  after?: string;
};

export type Located = { start: number; end: number; text: string; edit?: Edit };

const TOKEN = /[\p{L}\p{N}_$]+|\S/gu;
const WORD = /[\p{L}\p{N}_$]/u;

function matcher(find: string): RegExp {
  const tokens = [...find.matchAll(TOKEN)];
  let source = "";
  tokens.forEach((token, i) => {
    const previous = tokens[i - 1]?.[0];
    if (previous) source += WORD.test(previous.at(-1)!) && WORD.test(token[0][0]) ? "\\s+" : "\\s*";
    const extension = previous === "." && /^['"]$/.test(tokens[i + 1]?.[0] ?? "") && /^[jt]s(x?)$/.exec(token[0]);
    source += extension ? `[jt]s${extension[1]}` : token[0].replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  });
  const first = tokens[0]?.[0] ?? "";
  const last = tokens.at(-1)?.[0] ?? "";
  return new RegExp(`${WORD.test(first) ? "(?<![\\p{L}\\p{N}_$])" : ""}${source}${WORD.test(last.at(-1) ?? "") ? "(?![\\p{L}\\p{N}_$])" : ""}`, "gu");
}

const matches = (text: string, find: string) => /\S/.test(find) ? [...text.matchAll(matcher(find))] : [];
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end === -1 ? text.length : end + 1;
};
const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];
const indent = (text: string, by: string, first = true) =>
  text.split("\n").map((line, i) => line && (i || first) ? by + line : line).join("\n");
const dedent = (text: string, by: string, first = true) =>
  text.split("\n").map((line, i) => i || first ? line.startsWith(by) ? line.slice(by.length) : line.trimStart() : line).join("\n");
const block = (text: string) => text.endsWith("\n") ? text : `${text}\n`;

/** Where an edit applies in `text`, or why it does not. */
export function locate(text: string, edit: Edit): Located | string {
  if (edit.top !== undefined) return { start: 0, end: 0, text: block(edit.top), edit };
  if (edit.end !== undefined) return { start: text.length, end: text.length, text: block(edit.end), edit };
  const found = matches(text, edit.find ?? "");
  if (found.length !== 1) return `${found.length} matches for: ${edit.find}`;
  const start = found[0].index;
  let end = start + found[0][0].length;
  if (edit.to !== undefined) {
    const last = matches(text, edit.to).find((match) => match.index >= start);
    if (!last) return `no match after "${edit.find}" for: ${edit.to}`;
    end = Math.max(end, last.index + last[0].length);
  }
  const by = indentAt(text, start);
  if (edit.before !== undefined) {
    const at = lineStart(text, start);
    return { start: at, end: at, text: block(indent(edit.before, by)), edit };
  }
  if (edit.after !== undefined) {
    const at = lineEnd(text, end);
    return { start: at, end: at, text: block(indent(edit.after, indentAt(text, end))), edit };
  }
  if (edit.replace === undefined) return `no change given for: ${edit.find}`;
  if (edit.replace === "") {
    const from = lineStart(text, start);
    const to = lineEnd(text, end);
    if (!text.slice(from, start).trim() && !text.slice(end, to).trim()) return { start: from, end: to, text: "", edit };
  }
  return { start, end, text: indent(edit.replace, by, false), edit };
}

/** The upstream code that edits with `to` replace without naming it. */
export const regions = (text: string, edits: Edit[]) => edits.filter((edit) => edit.to !== undefined).map((edit) => {
  const place = locate(text, edit);
  return { edit, text: typeof place === "string" ? null : text.slice(place.start, place.end) };
});

const splice = (text: string, changes: Located[]) => {
  let out = "";
  let at = 0;
  for (const change of changes) {
    out += text.slice(at, change.start) + change.text;
    at = change.end;
  }
  return out + text.slice(at);
};

function locateAll(text: string, edits: Edit[]) {
  const failed: { edit: Edit; reason: string }[] = [];
  const located: Located[] = [];
  for (const edit of edits) {
    const place = locate(text, edit);
    if (typeof place === "string") failed.push({ edit, reason: place });
    else located.push(place);
  }
  located.sort((a, b) => a.start - b.start || a.end - b.end);
  const kept: Located[] = [];
  for (const place of located) {
    const previous = kept.at(-1);
    if (previous && place.start < previous.end) failed.push({ edit: place.edit!, reason: `overlaps another edit: ${place.edit!.find}` });
    else kept.push(place);
  }
  return { located: kept, failed };
}

export function applyEdits(text: string, edits: Edit[]): { text: string; failed: string[] } {
  const { located, failed } = locateAll(text, edits);
  return { text: splice(text, located), failed: failed.map(({ reason }) => reason) };
}

/** Line hunks that turn `a` into `b`, as character ranges. */
function hunks(a: string, b: string): { a: [number, number]; b: [number, number] }[] {
  const dir = mkdtempSync(join(tmpdir(), "opengym-diff-"));
  try {
    writeFileSync(join(dir, "a"), a);
    writeFileSync(join(dir, "b"), b);
    const { stdout } = spawnSync("git", ["diff", "--no-index", "--histogram", "-U0", "a", "b"], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 });
    const offsets = (text: string) => {
      const starts = [0];
      for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
      if (starts.at(-1) !== text.length) starts.push(text.length);
      return starts;
    };
    const [ao, bo] = [offsets(a), offsets(b)];
    const range = (starts: number[], line: string, count = "1"): [number, number] => {
      const from = Number(count) ? Number(line) - 1 : Number(line);
      return [starts[from], starts[from + Number(count)]];
    };
    return [...stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)]
      .map((m) => ({ a: range(ao, m[1], m[2]), b: range(bo, m[3], m[4]) }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The edits that turn `upstream` into `now`. Edits that still hold are kept as they are. */
export function captureEdits(upstream: string, now: string, old: Edit[]): { edits: Edit[]; lost: string[] } {
  const { located, failed } = locateAll(upstream, old);
  const applied = splice(upstream, located);
  // Pieces of `applied`: where each one begins there, and the upstream range behind it.
  let shift = 0;
  const pieces = located.map((change) => {
    const from = change.start + shift;
    shift += change.text.length - (change.end - change.start);
    return { change, from, to: from + change.text.length };
  });
  const changes: (Located & { touched?: boolean })[] = located.map((change) => ({ ...change }));
  const back = (at: number) => {
    let delta = 0;
    for (const { change, to } of pieces) if (to <= at) delta += change.text.length - (change.end - change.start);
    return at - delta;
  };
  for (const hunk of hunks(applied, now)) {
    const inside = pieces.filter(({ from, to }) => from < hunk.a[1] && to > hunk.a[0] || from === hunk.a[0] && to === hunk.a[1]);
    let [from, to] = hunk.a;
    let text = now.slice(...hunk.b);
    let start = back(from);
    let end = back(to);
    for (const piece of inside) {
      if (piece.from < from) {
        text = applied.slice(piece.from, from) + text;
        [from, start] = [piece.from, piece.change.start];
      }
      if (piece.from === from) start = Math.min(start, piece.change.start);
      if (piece.to > to) {
        text += applied.slice(to, piece.to);
        to = piece.to;
      }
      if (piece.to === to) end = piece.change.end;
      const at = changes.findIndex((change) => change.edit === piece.change.edit);
      if (at !== -1) changes.splice(at, 1);
    }
    const why = inside.map((piece) => piece.change.edit?.why).find(Boolean);
    changes.push({ start, end, text, touched: true, edit: why ? { why } : undefined });
  }
  changes.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: typeof changes = [];
  for (const change of changes) {
    const previous = merged.at(-1);
    if (previous && (change.start < previous.end)) {
      const overlap = previous.end - change.start;
      merged[merged.length - 1] = { start: previous.start, end: Math.max(previous.end, change.end), text: previous.text + change.text.slice(overlap), touched: true, edit: previous.edit };
    } else merged.push(change);
  }
  // Widening an edit until it is unique can run into its neighbour. Then both become one.
  let described: Edit[][] = [];
  for (let i = 0; i < merged.length; i += 1) {
    described[i] = merged[i].touched ? describe(upstream, merged[i]) : [merged[i].edit!];
    const reach = (at: number) => described[at].map((edit) => locate(upstream, edit)).filter((place) => typeof place !== "string" && !place.edit?.top) as Located[];
    if (i && reach(i).some((place) => reach(i - 1).some((other) => place.start < other.end && other.start < Math.max(place.end, place.start + 1)))) {
      const [a, b] = merged.splice(i - 1, 2);
      const why = a.edit?.why ?? b.edit?.why;
      merged.splice(i - 1, 0, { start: a.start, end: b.end, text: a.text + upstream.slice(a.end, b.start) + b.text, touched: true, edit: why ? { why } : undefined });
      i = Math.max(-1, i - 3);
    }
  }
  const edits = described.slice(0, merged.length).flat();
  const result = applyEdits(upstream, edits);
  const plain = (text: string) => text.replace(/^[ \t]+/gm, "").replace(/\n+/g, "\n");
  if (result.failed.length || plain(result.text) !== plain(withImportsOnTop(now, edits))) {
    // Overlapping old and new edits: describe the whole difference again.
    if (!old.length) throw new Error(`Capture cannot reproduce the edited file.\n${result.failed.join("\n")}`);
    const again = captureEdits(upstream, now, []);
    return { edits: again.edits, lost: old.flatMap((edit) => edit.why ?? []) };
  }
  return { edits, lost: failed.flatMap(({ edit }) => edit.why ?? []) };
}

const IMPORT = /^import\s[^;\n]*['"];?$/;

// Imports move to the top of the file, where they need no anchor.
function withImportsOnTop(now: string, edits: Edit[]): string {
  const top = edits.flatMap((edit) => edit.top?.trimEnd() ?? []);
  let rest = now;
  for (const text of top) rest = rest.replace(`${text}\n`, () => "");
  return [...top, rest].join("\n");
}

function describe(base: string, change: Located): Edit[] {
  const note = change.edit?.why ? { why: change.edit.why } : {};
  let { start, end, text } = change;
  const removed = base.slice(start, end);
  if (removed === text) return [];
  if (!removed.trim()) {
    const body = text.replace(/\n$/, "");
    if (!body.trim()) return [];
    if (body.trim().split("\n").every((line) => IMPORT.test(line))) return [{ ...note, top: body.trim() }];
    if (end === base.length) return [{ ...note, end: body }];
    return [{ ...note, ...anchor(base, start, end, body) }];
  }
  // Narrow the change to the tokens that differ, then widen it until it is unique.
  let head = 0;
  while (head < removed.length && head < text.length && removed[head] === text[head]) head += 1;
  let tail = 0;
  while (tail < removed.length - head && tail < text.length - head && removed.at(-1 - tail) === text.at(-1 - tail)) tail += 1;
  const from = start + head;
  const to = end - tail;
  const single = !base.slice(from, to).includes("\n") && !text.slice(head, text.length - tail).includes("\n");
  if (single) {
    const line = [lineStart(base, from), lineEnd(base, to) - 1] as const;
    const stops = [...base.slice(...line).matchAll(TOKEN)].map((token) => [line[0] + token.index, line[0] + token.index + token[0].length]);
    let left = Math.max(0, stops.findLastIndex(([at]) => at < from || at === from && from < to));
    let right = stops.findIndex(([, stop]) => stop >= Math.max(to, from + 1));
    if (right === -1) right = stops.length - 1;
    for (let step = 0; step < stops.length * 2; step += 1) {
      const find = base.slice(stops[left][0], stops[right][1]);
      const covers = stops[left][0] <= from && stops[right][1] >= to;
      const size = right - left + 1;
      if (covers && size >= 4 && matches(base, find).length === 1) {
        const replace = base.slice(stops[left][0], from) + text.slice(head, text.length - tail) + base.slice(to, stops[right][1]);
        if (replace.trim() === replace) return [{ ...note, find, replace }];
      }
      if (left === 0 && right === stops.length - 1) break;
      if (step % 2 ? left > 0 : right === stops.length - 1) left -= 1;
      else right += 1;
    }
  }
  // Whole lines.
  while (matches(base, base.slice(start, end)).length !== 1) {
    if (start > 0) {
      const at = lineStart(base, start - 1);
      text = base.slice(at, start) + text;
      start = at;
    } else {
      const at = lineEnd(base, end);
      text += base.slice(end, at);
      end = at;
    }
  }
  const by = indentAt(base, start + base.slice(start, end).search(/\S/));
  const find = dedent(base.slice(start, end).replace(/^\s*\n/, "").trimEnd(), by).trimStart();
  return [{ ...note, ...shorten(base, find), replace: dedent(text.replace(/^\s*\n/, "").trimEnd(), by).trimStart() }];
}

// A long passage is named by its first and last lines.
function shorten(base: string, find: string): Edit {
  const all = find.split("\n");
  if (all.length <= 6) return { find };
  const whole = locate(base, { find, replace: "" }) as Located;
  for (let n = 1; n <= 3; n += 1) for (let m = 1; m <= 3; m += 1) {
    const edit = { find: all.slice(0, n).join("\n"), to: all.slice(-m).join("\n") };
    if (!/\w{4}/.test(edit.find) || !/\w{8}/.test(edit.to)) continue;
    const place = locate(base, { ...edit, replace: "" });
    if (typeof place !== "string" && place.start === whole.start && place.end === whole.end) return edit;
  }
  return { find };
}

// An insertion hangs on the closest line that is unique in the file.
function anchor(base: string, start: number, end: number, body: string): Edit {
  let above = start;
  let below = end;
  for (;;) {
    if (above > 0) {
      above = lineStart(base, above - 1);
      const find = base.slice(above, start).trim();
      if (matches(base, find).length === 1) {
        const last = base.slice(0, start).trimEnd().length;
        return { find: dedent(find, indentAt(base, above)), after: dedent(body, indentAt(base, last)) };
      }
    }
    if (below < base.length) {
      below = lineEnd(base, below);
      const find = base.slice(end, below).trim();
      const at = end + base.slice(end).search(/\S/);
      if (matches(base, find).length === 1) return { find: dedent(find, indentAt(base, at)), before: dedent(body, indentAt(base, at)) };
    }
    if (above === 0 && below >= base.length) throw new Error("No unique line to hang an insertion on.");
  }
}
