# Phase 4C Independent Review Approval Checklist

## Instructions for Reviewer

This checklist is for the independent technical reviewer to assess whether the Phase 4C architecture in `PHASE4C_ARCHITECTURE.md` (REVISED C) is safe, internally consistent, and implementable while preserving Phase 4B.2 guarantees.

Mark each item as **[✓] Accepted**, **[✗] Rejected**, or **[?] Needs Clarification**.

**Implementation is NOT authorized until this checklist is completed with explicit written approval.**

---

## Phase 4C.0C Blocker Resolutions

### Blocker 1 — Invalid legal-hold cross-table CHECK
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §4.1 `legal_holds`/`legal_hold_documents` tables; composite FKs replace invalid CHECK subquery.
- **Reviewer note:** Verify that composite FK `(tenant_id, legal_hold_id) REFERENCES legal_holds(tenant_id, id)` and `(tenant_id, document_id) REFERENCES documents(tenant_id, id)` correctly enforce same-tenant membership without subqueries.

### Blocker 2 — Composite tenant-aware foreign keys
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §4.1 table definitions; §4.2 indexes; §9 DDL ordering.
- **Reviewer note:** Verify every tenant-scoped relationship uses composite FKs with `(tenant_id, parent_id) → parent(tenant_id, id)`. Confirm deletion policies (`RESTRICT` vs `CASCADE` vs `SET NULL`) are justified.

### Blocker 3 — Correction immutability vs superseded lifecycle
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §4.1 `corrections` table; §5.3 column grants; §5.3 trigger.
- **Reviewer note:** Verify that `GRANT UPDATE (status, resolved, applied_to, reason)` + trigger comparison of immutable columns correctly allows `active → superseded` while preventing any modification to `original_value` etc.

### Blocker 4 — Concurrency-safe audit ordering
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §4.1 `audit_log` + `audit_log_seq`; §4.3 transaction consistency.
- **Reviewer note:** Verify the document honestly states that a sequence guarantees **allocation order** but does **not** guarantee commit order. Confirm `setval`-based contiguous block reservation for within-flush ordering is sound.

### Blocker 5 — Global singleton restoration, RLS, process topology
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §3.1 adapter placement; §3.5 CRITICAL 2; §5.1 RLS; §8.3 migration.
- **Reviewer note:** Verify that ordinary `ocr_app` connections never execute a global `loadAll()`. Verify `ocr_mig` credential isolation (`DATABASE_URL` env segregation, startup assertion). Confirm `set_config('app.tenant_id')` is transaction-scoped, not session-scoped on pooled connections.

### Blocker 6 — Implementable Express durability boundary
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §3.2 complete redesign; §3.2 test strategy.
- **Reviewer note:** Verify the post-handler flush checkpoint (not Express `await res.send()`) correctly guarantees no success data transmits before COMMIT. Verify coverage of `res.send`, `res.json`, `res.end`, `res.write`, `res.writeHead`, streaming bypass, duplicate flush, client disconnect, headers-sent escape hatch. Confirm six test scenarios are sufficient.

### Blocker 7 — Safe mutation concurrency, idempotency, failed-commit recovery
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §3.5 CRITICAL 3; §4.3; §5.6.
- **Reviewer note:** Verify operation-level protocol (operation IDs + idempotency via entity constraints), DB-backed version/state validation (document `version`, task `state` + `FOR UPDATE`, correction `UNIQUE`), concurrent workflow approvals (no last-write-wins), correction version conflict retry protocol. Confirm in-memory state is NOT rolled back on failure and delta-replay includes validation (never silent stale persist). Confirm no HTTP 501 is used for persistence failure.

### Blocker 8 — Truthful per-tenant transaction and partial-commit behaviour
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §6 Atomicity and partial global saves; §3.5; §8.3.
- **Reviewer note:** Verify per-tenant `saveAll` result object `{tenants: {success: [...], failed: [...]}}` is explicit. Confirm middleware treats any tenant failure as HTTP 500 with payload suppression. Verify no business operation spans tenants. Confirm cross-domain atomicity within one tenant (four writers in single txn per tenant) matches SQLite `saveAll` analog.

### Blocker 9 — DDL ordering, versioning, trigger, permission, deletion-policy
- [ ] **Accepted** / [ ] **Rejected** / [ ] **Needs Clarification**
- Evidence reviewed: §4.1 tables (FK-topological order); §5.3 triggers/permissions; §6 migration tooling; §9.
- **Reviewer note:** Verify DDL is executable in stated order (enums → tables → triggers → indexes → grants). Verify `schema_migrations` ledger with checksums. Verify deletion policies per relationship are explicitly justified.

---

## Overall Architecture Assessment

### Safety
- [ ] **Accepted** — Architecture does not weaken tenant isolation, security, auditability, or durability guarantees from Phase 4B.2.
- [ ] **Rejected** — Architecture weakens one or more guarantees (specify which below).
- [ ] **Needs Clarification**

### Internal Consistency
- [ ] **Accepted** — No contradictions between sections; DDL matches claims; protocols are coherent.
- [ ] **Rejected** — Internal contradictions identified (specify below).
- [ ] **Needs Clarification**

### Implementability
- [ ] **Accepted** — Architecture can be implemented against frozen domain interfaces without changing them; DDL is executable; protocols are implementable.
- [ ] **Rejected** — Architecture requires domain interface changes or is not implementable as specified (specify below).
- [ ] **Needs Clarification**

---

## Remaining Critical or High-Severity Blockers

**Reviewer must identify any remaining critical or high-severity blockers below. If the reviewer claims a blocker is resolved, evidence must be provided.**

| # | Blocker Description | Severity (Critical/High/Medium/Low) | Evidence / Rationale |
|---|---------------------|-------------------------------------|---------------------|
| 1 | | | |
| 2 | | | |
| 3 | | | |

*(Add more rows as needed. If none, write "None — architecture is ready for approval.")*

---

## Risk Register Assessment (§11)

- [ ] **Accepted** — Risk register is comprehensive; all 14 risks (R1–R14) are appropriately assessed and mitigations are feasible.
- [ ] **Rejected** — Risks are missing or mitigations are infeasible (specify below).
- [ ] **Needs Clarification**

---

## Acceptance Gates (§12) Assessment

- [ ] **Accepted** — Phase gates (4C.0 → 4C.1 → 4C.2 → 4C.3 → 4C.4 → 4C.5) are appropriate; gate criteria are measurable and enforceable.
- [ ] **Rejected** — Gates are insufficient or not measurable (specify below).
- [ ] **Needs Clarification**

---

## Approval Decision

**Reviewer Decision (mark one):**

- [ ] **APPROVED** — Architecture is safe, internally consistent, and implementable. Phase 4C.1 implementation may begin.
- [ ] **APPROVED WITH CONDITIONS** — Architecture is approved subject to the following conditions (list below).
- [ ] **REJECTED** — Architecture contains critical or high-severity blockers that must be resolved before re-review. Implementation is NOT authorized.

**Conditions (if APPROVED WITH CONDITIONS):**
___________________________________________________________________________

**Rejection rationale (if REJECTED):**
___________________________________________________________________________

---

## Reviewer Signature

**Reviewer Name:** ___________________________________________

**Reviewer Title/Role:** ___________________________________________

**Date:** ___________________________________________

**Signature:** ___________________________________________

---

*This checklist must be completed and signed by an independent reviewer before Phase 4C.1 implementation may begin. The review package location is `C:\gitproject\multilingual-ocr-service\REVIEW_PACKAGE_INDEX.md`.*

*Phase 4B.2 frozen commit: `c3a0c4ccc36b632a2cf6141134e608faee5e5259` — must remain untouched.*
