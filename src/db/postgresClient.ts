import {
  AgentWorker,
  AuditLog,
  DatabaseClient,
  TaskRecord,
  TaskStatus,
  Workspace,
} from "../types";
import { SqlClient } from "./sql";

const TASK_COLUMNS =
  "id, workspace_id, worker_id, action, input, status, attempts, idempotency_key, result, error, created_at, updated_at";

function rowToTask(row: Record<string, unknown>): TaskRecord {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    workerId: row.worker_id as string,
    action: row.action as string,
    input: (row.input as Record<string, unknown>) ?? {},
    status: row.status as TaskStatus,
    attempts: Number(row.attempts ?? 0),
    idempotencyKey: row.idempotency_key as string,
    result: row.result,
    error: row.error as string | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export class PostgresDatabaseClient implements DatabaseClient {
  constructor(private sql: SqlClient) {}

  async getWorker(workerId: string): Promise<AgentWorker | null> {
    const res = await this.sql.query(
      "SELECT id, workspace_id, display_name, allowed_scopes, disabled FROM workers WHERE id = $1",
      [workerId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id as string,
      workspaceId: row.workspace_id as string,
      displayName: row.display_name as string,
      allowedScopes: (row.allowed_scopes as string[]) ?? [],
      disabled: Boolean(row.disabled),
    };
  }

  async getWorkspace(workspaceId: string): Promise<Workspace | null> {
    const res = await this.sql.query(
      "SELECT id, name, plan, created_at FROM workspaces WHERE id = $1",
      [workspaceId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id as string,
      name: row.name as string,
      plan: row.plan as Workspace["plan"],
      createdAt: row.created_at as string,
    };
  }

  async findTaskByIdempotencyKey(idempotencyKey: string): Promise<TaskRecord | null> {
    const res = await this.sql.query(
      `SELECT ${TASK_COLUMNS} FROM tasks WHERE idempotency_key = $1 LIMIT 1`,
      [idempotencyKey]
    );
    return res.rows[0] ? rowToTask(res.rows[0]) : null;
  }

  async insertTask(task: TaskRecord): Promise<TaskRecord> {
    await this.sql.query(
      `INSERT INTO tasks
        (id, workspace_id, worker_id, action, input, status, attempts, idempotency_key, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        task.id,
        task.workspaceId,
        task.workerId,
        task.action,
        JSON.stringify(task.input),
        task.status,
        task.attempts,
        task.idempotencyKey,
        task.createdAt,
        task.updatedAt,
      ]
    );
    return task;
  }

  async getTask(taskId: string): Promise<TaskRecord | null> {
    const res = await this.sql.query(
      `SELECT ${TASK_COLUMNS} FROM tasks WHERE id = $1`,
      [taskId]
    );
    return res.rows[0] ? rowToTask(res.rows[0]) : null;
  }

  async getNextQueuedTask(): Promise<TaskRecord | null> {
    const res = await this.sql.query(
      `SELECT ${TASK_COLUMNS} FROM tasks WHERE status = 'QUEUED' ORDER BY created_at ASC LIMIT 1`
    );
    return res.rows[0] ? rowToTask(res.rows[0]) : null;
  }

  async updateTaskStatus(
    taskId: string,
    status: TaskStatus,
    patch: Partial<TaskRecord> = {}
  ): Promise<TaskRecord> {
    const res = await this.sql.query(
      `UPDATE tasks
         SET status = $2,
             attempts = COALESCE($3, attempts),
             result = COALESCE($4, result),
             error = COALESCE($5, error),
             updated_at = $6
       WHERE id = $1
       RETURNING ${TASK_COLUMNS}`,
      [
        taskId,
        status,
        patch.attempts ?? null,
        patch.result !== undefined ? JSON.stringify(patch.result) : null,
        patch.error ?? null,
        patch.updatedAt ?? new Date().toISOString(),
      ]
    );
    return rowToTask(res.rows[0]);
  }

  async appendAuditLog(entry: AuditLog): Promise<void> {
    await this.sql.query(
      `INSERT INTO audit_logs (id, workspace_id, worker_id, action, outcome, detail, at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        entry.id,
        entry.workspaceId,
        entry.workerId,
        entry.action,
        entry.outcome,
        entry.detail ?? null,
        entry.at,
      ]
    );
  }
}
