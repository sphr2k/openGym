import { bindings, defineConfig, exports, triggers } from "cf/config";

// Production is the existing personal deployment. Its Worker and Durable Object names
// identify the existing runtime and SQLite state.
// Keep `staging` as an alias for existing Workers Builds jobs until updated.
export default defineConfig(({ mode }) => {
  const production = mode === "production" || mode === "staging";
  const canonical = mode === "canonical";
  const personal = production || canonical;
  const appOrigin = "https://opengym.janwerner.de";
  const name = canonical ? "opengym" : production ? "opengym-mcp" : "opengym-cloudflare";
  // The personal Worker serves the app, but the original Worker owns its SQLite namespaces.
  const storageWorker = personal ? "opengym" : name;
  return {
    worker: {
      name,
      ...(personal ? { workersDev: false, previewUrls: false } : {}),
      compatibilityDate: "2026-11-03",
      compatibilityFlags: ["nodejs_compat"],
      entrypoint: "./src/index.js",
      observability: { enabled: true },
      assets: { runWorkerFirst: personal ? true : ["/api/*"] },
      // Existing classes in both runtimes are backed by SQLite. These
      // declarations preserve class names and existing DO namespaces.
      exports: {
        AccountDO: exports.durableObject({ storage: "sqlite" }),
        ProfileDO: exports.durableObject({ storage: "sqlite" }),
      },
      // Nightly profile backup. Only the Worker that owns the storage runs it.
      ...(canonical ? { triggers: [triggers.scheduled({ schedule: "45 2 * * *" })] } : {}),
      env: {
        ALLOW_GUEST: bindings.text("true"),
        FIRST_USER_ADMIN: bindings.text("false"),
        ...(production ? { MCP_HOSTNAME: bindings.text("opengym-mcp.janw.eu") } : {}),
        ...(canonical ? {
          APP_ORIGIN: bindings.text(appOrigin),
          RP_ID: bindings.text(new URL(appOrigin).hostname),
          BACKUPS: bindings.r2({ name: "opengym-backups" }),
        } : {}),
        MEDIA: bindings.r2({
          name: personal ? "opengym" : "opengym-media",
        }),
        ACCOUNTS: bindings.durableObject({ worker: storageWorker, exportName: "AccountDO" }),
        PROFILES: bindings.durableObject({ worker: storageWorker, exportName: "ProfileDO" }),
        ASSETS: bindings.assets(),
      },
    },
  };
});
