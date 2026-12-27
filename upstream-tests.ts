#!/usr/bin/env node
// Runs upstream's frontend tests, and ours beside them, with the overlay applied. Upstream's test
// files stay as they are: a test that fails because this fork changes what it checks is listed in
// overlay/upstream-tests.yml. `--accept` rewrites that list from the run and keeps the reasons.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parse, stringify } from "yaml";

type Listed = Record<string, { why: string; tests: string[] }>;
type Report = { testResults: { name: string; message: string; assertionResults: { fullName: string; status: string; failureMessages: string[] }[] }[] };

const here = import.meta.dirname;
const frontend = join(here, "upstream/frontend");
const listFile = join(here, "overlay/upstream-tests.yml");
const listed: Listed = parse(readFileSync(listFile, "utf8")) ?? {};

const dir = mkdtempSync(join(tmpdir(), "opengym-tests-"));
const out = join(dir, "report.json");
spawnSync("npx", ["vitest", "run", "--silent", "--test-timeout=30000", "--reporter=dot", "--reporter=json", `--outputFile.json=${out}`], { cwd: frontend, stdio: "ignore" });
const report: Report = JSON.parse(readFileSync(out, "utf8"));
rmSync(dir, { recursive: true, force: true });

const failed: Record<string, Map<string, string>> = {};
let total = 0;
for (const file of report.testResults) {
  const name = relative(frontend, file.name);
  total += file.assertionResults.length;
  const tests = file.assertionResults.filter((test) => test.status === "failed").map((test) => [test.fullName, test.failureMessages[0] ?? ""] as const);
  if (!file.assertionResults.length) tests.push(["the whole file", file.message]);
  if (tests.length) failed[name] = new Map(tests);
}

if (process.argv.includes("--accept")) {
  const next: Listed = {};
  for (const name of Object.keys(failed).sort()) next[name] = { why: listed[name]?.why ?? "TODO", tests: [...failed[name].keys()].sort() };
  const head = readFileSync(listFile, "utf8").match(/^(#.*\n)*/)?.[0] ?? "";
  writeFileSync(listFile, head + stringify(next, { lineWidth: 0 }));
  console.log(`Listed ${Object.values(next).reduce((n, { tests }) => n + tests.length, 0)} tests.`);
} else {
  const known = (name: string, test: string) => listed[name]?.tests.includes(test);
  const unexpected = Object.entries(failed).flatMap(([name, tests]) => [...tests].filter(([test]) => !known(name, test)).map(([test, message]) => `${name}: ${test}\n${message.split("\n").slice(0, 12).join("\n")}`));
  const passing = Object.entries(listed).flatMap(([name, { tests }]) => tests.filter((test) => !failed[name]?.has(test)).map((test) => `${name}: ${test}`));
  if (passing.length) console.log(`Listed in overlay/upstream-tests.yml, but not failing (any more):\n  ${passing.join("\n  ")}`);
  if (unexpected.length) {
    console.error(`${unexpected.join("\n\n")}\n\n${unexpected.length} of ${total} tests fail unexpectedly.`);
    process.exit(1);
  }
  console.log(`${total} frontend tests, as expected.`);
}
