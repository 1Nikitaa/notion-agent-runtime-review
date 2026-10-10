export interface ServiceConfig {
  databaseUrl: string;
  jwtSecret: string;
  toolTimeoutMs: number;
  workerConcurrency: number;
  pollIntervalMs: number;
  port: number;
}

export function loadConfig(): ServiceConfig {
  return {
    databaseUrl:
      process.env.DATABASE_URL || "postgres://tidepool:tidepool@localhost/agents",
    jwtSecret: process.env.JWT_SECRET || "dev-secret",
    toolTimeoutMs: parseInt(process.env.TOOL_TIMEOUT_MS || "30000", 10),
    workerConcurrency: parseInt(process.env.WORKER_CONCURRENCY || "16", 10),
    pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || "250", 10),
    port: parseInt(process.env.PORT || "8080", 10),
  };
}
