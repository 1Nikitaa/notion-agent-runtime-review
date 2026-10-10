# Code Review — Agent Worker Execution Service

**Reviewer:**
**Date:**

Write your findings below. For each one, a short note on where it is, why it
matters, and how you would fix it is plenty. Feel free to add or reorder
subsections as you see fit.

---

## 1. Security & Data Integrity Findings

Tenant isolation, permission bypasses, and anything that could corrupt or leak
data across workspaces.

### Finding 1.1 —

- **Where:**
- **Impact:**
- **Fix:**

### Finding 1.2 —

- **Where:**
- **Impact:**
- **Fix:**

---

## 2. Concurrency & Reliability Findings

Race conditions, idempotency, retries, and state-machine correctness under many
concurrent workers.

### Finding 2.1 —

- **Where:**
- **Impact:**
- **Fix:**

### Finding 2.2 —

- **Where:**
- **Impact:**
- **Fix:**

---

## 3. Scaling & Architecture Recommendations

How you would redesign the service to handle 10M+ users and high-concurrency
agent workloads. Queueing, claiming work, idempotency, isolation, backpressure,
and observability are all fair game.

-
-
-

---

## Notes / Questions

Anything you were unsure about, assumptions you made, or questions you would ask
the author in the PR.

-
