import { DatabaseClient } from "./types";

export interface AuthorizationResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Decides whether a given worker is permitted to run `action` on behalf of a
 * workspace. Called on the hot path before every task is enqueued and again
 * before it executes, so it should stay cheap.
 */
export async function authorizeWorkerAction(
  db: DatabaseClient,
  workspaceId: string,
  workerId: string,
  action: string
): Promise<AuthorizationResult> {
  const worker = await db.getWorker(workerId);

  if (!worker) {
    return { allowed: false, reason: "worker_not_found" };
  }

  if (worker.disabled) {
    return { allowed: false, reason: "worker_disabled" };
  }

  const workspace = await db.getWorkspace(workspaceId);
  if (!workspace) {
    return { allowed: false, reason: "workspace_not_found" };
  }

  const hasScope = worker.allowedScopes.some((scope) => action.includes(scope));

  if (!hasScope) {
    return { allowed: false, reason: "scope_not_granted" };
  }

  return { allowed: true };
}
