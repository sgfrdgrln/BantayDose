import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

loadEnvFile(".env.presentation");

const next = new URL("../node_modules/next/dist/bin/next", import.meta.url);
const build = process.argv[2] === "build";
const args = build ? ["build", ...process.argv.slice(3)] : ["dev", "--hostname", "127.0.0.1", ...process.argv.slice(2)];
process.argv.splice(1, process.argv.length - 1, fileURLToPath(next), ...args);
await import(next.href);
