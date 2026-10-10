import { DatabaseClient } from "../types";
import { ToolClient } from "../tools/toolClient";
import { processNextQueuedTask } from "./workerRuntime";
import { log } from "../logger";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWorkerLoop(
  id: number,
  db: DatabaseClient,
  tool: ToolClient,
  pollIntervalMs: number
): Promise<void> {
  while (true) {
    try {
      const task = await processNextQueuedTask(db, tool);
      if (!task) {
        await sleep(pollIntervalMs);
      }
    } catch (e) {
      log.error("worker loop error", { worker: id, error: String(e) });
    }
  }
}

/**
 * Starts `concurrency` worker loops against the shared database and tool client.
 */
export function startScheduler(
  db: DatabaseClient,
  tool: ToolClient,
  concurrency: number,
  pollIntervalMs: number
): void {
  for (let i = 0; i < concurrency; i++) {
    void runWorkerLoop(i, db, tool, pollIntervalMs);
  }
  log.info("scheduler started", { concurrency });
}
