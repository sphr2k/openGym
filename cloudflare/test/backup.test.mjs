import { test } from "node:test";
import assert from "node:assert/strict";
import { AccountDO } from "../src/accounts.js";
import { backupKeys } from "../src/backup.js";
import worker from "../src/index.js";
import { context } from "./sqlite.mjs";

function fixture(profiles) {
  const accounts = new AccountDO(context().ctx, {});
  for (const id of Object.keys(profiles))
    accounts.sql.exec("INSERT INTO users(id,name,created) VALUES (?,?,'2026-11-03')", id, id);
  const saved = new Map();
  return {
    saved,
    env: {
      ACCOUNTS: { getByName: () => accounts },
      PROFILES: { getByName: name => ({ fetch: async () => profiles[name.slice("profile:".length)]() }) },
      BACKUPS: { put: async (key, body) => { saved.set(key, body); } },
    },
  };
}
const run = (env, day) => worker.scheduled({ scheduledTime: Date.parse(day + "T02:45:00Z") }, env);

test("rotations: every day, Sundays, and the first of the month", () => {
  const keys = day => backupKeys(new Date(day + "T02:45:00Z"), "u");
  assert.deepEqual(keys("2026-12-26"), ["daily/2026-12-26/u.json"]);
  assert.deepEqual(keys("2026-12-27"), ["daily/2026-12-27/u.json", "weekly/2026-12-27/u.json"]);
  assert.deepEqual(keys("2027-01-01"), ["daily/2027-01-01/u.json", "monthly/2027-01-01/u.json"]);
});

test("each profile is saved in the app's export format, and empty profiles are skipped", async () => {
  const state = { workouts: [{ id: "w", note: "Übung" }], routines: [], _rev: 3 };
  const { env, saved } = fixture({
    a: () => Response.json({ state, rev: 3 }),
    b: () => Response.json({ state: null, rev: 0 }),
  });
  await run(env, "2026-12-26");
  assert.deepEqual([...saved], [["daily/2026-12-26/a.json", JSON.stringify(state, null, 2)]]);
});

test("one unreadable profile fails the run but not the other backups", async () => {
  const { env, saved } = fixture({
    a: () => Response.json({ error: "state unreadable" }, { status: 503 }),
    b: () => Response.json({ state: { workouts: [] }, rev: 1 }),
  });
  await assert.rejects(run(env, "2026-12-26"), /1 of 2 profile backups failed/);
  assert.deepEqual([...saved.keys()], ["daily/2026-12-26/b.json"]);
});

test("the user list is not reachable from outside", async () => {
  for (const path of ["/api/_internal/users", "/_internal/users"]) {
    const response = await worker.fetch(new Request("https://gym.example" + path), {}, {});
    assert.equal(response.status, 404);
  }
});
