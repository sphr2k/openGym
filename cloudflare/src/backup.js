/** Grandfather, father, son. The bucket's lifecycle rules delete each prefix by age. */
export function backupKeys(time, userId) {
  const file = `${time.toISOString().slice(0, 10)}/${userId}.json`;
  return [
    `daily/${file}`,
    ...(time.getUTCDay() === 0 ? [`weekly/${file}`] : []),
    ...(time.getUTCDate() === 1 ? [`monthly/${file}`] : []),
  ];
}

async function answer(object, path) {
  const response = await object.fetch(new Request("https://internal.invalid" + path));
  if (!response.ok) throw Error(`${path} returned ${response.status}`);
  return response.json();
}

/** Copies every profile to the backup bucket, as the file that "Export backup (JSON)" saves in the app. */
export async function backUpProfiles(env, time) {
  const { ids } = await answer(env.ACCOUNTS.getByName("accounts"), "/_internal/users");
  const results = await Promise.allSettled(ids.map(async id => {
    const { state } = await answer(env.PROFILES.getByName("profile:" + id), "/api/data");
    if (!state) return;
    const body = JSON.stringify(state, null, 2);
    for (const key of backupKeys(time, id))
      await env.BACKUPS.put(key, body, { httpMetadata: { contentType: "application/json" } });
  }));
  const errors = results.filter(r => r.status === "rejected").map(r => r.reason);
  if (errors.length) throw new AggregateError(errors, `${errors.length} of ${ids.length} profile backups failed`);
}
