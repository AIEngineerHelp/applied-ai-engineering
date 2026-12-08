// Test runs write their git workspaces to the OS temp folder, not to runs/.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SDLC_RUNS_DIR ??= mkdtempSync(join(tmpdir(), "agentic-sdlc-test-"));
