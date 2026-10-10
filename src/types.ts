export type TaskStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED";

export interface Workspace {
  id: string;
  name: string;
  plan: "free" | "team" | "enterprise";
  createdAt: string;
}

export interface AgentWorker {
  id: string;
  workspaceId: string;
  displayName: string;
  allowedScopes: string[];
  disabled: boolean;
}

export interface TaskRequest {
  workspaceId: string;
  workerId: string;
  action: string;
  input: Record<string, unknown>;
  idempotencyKey: string;
}

export interface TaskRecord {
  id: string;
  workspaceId: string;
  workerId: string;
  action: string;
  input: Record<string, unknown>;
  status: TaskStatus;
  attempts: number;
  idempotencyKey: string;
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  workspaceId: string;
  workerId: string;
  action: string;
  outcome: "allowed" | "denied" | "executed" | "failed";
  detail?: string;
  at: string;
}

export interface ToolCallResult {
  statusCode: number;
  body: unknown;
}

export interface DatabaseClient {
  getWorker(workerId: string): Promise<AgentWorker | null>;
  getWorkspace(workspaceId: string): Promise<Workspace | null>;

  findTaskByIdempotencyKey(idempotencyKey: string): Promise<TaskRecord | null>;
  insertTask(task: TaskRecord): Promise<TaskRecord>;

  getTask(taskId: string): Promise<TaskRecord | null>;
  getNextQueuedTask(): Promise<TaskRecord | null>;
  updateTaskStatus(
    taskId: string,
    status: TaskStatus,
    patch?: Partial<TaskRecord>
  ): Promise<TaskRecord>;

  appendAuditLog(entry: AuditLog): Promise<void>;
}
