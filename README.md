# Agent Worker Execution Service

> This repository is a prototype used for our technical assessment.

A service that runs automated tasks inside customer workspaces: a workspace
submits a task over HTTP, the task is queued, and a pool of agent workers later
picks it up and executes it against an external tool gateway. Every workspace is
a separate tenant, and workers are scoped to the actions they are allowed to
take.

## Technical assessment

Thank you for taking part in our hiring process.

The full assessment instructions are on the **`task`** branch. Please switch to
that branch and read its README before you start:

```bash
git checkout task
```

## Project structure

```
src/
  index.ts              process entry point
  config.ts             environment configuration
  logger.ts             structured logging
  errors.ts             shared error types
  types.ts              domain types and the DatabaseClient interface
  permissions.ts        authorizeWorkerAction()
  db/
    sql.ts              SqlClient surface over the Postgres driver
    postgresClient.ts   DatabaseClient implementation
  runtime/
    workerRuntime.ts    submitTask() and processNextQueuedTask()
    scheduler.ts        worker polling loops
    retry.ts            backoff helper
  tools/
    toolClient.ts       external tool gateway client
  http/
    server.ts           HTTP API
```
