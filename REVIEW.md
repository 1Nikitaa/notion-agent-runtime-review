# Code Review — Agent Worker Execution Service

**Reviewer:** NIKITA CHAUHAN
**Date:** 12/18/2026

Write your findings below. For each one, a short note on where it is, why it
matters, and how you would fix it is plenty. Feel free to add or reorder
subsections as you see fit.

---

## 1. Security & Data Integrity Findings

Tenant isolation, permission bypasses, and anything that could corrupt or leak
data across workspaces.

### Finding 1.1 — The API trusts whatever workspace the caller claims to be

- **Where:** `src/http/server.ts`, the `POST /v1/tasks` handler (around
  L35–42). `workspaceId` and `workerId` are read straight from the JSON body.
  `jwtSecret` in `src/config.ts` (L14) is loaded but never used, and it falls
  back to `"dev-secret"`.
- **Impact:** There's no authentication anywhere. Anyone who can reach the
  service can submit tasks as any workspace just by putting its ID in the
  body. Every check further down (permissions, idempotency, the audit log)
  works with IDs the caller picked, so none of them actually protects a
  tenant. And if someone wires up JWT verification later but keeps the
  fallback, a production deploy that's missing `JWT_SECRET` will accept tokens
  signed with `"dev-secret"`.
- **Fix:** Authenticate at the edge (JWT or API key) and take the workspace
  from the verified token, never from the body. If the body also carries a
  workspace, reject the request when the two don't match. Pass that identity
  down explicitly instead of as loose strings. `loadConfig()` should refuse to
  start without `JWT_SECRET` outside local dev.

### Finding 1.2 — A worker from one workspace can be used by another workspace

- **Where:** `src/permissions.ts` (L19–40). The worker and the workspace are
  loaded separately, but `worker.workspaceId` is never compared to
  `workspaceId`. L29–32 only check that the workspace exists. The root cause
  is in `src/types.ts` (L56–72): no method on `DatabaseClient` takes a
  workspace, so tenant scoping is opt-in at every call site.
- **Impact:** Workspace A can submit
  `{ workspaceId: "A", workerId: "<B's worker>" }` and the check passes. B's
  worker runs with B's scopes, and with whatever access the gateway gives that
  worker. The result is saved on A's task, which A can then read. That's
  cross-tenant data exfiltration, and the audit log records it under A, so B
  never sees it.
- **Fix:** Deny when `worker.workspaceId !== workspaceId`. Better still, scope
  the query itself (`WHERE id = $1 AND workspace_id = $2`) so it can't be
  forgotten in the next caller. Longer term, the data-access layer should
  require a workspace on every call, with Postgres row-level security as a
  backstop.

### Finding 1.3 — Idempotency keys are global, so other tenants' tasks leak

- **Where:** `src/runtime/workerRuntime.ts` (L40–43) and
  `src/db/postgresClient.ts` (L65–71), where the lookup is
  `WHERE idempotency_key = $1` with no workspace. Also `src/http/server.ts`
  (L41): a missing key becomes `""`.
- **Impact:**
  - Tenant B can send a request with its own valid worker and a key that
    tenant A already used, such as a predictable `order-123`. B gets back A's
    full task: `input`, `result`, and the task ID.
  - B can also claim A's future keys in advance, so A's real requests return
    B's task and A's work never runs.
  - Every request without a key is stored as `""`. After the first one, every
    keyless request from every tenant gets that first task back.
  - Reusing a key with a different payload silently returns the old task.
- **Fix:** Make the key unique per tenant with
  `UNIQUE (workspace_id, idempotency_key)`, and look it up with both columns.
  Generate a key on the server when none is sent instead of defaulting to
  `""`. Store a hash of the request and return 409 if a key comes back with a
  different payload.

### Finding 1.4 — The scope check is a substring match

- **Where:** `src/permissions.ts` (L34):
  `allowedScopes.some(scope => action.includes(scope))`.
- **Impact:** The client controls `action`, and any action that contains a
  granted scope is allowed:
  - Scope `read` allows `thread.delete`, because "th**read**" contains it.
  - Scope `pages` allows `pages.delete`.
  - An empty-string scope matches every action.

  That's privilege escalation inside a workspace.
- **Fix:** Match exactly against a server-side list of known actions, each
  mapped to the scope it requires, and reject unknown actions with 400. Before
  enforcing it, run both checks for a release and log where they disagree,
  because existing grants may rely on the prefix behaviour.

### Finding 1.5 — Permissions aren't checked again before a task runs

- **Where:** The docstring in `src/permissions.ts` (L9–11) says the check runs
  "again before it executes". `processNextQueuedTask` in
  `src/runtime/workerRuntime.ts` (L79–130) never calls it.
- **Impact:** Disabling a worker is the obvious move during an incident, but it
  doesn't stop tasks that are already queued. Revoked scopes are ignored for
  queued work too. Because the code and its docs disagree, reviewers and
  operators will trust a protection that doesn't exist.
- **Fix:** Call `authorizeWorkerAction` again after claiming the task. If it's
  denied, mark the task `FAILED`, write a `denied` audit entry, and don't call
  the tool.

### Finding 1.6 — `GET /v1/tasks/:id` returns any tenant's task

- **Where:** `src/http/server.ts` (L47–52) and `src/db/postgresClient.ts`
  (L94–100). The query is only `WHERE id = $1`, and the caller is never
  checked.
- **Impact:** Anyone with a task ID can read its full `input` and `result`,
  which is where the sensitive data lives (fetched pages, third-party
  responses). UUIDs are hard to guess, but they leak through logs and support
  tickets, and Finding 1.3 hands them out directly.
- **Fix:** Use `WHERE id = $1 AND workspace_id = $2`, with the caller's
  authenticated workspace. Return 404 on a mismatch so the endpoint doesn't
  confirm the task exists, and return only the fields clients need.

### Finding 1.7 — The tool gateway is told nothing about the tenant

- **Where:** `src/tools/toolClient.ts` (L25–29). The request body is only
  `{ action, input }`: no workspace, no worker, no credential, no idempotency
  key. `input` is the client's JSON passed through unchecked
  (`src/http/server.ts` L40).
- **Impact:** The gateway is what actually touches customer data, but it can't
  know which tenant it's acting for. It has two options:
  - Trust IDs inside `input`, which the attacker controls.
  - Run everything with one shared credential.

  Either way, tenant isolation for side effects depends on guesses about a
  service that isn't in this PR. Without an idempotency key, the gateway also
  can't recognise a repeated call (see 2.1 and 2.2).
- **Fix:** For each task, send a short-lived signed token naming the
  workspace, worker, task and scope, plus `Idempotency-Key: <taskId>`.
  Validate `input` against a schema for each action. Authenticate the
  connection between the service and the gateway.

### Finding 1.8 — Denied requests write to the database and can pollute any tenant's audit log

- **Where:** `src/runtime/workerRuntime.ts` (L28–36). Every denied request
  inserts an audit row using the caller-supplied `workspaceId` and `action`,
  and nothing limits the request rate. Also L120–127, which always logs
  `"executed"`.
- **Impact:** An unauthenticated caller can write as many fake "denied"
  entries into any workspace's audit log as they like, burying real events.
  It's also a cheap way to fill the database, since each bad request costs one
  write. Separately, `"executed"` is logged even when the task failed (see
  2.3), so the audit log can't answer "did this actually happen?"
- **Fix:** Attribute denials to the authenticated caller, not the workspace
  named in the body. Rate-limit per credential. Write `executed` or `failed`
  based on what really happened. Make the audit table append-only for the
  service.

### Finding 1.9 — Denial messages reveal which worker IDs exist

- **Where:** `src/runtime/workerRuntime.ts` (L37) puts the reason into the
  error, and `src/http/server.ts` (L57) returns it to the client.
- **Impact:** The caller sees `worker_not_found`, `worker_disabled` or
  `scope_not_granted`. That confirms whether a worker ID exists in another
  tenant and whether it's disabled, which is useful groundwork for 1.2. The
  impact is limited if worker IDs are unguessable, but it shouldn't leak.
- **Fix:** Return one generic 403 message, and keep the specific reason in the
  server logs.

---

## 2. Concurrency & Reliability Findings

Race conditions, idempotency, retries, and state-machine correctness under many
concurrent workers.

### Finding 2.1 — Claiming isn't atomic, so one task runs on many workers

- **Where:** `src/db/postgresClient.ts` (L102–107) is a plain
  `SELECT … LIMIT 1`. It's followed by `src/runtime/workerRuntime.ts`
  (L88–91), an `UPDATE … WHERE id = $1` that never checks the current status
  (`postgresClient.ts` L121).
- **Sequence of events:**

  ```
  t0  W1: SELECT oldest QUEUED  -> task T
  t0  W2: SELECT oldest QUEUED  -> task T   (still QUEUED)
  t1  W1: UPDATE T SET RUNNING, attempts=1
  t1  W2: UPDATE T SET RUNNING, attempts=1  (no status check, succeeds)
  t2  W1: tool.call(T)  -> sends the email / writes the row
  t2  W2: tool.call(T)  -> does it again
  ```

- **Impact:** With 16 loops on each of many instances, all polling the same
  oldest row, this happens in normal operation, not just under load. Side
  effects are duplicated. `attempts` still says 1, because both workers wrote
  `attempts + 1` from the same stale value, so the duplicates are invisible.
- **Fix:** Claim the task in one statement:

  ```sql
  UPDATE tasks SET status = 'RUNNING', attempts = attempts + 1
   WHERE id = (SELECT id FROM tasks WHERE status = 'QUEUED'
               ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING …;
  ```

  Make every later write conditional too, e.g. `AND status = 'RUNNING'`.
  Note that `SqlClient` wraps a node-postgres `Pool` (`src/db/sql.ts` L7).
  Each `query()` can run on a different connection and commits on its own, so
  just adding `FOR UPDATE` to the existing SELECT won't work: the lock is gone
  before the UPDATE runs.

### Finding 2.2 — The tool call retries forever with no delay

- **Where:** `src/runtime/workerRuntime.ts` (L95–110). It's a `while (true)`
  loop that does `continue` on any `statusCode >= 400` and on timeouts. The
  `withBackoff` helper in `src/runtime/retry.ts` is never used.
- **Impact:**
  - A permanent error (400, 403, 404, 422) will never succeed, so that task
    holds its worker forever. Sixteen of them stop an instance completely,
    and any tenant can submit them on purpose.
  - There's no delay and no cap. A slow or rate-limiting gateway (503 or 429)
    gets hit in a tight loop by every worker on every instance, which stops it
    from recovering.
  - A call that timed out may actually have succeeded, so each retry can repeat
    the side effect.
- **Fix:** Treat 2xx as success. Retry 408, 429, 5xx and network errors a few
  times using `withBackoff`, passing an explicit `isRetryable` (its default
  retries everything). Fail any other 4xx straight away. When it gives up,
  mark the task `FAILED`. Send the task ID as an idempotency key so the
  retries are safe.

### Finding 2.3 — Failures are recorded as `COMPLETED`, and `FAILED` is never reached

- **Where:** `src/runtime/workerRuntime.ts` (L111–127). The `catch` logs the
  error, then falls through to `COMPLETED` and an `"executed"` audit entry.
  Also `isTimeout()` (L72–77) and `src/tools/toolClient.ts` (L32).
- **Impact:**
  - Node's `fetch` reports a refused connection as `TypeError: "fetch failed"`.
    The `ECONNREFUSED` code is on `err.cause`, not in the message, so
    `isTimeout()` doesn't match it. The task is marked as succeeded with no
    result. While the gateway is down or being deployed, every task falsely
    "completes".
  - `res.json().catch(() => null)` does the same for a non-JSON 200, such as a
    proxy's HTML error page.
  - Nothing in the code ever writes `FAILED` or `task.error`.
- **Fix:** Classify each outcome explicitly as success, retryable or permanent,
  checking `err.cause?.code` rather than the message text. Write `FAILED`,
  store the error, and audit it as `failed`. Treat a 2xx body that can't be
  parsed as a failure.

### Finding 2.4 — Duplicate submits race past the idempotency check

- **Where:** `src/runtime/workerRuntime.ts` (L40–58). It looks up the key, then
  inserts, with nothing atomic between the two. The `LIMIT 1` in
  `src/db/postgresClient.ts` (L67) suggests there's no unique index behind
  the key.
- **Sequence of events:**

  ```
  t0  client sends request (key K); it's slow
  t1  client times out and retries (key K)
  t2  req1: find K -> none      t2  req2: find K -> none
  t3  req1: INSERT task         t3  req2: INSERT task
  ```

- **Impact:** You get two tasks and, combined with 2.1, two executions. This
  is exactly the case idempotency is meant to handle. If a unique index does
  exist, the second insert fails and the client gets a 500, so it retries
  again.
- **Fix:** Add `UNIQUE (workspace_id, idempotency_key)` and insert with
  `INSERT … ON CONFLICT DO NOTHING RETURNING …`. If nothing comes back,
  select the existing row. Clean up any existing duplicate keys before adding
  the constraint, or the migration will fail.

### Finding 2.5 — Tasks get stuck in `RUNNING` forever

- **Where:** `src/runtime/workerRuntime.ts` (L88–91) sets `RUNNING` with no
  owner and no expiry, and nothing ever moves a task back out.
  `src/runtime/scheduler.ts` and `src/index.ts` don't handle shutdown.
- **Sequence of events:**

  ```
  t0  worker claims T -> RUNNING
  t1  tool.call(T) succeeds (payment taken)
  t2  deploy sends SIGTERM / process OOMs  -> COMPLETED never written
  ->  T is RUNNING forever; if someone adds "requeue stuck tasks" later,
      T runs again and the payment is taken twice
  ```

- **Impact:** Every deploy or crash strands up to 16 tasks per instance, and
  clients poll them forever. A stuck task looks exactly like a slow one.
  Calling the tool and saving the result can't happen together atomically,
  so any recovery will repeat side effects unless the gateway gets an
  idempotency key (1.7).
- **Fix:**
  - Add `lease_expires_at`, set when the task is claimed.
  - Run a periodic job that puts expired tasks back in the queue, up to a
    maximum number of attempts, then marks them `FAILED`.
  - Make the completion write check the lease, so a late worker can't
    overwrite a task that has already been reclaimed.
  - On SIGTERM, stop claiming new tasks and let in-flight ones finish.

### Finding 2.6 — The scheduler retries instantly when the database fails

- **Where:** `src/runtime/scheduler.ts` (L16–25). On an error the loop logs and
  polls again immediately. `pollIntervalMs` is only used when the queue is
  empty.
- **Impact:** During a database outage with fast errors (connection refused,
  "too many clients"), each loop fires tens of thousands of queries a second.
  Multiplied across every loop on every instance, that piles onto a database
  that's already struggling and floods the logs.
- **Fix:** Back off with jitter on the error path, and reset the delay after a
  success.

### Finding 2.7 — No limits or validation on incoming requests

- **Where:** `src/http/server.ts`. `readJson` (L13–27) buffers the whole body,
  and the body is parsed at L35–42.
- **Impact:**
  - There's no body size limit, so an unauthenticated multi-hundred-MB body is
    fully buffered in a process that also runs the workers.
  - Malformed JSON, or a body of `null`, returns 500 instead of 400. That
    inflates error alerts and invites clients to retry.
  - Missing fields become the literal string `"undefined"`, and `input` is
    never checked to be an object.
- **Fix:** Cap the body size and return 413 above it. Validate the body
  against a schema and return 400 on failure. Return 400 for malformed JSON.

### Finding 2.8 — The API and the workers share one process

- **Where:** `src/index.ts` (L21–26). Also `src/tools/toolClient.ts` (L32),
  which reads the gateway response fully into memory.
- **Impact:** A worker problem becomes an API outage. A tight retry loop (2.2),
  or one huge tool response such as a large fetched page, can slow the
  process or run it out of memory, and the API goes down with it. The two
  also can't be scaled or deployed separately.
- **Fix:** Use two entry points from the same codebase, and cap the size of
  tool responses.

### Finding 2.9 — A config typo silently starts zero workers

- **Where:** `src/config.ts` (L15–18) uses `parseInt` without checking the
  result, and `src/runtime/scheduler.ts` (L37–40) starts the loops.
- **Impact:** `WORKER_CONCURRENCY=sixteen` gives `NaN`, and the loop
  `i < NaN` never runs, so no workers start. The log still says "scheduler
  started". The instance looks healthy and processes nothing.
- **Fix:** Validate the config at startup and exit on bad values or missing
  secrets.

### Finding 2.10 — No tests, build or CI

- **Where:** The repository root has no `package.json`, `tsconfig`, tests or
  CI configuration.
- **Impact:** None of the guarantees this service exists to provide is tested:
  tenant isolation, claiming each task exactly once, and idempotency. As
  shipped, the code can't even be type-checked.
- **Fix:** Add a minimal build and test setup, then integration tests against
  a real Postgres for claiming, idempotency and tenant scoping. Each finding
  above names the scenario a test should cover.

---

## 3. Scaling & Architecture Recommendations

How you would redesign the service to handle 10M+ users and high-concurrency
agent workloads. Queueing, claiming work, idempotency, isolation, backpressure,
and observability are all fair game.

Before any real traffic:

- **Identity at the edge, tenant on every query.** Derive `workspace_id` from a
  verified credential and pass it through every layer. Every tenant-owned
  table includes `workspace_id` in its access path and its unique keys. Add
  Postgres row-level security so a forgotten `WHERE` clause fails closed
  instead of leaking.
- **An explicit task state machine, enforced in SQL.** The states are
  `QUEUED → RUNNING → COMPLETED | FAILED`, plus requeue with a `run_after`
  time. Every transition is a guarded
  `UPDATE … WHERE status = … AND lease_owner = …`. Attempt history goes in its
  own table so it isn't overwritten.
- **Atomic claiming with leases.** Use `FOR UPDATE SKIP LOCKED`, lease
  expiry, heartbeats, fencing tokens, a maximum attempt count and a
  dead-letter state. Postgres handles this well at moderate scale and keeps
  state transactional, so I wouldn't add a message broker on day one.
- **Idempotency end to end.** Combine a unique `(workspace_id, key)` plus a
  request hash at submit time with the task ID sent as an idempotency key on
  every gateway call. Delivery will be at-least-once, so side effects have to
  be idempotent. "Exactly once" comes from the two together, not from the
  queue.
- **Bounded retries that release the worker.** Classify errors and retry by
  requeueing with a backoff `run_after`, not by looping in the process. Add
  per-gateway circuit breakers.

As load grows towards 10M+ users:

- **Queue.** Once claim volume outgrows a single Postgres primary, keep
  Postgres as the source of truth for task state and dispatch through a
  durable queue (SQS, Kafka or Pub/Sub), fed by a transactional outbox so
  "row committed" and "message sent" can't disagree. Partition the tasks
  table by time, and shard by `workspace_id`. Move large inputs and results
  to object storage.
- **Fairness between tenants.** Replace the single global FIFO with
  per-tenant queues or weighted fair claiming. Add per-tenant and per-plan
  limits on queued tasks, running tasks and submission rate. Large tenants
  can get dedicated worker pools, which limits the blast radius.
- **Backpressure.** Return 429 when a tenant is over quota. Bound concurrency
  per gateway so one slow integration can't take every worker. Scale workers
  on the age of the oldest waiting task, not on CPU.
- **Isolation of side effects.** Mint short-lived, task-scoped credentials for
  the gateway, and have the gateway enforce tenancy itself. Use mTLS between
  the services.
- **Separate deployables.** Run the stateless API tier and the worker tier
  separately, with graceful shutdown on the workers. Put PgBouncer in front of
  Postgres, because per-instance connection pools across a large fleet will
  exhaust `max_connections`.
- **Observability.**
  - Structured logs carrying `task_id`, `workspace_id`, `attempt` and a trace
    ID.
  - Tracing from the API through the queue and worker to the gateway.
  - Metrics: queue depth and oldest-task age per tenant, failure rate by error
    type, gateway latency, lease expiries and dead-letter queue size.
  - An append-only audit log, written in the same transaction as the state
    change it records.

---

## Notes / Questions


- The migrations aren't in the PR. Is there a unique constraint on
  `idempotency_key`, and what indexes exist on `tasks(status, created_at)`?
  The real-world impact of 2.1 and 2.4 depends on the answers.
- What does the tool gateway do today? Does it accept an idempotency key, and
  does it enforce tenancy on its own? If it does neither, 1.7, 2.2 and 2.5
  together mean duplicated cross-tenant side effects are possible.
- What format do actions take, and is there a canonical list? The fix for 1.4
  depends on having one.
- Who calls `POST /v1/tasks`: end users through a frontend, or trusted
  internal services? That changes how much of the edge hardening belongs here
  versus in an API gateway. The tenant checks in the permission and database
  layers are needed either way.
- I assumed tasks have real external side effects (writes, API calls), as the
  brief describes. That's why I treated duplicate execution as critical
  rather than as a performance issue.
- On the plus side, every SQL query is parameterised, so I found no SQL
  injection. The interfaces are clean, which makes the code easy to test with
  fakes. `withBackoff` is a correct full-jitter implementation; it just isn't
  used yet.
- A few concurrency tests against a real Postgres would have caught 2.1–2.5:
  two workers racing for one row, duplicate submits, and a gateway returning
  500 and then 200.
