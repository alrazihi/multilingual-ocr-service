# Phase 4C.0C Design Documents

## 1. Durability, Concurrency, Atomicity, and Recovery Designs

### 1.1 Durability Boundary Design (§3.2)

**Architecture:** Post-handler flush checkpoint (not Express `await res.send()`)

**Flush execution order per mutation:**
1. Handler executes synchronous mutation of in-memory singletons
2. Handler returns response
3. **Middleware flush checkpoint** (after handler, before response transmits):
   a. Check `res.writableEnded` → skip flush on disconnect, no 500 sent
   b. Check `res.headersSent` → skip flush (escape hatch)
   c. `await pm.saveAll()` — async driver, semantic blocking
   d. On error: set `__durabilityError`, send 500 if headers not sent
   e. On success: allow original `res.send`/`json`/`end` to proceed (COMMIT already done)
4. Response body transmitted

**Key invariants:**
- **No success data transmits before PostgreSQL COMMIT** — flush checkpoint runs COMMIT before response methods execute
- **Duplicate flush prevented** — `__phase4c_flushed` flag (set after first success)
- **Client disconnect** — `writableEnded` check; skip flush, no 500, `__durabilityError` not set
- **Headers already sent** — escape hatch; response proceeds without durability guarantee (documented)

**Response method coverage:**
| Method | Flushed? | Notes |
|--------|----------|-------|
| `res.send` | Yes (before native send) | Mutation routes only |
| `res.json` | Yes (via originalSend delegation) | Delegated to `res.send` patch |
| `res.end` | Yes (before native end) | Mutation routes only |
| `res.write` | **No** | Streaming routes excluded |
| `res.writeHead` | **No** | Streaming routes excluded |
| `res.flush` | Direct `pm.flush()` | Rare; guarded against double-flush |

**Six test scenarios** defined for 4C.2 validation.

---

### 1.2 Concurrency Protocol (§3.5)

**Operation-level consistency protocol:**
- **Stable operation IDs:** `operationId` = UUIDv4() + timestamp, included in response; idempotency at domain level (entity constraints), not an `operations` table.
- **DB-backed validation before COMMIT:**
  - Documents: `SELECT version FROM documents WHERE id = $1`; mismatch → ROLLBACK + 409 Conflict
  - Workflow tasks: `SELECT state, version FROM review_tasks WHERE id = $1 FOR UPDATE`; checks: `start` requires `pending`, `complete` requires `in_progress`
  - Corrections: `UNIQUE(document_id, target_id, version)`; single retry with incremented version; second conflict → ROLLBACK + 500
  - Assignments: unique constraint `(task_id, assignee, assignment_type)`; conflict → retry or 409
- **Concurrent workflow approvals:** `SELECT ... FOR UPDATE` on task row; `approvals` array via SQL `array_append`/`array_remove`; task `version` incremented atomically via `UPDATE ... SET version = version + 1 RETURNING version`
- **In-memory state NOT rolled back** on failure — `__durabilityError` gates success path; delta-replay on next flush with validation checks (never silently persist stale).
- **Failed-commit recovery:** `__durabilityError` prevents success-payload delegation; next request begins fresh; failed operation not replayed.
- **Process crash:** Same as frozen SQLite — COMMIT before crash = durable; COMMIT not yet done = lost, client retries.
- **No last-write-wins** as workflow correctness policy.

---

### 1.3 Atomicity and Partial-Commit Behaviour (§6)

**Per-tenant saveAll:**
```javascript
saveAll({repository, workflow, correctionStore, auditTrail}) {
  const results = { success: [], failed: [] };
  for (const [tenantId, tenant] of this.repository.tenants) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await this.saveRepository(repository, client, tenantId);
      await this.saveWorkflow(workflow, client, tenantId);
      await this.saveCorrections(correctionStore, client, tenantId);
      await this.saveAudit(auditTrail, client, tenantId);
      await client.query("COMMIT");
      results.success.push(tenantId);
    } catch (e) {
      await client.query("ROLLBACK");
      results.failed.push({tenantId, error: e.message});
    } finally {
      client.release();
    }
  }
  return results;
}
```

**Partial commits explicit:**
- Middleware checks result; if `failed.length > 0` → HTTP 500, suppress payload.
- In-memory state always reflects handler mutation for all domains.
- Delta-replay on next flush persists deltas for tenants that failed.
- **No business operation spans tenants** in normal domain.
- **Cross-domain atomicity within one tenant preserved** — four writers in single PostgreSQL transaction per tenant.

---

### 1.4 Recovery and Failure Behaviour (§7)

**Process crash scenarios:**
- **Crash before COMMIT:** In-memory state lost; `loadAll` on restart rehydrates from PostgreSQL — durable state reflects last COMMIT.
- **Crash after COMMIT:** Durable state includes mutation — same guarantee as frozen SQLite (crash-recovery tests).
- **Crash during `loadAll`:** Partially populated singletons — identical to frozen SQLite risk; `PERSISTENCE_REQUIRED=true` throws if database missing/corrupt, preventing silent partial startup.

**Commit timeout:**
- `statement_timeout` on pooled connection (e.g., 30 s) ensures hung flush fails as exception within request lifecycle.
- Middleware catches error → sets `__durabilityError` → 500 if headers not sent.

---

## 2. Global Singleton Restoration and RLS (§5.2)

**Two-layer architecture:**

**Layer A — Request-serving (`ocr_app` role):**
- No `BYPASSRLS` — never granted.
- Per-request tenant context via `set_config('app.tenant_id', tenantId, true)`.
- Never executes global `loadAll()` — only loads active tenant data.

**Layer B — Privileged coordination (`ocr_mig` role):**
- Has `BYPASSRLS` but runs in separate process with separate credentials.
- Handles startup restoration, tenant bootstrap, backup, migration.
- `DATABASE_URL` for `ocr_app` vs `ocr_mig` are separate secrets.
- Node startup asserts `DATABASE_ROLE !== 'ocr_mig'` in production.

**Startup restoration:**
1. If `PHASE4C_STARTUP_MODE=mig` and `PERSISTENCE_REQUIRED=true`:
   - `ocr_mig` process connects, reads `app.tenant_id` from config, iterates tenants
   - Reloads singletons into in-memory structures
   - Switches `DATABASE_URL` to `ocr_app` role; restarts Node process
2. Normal startup (`PHASE4C_STARTUP_MODE` not set):
   - `createPersistenceManager` checks `DATABASE_URL` role.
   - If `ocr_app`: singletons empty; first request sets tenant context.
   - If `NullPersistenceManager`: singletons remain in-memory only.

**Evidence in Architecture Doc:** §3.1; §3.5; §5.1 RLS; §8.3 migration strategy

---

## 3. Operation-Level Concurrency and Idempotency

**Operation IDs:**
- Generated per-request by HTTP server.
- Included in response body as `{ operationId: "op-uuid-..." }`.
- Idempotency detected at domain level via entity constraints (version checks, unique constraints).
- **Not stored in database** — request-scoped only. Database enforces idempotency via constraints, not via an `operations` table.

**Retry semantics:**
- Client retries POST with same `operationId` → server detects duplicate and either returns prior response (if prior flush succeeded) or re-executes mutation idempotently.
- Re-execution uses the same version/state validation protocol — no risk of stale mutation.

---

## 3. Failure and Recovery State Machine

```
+---------------------+
| Handler mutation    |
+----------+----------+
           |
           v
+---------------------+
| Flush checkpoint    |
+----------+----------+
           |
    +------+-------+-------+-------+
    |  Disconnect  |  Headers  |  Error  |
    |  (skip)      | sent      | fail    |
    +------+-------+-------+-------+
           |           |           |
           v           v           v
+---------------------+   +---------------------+   +---------------------+
|  Skip flush      |   |  500 + suppress     |   |  Allow response     |
|  no 500 sent    |   |   (headers not sent)|   |   (COMMIT already   |
+---------------------+   +---------------------+   +---------------------+
           |           |
           v           v
+---------------------+
|  Observability    |
|  (finish event)   |
+---------------------+
```

---

*Extracted from `PHASE4C_ARCHITECTURE.md` §§3.2, 3.5, 6, 7.*
