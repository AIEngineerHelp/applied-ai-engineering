// On a serverless host, every console render and every state change "kicks" the workers: if a run
// needs one, a short-lived worker starts in the background of this request (Next's after()), which
// keeps the function alive until it stops. Console pages refresh every 1.5 s while open, so a run
// whose worker was killed is taken over as soon as its lease expires. Off unless SERVERLESS_WORKERS=1.
import { after } from "next/server";
import { serverlessConfig } from "./config.ts";
import type { Db } from "./db/pool.ts";
import { autoReleaseKillSwitch, drain, workSoon } from "./drain.ts";
import { log } from "./log.ts";

let draining: Promise<void> | undefined;

export async function kick(db: Db): Promise<void> {
  if (!serverlessConfig().enabled) return;
  try {
    await autoReleaseKillSwitch(db);
    if (draining || !(await workSoon(db))) return;
    draining = drain(db)
      .catch((error) => log("error", "serverless worker failed", { error: String(error) }))
      .finally(() => (draining = undefined));
    after(() => draining);
  } catch (error) {
    log("error", "kick failed", { error: String(error) });
  }
}
