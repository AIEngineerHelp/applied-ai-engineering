// Environment for processes that run the pull request's code (its tests and its server).
// In live mode that code was partly written by a model, so it must not inherit this process's
// environment: GEMINI_API_KEY and any other secret loaded from .env would be readable by it.
// Only what node needs to start is passed through (not HOME, so ~/.ssh and friends are not
// pointed at).
//
// Clearing the environment does not stop code from reading files. The sample server therefore
// also runs under Node's permission model (sandboxArgs): it can read only its own work tree and
// cannot write or spawn processes. The tests cannot: Node refuses to collect coverage under the
// permission model unless file writes are unrestricted, and gate 1 needs coverage. So in live
// mode, model-written tests run as your user and can read anything you can. Run live mode in a
// container or VM with no secrets mounted if that matters to you (see the README).
import { realpathSync } from "node:fs";

const PASS = ["PATH", "TMPDIR", "TMP", "TEMP", "LANG", "SystemRoot", "ComSpec"];

export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const key of PASS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { NODE_ENV: "development", ...env, ...extra };
}

/** Node flags that confine a process to reading its own work tree, with network access for the server. */
export function sandboxArgs(work: string): string[] {
  return ["--permission", `--allow-fs-read=${realpathSync(work)}`, "--allow-net"];
}
