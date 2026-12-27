// Extra or changed strings of a language pack, by their English key. null removes a string.
export type LocalePatch = Record<string, unknown>;

export function applyLocale(source: string, patch: LocalePatch): string {
  let text = source;
  const added: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const name = JSON.stringify(key);
    const line = new RegExp(`^  (${escape(name)}|${escape(quote(key))}): .*\\n`, "m");
    const entry = value === null ? "" : `  ${name}: ${JSON.stringify(value)},\n`;
    if (line.test(text)) text = text.replace(line, () => entry);
    else if (entry) added.push(entry);
  }
  const close = text.indexOf("\n}") + 1;
  const body = text.slice(0, close).trimEnd();
  return `${body}${/[,{]$/.test(body) ? "" : ","}\n${added.join("")}${text.slice(close)}`;
}

export function diffLocale(before: Record<string, unknown>, after: Record<string, unknown>): LocalePatch {
  const patch: LocalePatch = {};
  for (const key of Object.keys(before)) if (!(key in after)) patch[key] = null;
  for (const [key, value] of Object.entries(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(value)) patch[key] = value;
  }
  return patch;
}

const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
const quote = (text: string) => `'${text.replace(/[\\']/g, "\\$&")}'`;
