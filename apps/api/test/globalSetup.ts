import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

export default function setup(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  process.env.DATABASE_URL ??= "postgres://postgres:postgres@localhost:5432/vero_test";
  execFileSync("bash", [path.join(root, "scripts/db-reset-local.sh")], { stdio: "pipe", env: process.env });
}
