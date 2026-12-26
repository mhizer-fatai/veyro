# Veyro Backend — AAS Skill Stack (Production Backend)

Selected via **Agentic Awesome Skills (AAS) MCP** (`search_skills` → `get_skill` → `compose_stack`).
Stack name: `veyro-backend-production` · catalog `agentic-awesome-skills@18.13.0`
(catalog digest `sha256-9456e1bb…acc3b2`).

## Capability → skill mapping

| # | Backend capability | Skill(s) | How it is applied in Veyro |
|---|---|---|---|
| 1 | **Layered architecture** (routes → controllers → services → repositories, middleware, error handling) | `backend-dev-guidelines`, `architecture-patterns`, `nodejs-backend-patterns` | Thin Fastify routes → controllers (HTTP only) → services (business rules, transactions) → repositories (`pg` queries). Typed domain errors + central error mapper. *Adapted: guidelines use Express/Prisma → we use Fastify + raw `pg`.* |
| 2 | **API design & docs** | `api-patterns`, `api-documenter` | Versioned `/api/v1`, consistent error envelope, cursor pagination, OpenAPI 3.1 behind `/docs`. |
| 3 | **Authentication & authorization** | `auth-implementation-patterns`, `api-security-best-practices` | SIWE nonce → signature verify → JWT (jose) → `requireAuth`; `requireOrgRole(...)` RBAC guards; tenant-scoped repository queries. |
| 4 | **Input validation** | `zod-validation-expert` | Zod schemas per route (params/query/body) at the HTTP boundary; parsed + typed objects handed to controllers; no trust in raw input. |
| 5 | **PostgreSQL / Neon / multi-tenancy / migrations** | `postgresql`, `saas-multi-tenant`, `database-migrations-sql-migrations`, `neon-postgres` | Zero-plaintext schema, `CHECK` constraints on ciphertext handles, tenant isolation via `org_id` scoping, additive SQL migrations, Neon pooled connection. |
| 6 | **Rate limiting / abuse controls** | `api-rate-limit-handler` | Gas Station drips (`0.02 tBNB`, 1/wallet/24h, daily budget), auth nonce throttling, idempotency on relayer calls. |
| 7 | **Audit logging** | `audit-logging` | Append-only `audit_log` table for every privileged action (draft, approve, certify, execute, grant/revoke, auditor changes, drip). Never stores amounts — only handles & metadata. |
| 8 | **Testing** | `vitest-skill`, `testing-patterns` | Vitest unit/integration tests with in-memory stores/fakes (`MemoryAuthStore`), Fastify `app.inject()`. |
| 9 | **Blockchain integration** | `blockchain-developer` | viem public/wallet clients for BSC Testnet (97), event indexing, relayer transactions. |
| 10 | **Production quality review** | `production-code-audit` | Final pass over the backend before submission. |

## Explicit catalog gaps (no direct skill match)

| Capability | Status |
|---|---|
| Fastify-specific patterns | **No Fastify skill in catalog** → use `backend-dev-guidelines` layered model adapted to Fastify plugins/hooks. |
| viem / EVM event-indexer specific | **No viem skill** → generic `blockchain-developer` + our own idempotent indexer design (`indexed_events` unique on `tx_hash+log_index`). |
| Fintech payroll / ledger / Maker-Checker domain logic | **No catalog match** → domain logic comes from the Veyro PRD. |
| Background worker / poller (non-Redis) | **No match** → simple in-process poller with DB cursor (`indexer_cursor`). |

## Working rules for backend code (from the stack)

1. `src/routes/*` — HTTP surface only (Fastify schemas + Zod parse → call controller).
2. `src/controllers/*` — request/response mapping, status codes; no SQL.
3. `src/services/*` — business rules, authorization checks, transactions (`withTransaction`); no HTTP objects.
4. `src/repositories/*` — all SQL, tenant-scoped (`org_id = $1`), parameterized queries only.
5. `src/middleware/*` — `requireAuth`, `requireOrgRole`, error handler, rate limiters.
6. `src/schemas/*` — Zod schemas (single source of truth for input types).
7. Every privileged action writes `audit_log` (handles/metadata only — never amounts).
8. All money values are `CHAR(66)` ciphertext handles or never leave the browser.

---

## v2 simplification refresh — `veyro-backend-v2-simplification` (26 Dec 2026)

Re-composed via AAS MCP (`search_skills` → `get_skill` → `compose_stack` → `inspect_stack` valid) for the two-account-model refactor.
Catalog `agentic-awesome-skills@18.13.0`, digest `sha256-9456e1bb5b9b8af5205e32e108baf40f7b8f34b8075c00c3c275f72dbbacc3b2`; manifest digest `sha256-b6c0856161af7d590285561ef8100198294907eb5929b97bd5dd231772e1b320`; profile goals: simplify to Business + Employee, single-owner Review & confirm, global username claims, business username Get paid, supplier lookup by username, retire auditor/compliance/disclosure/role/approval surfaces, additive migration + PGlite tests.

Selected skills (21): `backend-dev-guidelines`, `nodejs-backend-patterns`, `domain-modeling`, `architecture-patterns`, `api-patterns`, `api-and-interface-design`, `api-documenter`, `zod-validation-expert`, `auth-implementation-patterns`, `api-security-best-practices`, `api-rate-limit-handler`, `privacy-by-design`, `postgresql`, `database-migrations-sql-migrations`, `saas-multi-tenant`, `neon-postgres`, `vitest-skill`, `testing-patterns`, `blockchain-developer`, `audit-logging`, `production-code-audit`.

How the v2 refactor applied the guidance:

- **Layering kept strict** — routes parse Zod → controllers map responses → services hold all rules/transactions → repositories own SQL. New `claims` service/repo/controller/routes added alongside existing modules; no SQL in controllers.
- **Additive, backfill-safe migration** (`004_simplify_accounts.sql`) — adds columns/registry, deterministically backfills legacy rows (`biz-…`, `emp-…`), renames `approved_by → confirmed_by`, resets legacy awaiting rows to DRAFT, then drops retired tables. Verified against PGlite in every test and applied to the Neon dev DB.
- **Global username namespace** — single `usernames` registry (`BUSINESS`/`EMPLOYEE`) with row locks (`FOR UPDATE`) on claim, unique constraints on `organizations.username`/`employees.username`, typed errors for not-found / wrong-type / already-claimed / taken.
- **Tenant isolation simplified** — `requireOrgOwner` checks `organizations.created_by`; employee data only through wallet-scoped `/me/*`; supplier queries join `vendors.supplier_org_id`; Get paid only exposes `APPROVED/PAID/CANCELLED`.
- **Privacy by design preserved** — zero-plaintext unchanged (handles only), audit log metadata assertions retained, E2EE attachment limits kept. Auditor/disclosure indexing removed from the indexer.
- **Testing** — table-driven validation tests, real HTTP via `app.inject()` on PGlite, deterministic wallets, explicit tests for retired routes and metadata-only audit logs. 38/38 tests passing; typecheck + build green.

Catalog gaps observed for this task (unchanged): no Fastify-specific skill, no viem/EVM-indexer skill, no payroll/ledger domain skill, no state-machine-specific skill — domain rules remain Veyro-owned; Fastify is handled via the generic layering guidance.
