import { createServer, IncomingMessage, ServerResponse } from "http";
import { DatabaseClient, TaskRequest } from "../types";
import { submitTask } from "../runtime/workerRuntime";
import { AppError } from "../errors";
import { log } from "../logger";

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

export function buildServer(db: DatabaseClient) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");

      if (req.method === "POST" && url.pathname === "/v1/tasks") {
        const body = await readJson(req);
        const taskReq: TaskRequest = {
          workspaceId: String(body.workspaceId),
          workerId: String(body.workerId),
          action: String(body.action),
          input: (body.input as Record<string, unknown>) ?? {},
          idempotencyKey: String(body.idempotencyKey ?? ""),
        };
        const task = await submitTask(db, taskReq);
        return send(res, 202, task);
      }

      const taskMatch = url.pathname.match(/^\/v1\/tasks\/([^/]+)$/);
      if (req.method === "GET" && taskMatch) {
        const task = await db.getTask(taskMatch[1]);
        if (!task) return send(res, 404, { error: "not_found" });
        return send(res, 200, task);
      }

      send(res, 404, { error: "not_found" });
    } catch (e) {
      if (e instanceof AppError) {
        return send(res, e.httpStatus, { error: e.code, message: e.message });
      }
      log.error("unhandled request error", { error: String(e) });
      send(res, 500, { error: "internal" });
    }
  });
}
