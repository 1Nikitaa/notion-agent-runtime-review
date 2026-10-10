import { randomUUID } from "crypto";
import {
  DatabaseClient,
  TaskRequest,
  TaskRecord,
  ToolCallResult,
} from "../types";
import { authorizeWorkerAction } from "../permissions";
import { ToolClient } from "../tools/toolClient";
import { ForbiddenError } from "../errors";

function nowIso(): string {
  return new Date().toISOString();
}

export async function submitTask(
  db: DatabaseClient,
  req: TaskRequest
): Promise<TaskRecord> {
  const auth = await authorizeWorkerAction(
    db,
    req.workspaceId,
    req.workerId,
    req.action
  );

  if (!auth.allowed) {
    await db.appendAuditLog({
      id: randomUUID(),
      workspaceId: req.workspaceId,
      workerId: req.workerId,
      action: req.action,
      outcome: "denied",
      detail: auth.reason,
      at: nowIso(),
    });
    throw new ForbiddenError(`not authorized: ${auth.reason}`);
  }

  const existing = await db.findTaskByIdempotencyKey(req.idempotencyKey);
  if (existing) {
    return existing;
  }

  const task: TaskRecord = {
    id: randomUUID(),
    workspaceId: req.workspaceId,
    workerId: req.workerId,
    action: req.action,
    input: req.input,
    status: "QUEUED",
    attempts: 0,
    idempotencyKey: req.idempotencyKey,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  const saved = await db.insertTask(task);

  await db.appendAuditLog({
    id: randomUUID(),
    workspaceId: req.workspaceId,
    workerId: req.workerId,
    action: req.action,
    outcome: "allowed",
    at: nowIso(),
  });

  return saved;
}

function isTimeout(err: unknown): boolean {
  return (
    err instanceof Error &&
    /timeout|aborted|ETIMEDOUT|ECONNRESET/i.test(err.message)
  );
}

export async function processNextQueuedTask(
  db: DatabaseClient,
  tool: ToolClient
): Promise<TaskRecord | null> {
  const task = await db.getNextQueuedTask();
  if (!task) {
    return null;
  }

  await db.updateTaskStatus(task.id, "RUNNING", {
    attempts: task.attempts + 1,
    updatedAt: nowIso(),
  });

  let result: ToolCallResult | undefined;

  try {
    while (true) {
      try {
        const response = await tool.call(task.action, task.input);
        if (response.statusCode >= 400) {
          continue;
        }
        result = response;
        break;
      } catch (err) {
        if (isTimeout(err)) {
          continue;
        }
        throw err;
      }
    }
  } catch (e) {
    console.error(`task ${task.id} execution error`, e);
  }

  const final = await db.updateTaskStatus(task.id, "COMPLETED", {
    result: result?.body,
    updatedAt: nowIso(),
  });

  await db.appendAuditLog({
    id: randomUUID(),
    workspaceId: task.workspaceId,
    workerId: task.workerId,
    action: task.action,
    outcome: "executed",
    at: nowIso(),
  });

  return final;
}
