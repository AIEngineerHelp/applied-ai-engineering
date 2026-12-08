// Zero-setup local Postgres: a real PostgreSQL 18 server from the embedded-postgres package
// (platform binaries installed by npm, no Docker, no Homebrew). The console and several worker
// processes connect to it over TCP on 127.0.0.1, exactly as they would to Neon or RDS.
//
// Why not PGlite here: PGlite is a single-connection database. Its socket server multiplexes
// clients onto one backend, and in this example's crash tests a worker killed mid-query left that
// shared backend in a state where another client's SELECT came back empty. A durable-execution
// service whose point is surviving SIGKILL needs a server with real per-connection sessions.
import { mkdirSync, existsSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

export interface LocalDb {
  url: string;
  port: number;
  stop: () => Promise<void>;
}

const USER = "durable";
const PASSWORD = "durable-local";

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Starts Postgres on 127.0.0.1. With a dataDir the data persists between runs; without one a
 * throwaway cluster is created in the OS temp folder (tests, the chaos suite) and removed on stop.
 */
export async function startLocalDb(options: { dataDir?: string; port?: number } = {}): Promise<LocalDb> {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const persistent = Boolean(options.dataDir);
  const databaseDir = options.dataDir ?? join(mkdtempSync(join(tmpdir(), "durable-agents-pg-")), "data");
  const fresh = !existsSync(join(databaseDir, "PG_VERSION"));
  if (persistent) mkdirSync(join(databaseDir, ".."), { recursive: true });
  const port = options.port ?? (await freePort());
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    user: USER,
    password: PASSWORD,
    persistent,
    autoRehydrateSymlinks: true,
    // Listen on loopback only, and allow enough connections for the console plus several workers.
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "max_connections=200", "-c", "fsync=" + (persistent ? "on" : "off")],
    onLog: () => {},
    onError: (e) => {
      if (process.env.LOG_DEBUG) console.error(e);
    },
  });
  if (fresh) await pg.initialise();
  await pg.start();
  return {
    port,
    url: `postgres://${USER}:${PASSWORD}@127.0.0.1:${port}/postgres?sslmode=disable`,
    stop: () => pg.stop(),
  };
}
