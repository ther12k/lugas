const loaders = {
  import: () => import("./entries/import"),
  minimal: () => import("./entries/minimal"),
  policy: () => import("./entries/policy"),
  combined: () => import("./entries/combined"),
};

export type Profile = keyof typeof loaders;
export const profiles = Object.keys(loaders) as Profile[];

async function probe(profile: Profile) {
  const entry = await loaders[profile]();
  const startupNs = Bun.nanoseconds();
  const rssBytes = process.memoryUsage().rss;

  if (profile === "import") {
    if ("app" in entry || [entry.defineApp, entry.route, entry.text].some(value => typeof value !== "function")) {
      throw new Error("Unexpected root import");
    }
  } else {
    if (!("app" in entry)) throw new Error(`Missing app for ${profile}`);
    const { manifest, prepared } = entry.app;
    const routes = manifest.routes.map(record => `${record.method} ${record.path}`);
    const policy = profile === "policy";
    const combined = profile === "combined";
    if (routes.join(",") !== (combined ? "GET /,GET /openapi.json" : "GET /") ||
        Boolean(prepared.cors) !== policy || Boolean(prepared.secureHeaders) !== policy ||
        Boolean(prepared.compression) !== combined || Boolean(prepared.etag) !== combined ||
        (combined ? prepared.logging?.access !== true : prepared.logging !== undefined)) {
      throw new Error(`Unexpected compiled configuration for ${profile}`);
    }
  }
  console.log(JSON.stringify({ profile, startupNs, rssBytes, bun: Bun.version, revision: Bun.revision }));
}

if (import.meta.main) {
  const profile = profiles.find(name => name === Bun.argv[2]);
  if (!profile || Bun.argv.length !== 3) throw new Error("Expected one known footprint profile");
  await probe(profile);
}
