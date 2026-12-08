// Absolute paths inside the example, resolved from this file so scripts, tests and Next.js agree.
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const PACK_DIR = join(ROOT, "agent-pack");
export const AGENTS_DIR = join(PACK_DIR, "agents");
export const SAMPLE_APP_DIR = join(ROOT, "sample-app");
export const FIXTURES_DIR = join(ROOT, "fixtures");
export const RUNS_DIR = process.env.SDLC_RUNS_DIR ?? join(ROOT, "runs");
export const RESULTS_FILE = join(ROOT, "results", "offline.json");
