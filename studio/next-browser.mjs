// Fixed local Studio entry point. Load .env as data without putting --env-file
// in execArgv, which Next forwards to build workers through NODE_OPTIONS.
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2];
if (!["build", "start"].includes(mode)) process.exit(2);
process.loadEnvFile(path.join(root, ".env"));
process.env.NODE_ENV = "production";
process.env.AGNG_CERG_LOCAL_OWNER = "true";
process.env.CERG_WEB_ORIGIN = "http://127.0.0.1:3000";
process.env.CERG_WEB_RUNTIME_VERSION = "1.3.2";
process.env.NEXT_TELEMETRY_DISABLED = "1";
process.chdir(path.join(root, "apps/web"));
const next = path.join(root, "apps/web/node_modules/next/dist/bin/next");
const args =
  mode === "build"
    ? ["build", "--webpack"]
    : ["start", "--hostname", "127.0.0.1", "--port", "3000"];
process.argv = [process.execPath, next, ...args];
await import(pathToFileURL(next).href);
