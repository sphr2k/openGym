import { bindings, defineConfig, exports, triggers } from "cf/config";

const appOrigin = "https://opengym.janwerner.de";
const name = "opengym";

// One Worker serves the app and the MCP endpoint, each on its own hostname, and owns the
// SQLite Durable Objects with every account and profile.
export default defineConfig({
  worker: {
    name,
    workersDev: false,
    previewUrls: false,
    compatibilityDate: "2026-11-03",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/index.js",
    observability: { enabled: true },
    // The MCP hostname must never serve the app's assets.
    assets: { runWorkerFirst: true },
    exports: {
      AccountDO: exports.durableObject({ storage: "sqlite" }),
      ProfileDO: exports.durableObject({ storage: "sqlite" }),
    },
    // Nightly profile backup.
    triggers: [triggers.scheduled({ schedule: "45 2 * * *" })],
    env: {
      ALLOW_GUEST: bindings.text("true"),
      FIRST_USER_ADMIN: bindings.text("false"),
      MCP_HOSTNAME: bindings.text("opengym-mcp.janw.eu"),
      // Passkeys belong to this origin.
      APP_ORIGIN: bindings.text(appOrigin),
      RP_ID: bindings.text(new URL(appOrigin).hostname),
      MCP_UPSTREAM_TOKEN: bindings.secret(),
      BACKUPS: bindings.r2({ name: "opengym-backups" }),
      MEDIA: bindings.r2({ name: "opengym" }),
      ACCOUNTS: bindings.durableObject({ worker: name, exportName: "AccountDO" }),
      PROFILES: bindings.durableObject({ worker: name, exportName: "ProfileDO" }),
      ASSETS: bindings.assets(),
    },
  },
});
