// Starts the sample app from a working tree on a free port, for the browser-based gates.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { childEnv, sandboxArgs } from "./child-env.ts";

export interface RunningApp {
  url: string;
  stop: () => Promise<void>;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export async function startApp(work: string, timeoutMs = 15_000): Promise<RunningApp> {
  const port = await freePort();
  const child: ChildProcess = spawn(process.execPath, [...sandboxArgs(work), "--experimental-strip-types", "--no-warnings", join(realpathSync(work), "server.ts")], {
    cwd: work,
    env: childEnv({ PORT: String(port), LOG_SPANS: "0" }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (d) => (output += d));
  child.stderr?.on("data", (d) => (output += d));
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`sample app exited: ${output.slice(-500)}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status < 500) break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (Date.now() >= deadline) {
    child.kill();
    throw new Error(`sample app did not start: ${output.slice(-500)}`);
  }
  return {
    url,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}
