import app from "./app";

const manifest = app.manifest; // readonly lugas-manifest-v1 object
console.log(manifest.routes.length, manifest.modules);
