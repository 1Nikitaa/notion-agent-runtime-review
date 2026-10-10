import { loadConfig } from "./config";
import { PostgresDatabaseClient } from "./db/postgresClient";
import { SqlClient } from "./db/sql";
import { HttpToolClient } from "./tools/toolClient";
import { startScheduler } from "./runtime/scheduler";
import { buildServer } from "./http/server";
import { log } from "./logger";

declare function createPgClient(databaseUrl: string): SqlClient;

function main(): void {
  const config = loadConfig();

  const sql = createPgClient(config.databaseUrl);
  const db = new PostgresDatabaseClient(sql);
  const tool = new HttpToolClient({
    baseUrl: process.env.TOOL_GATEWAY_URL || "http://tool-gateway:9000",
    timeoutMs: config.toolTimeoutMs,
  });

  startScheduler(db, tool, config.workerConcurrency, config.pollIntervalMs);

  const server = buildServer(db);
  server.listen(config.port, () => {
    log.info("http server listening", { port: config.port });
  });
}

main();
