---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-08-07T13:50:52-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T15:48:24-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-07T16:08:25-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-08-07T13:50:52-03:00"
  docs/phases/phase-02-auth/context.md: "2026-08-07T13:50:52-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-08-07T13:50:52-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-08-07T13:50:52-03:00"
  .agents/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-07T15:17:21-03:00"
  .agents/skills/testing-guide-nestjs-project/artifacts/future-types.md: "2026-12-07T15:17:21-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** Interface do frontend para envio e reprodução; edição/publicação e visibilidade do vídeo (Fase 04); transcodificação e streaming adaptativo, que não são requisitos desta fase.

**Deliverables:** Upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando e URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` — API, persistência, fila, storage e worker.

**Deferred subprojects:** `next-frontend/` — interface de upload e player não faz parte desta fase backend (CHALLENGE.md).

**Sequencing notes:** Depende das Fases 01 e 02. O object storage está definido como S3 compatível, com MinIO local e S3 em produção.

**Neighbors (for boundary detection only):**

- **Fase 02:** cadastro, autenticação, usuários e canais.
- **Fase 04:** gerenciamento, edição, visibilidade e publicação de vídeos.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Video Processing Queue | decided | A (BullMQ + Redis) | `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.7`, `redis:7-alpine` |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Cross-layer | Large Video Upload Protocol | decided | A (Direct S3-compatible multipart upload) | `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0` |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend | Video Worker and Media Inspection | decided | A (Separate worker with FFmpeg/ffprobe) | FFmpeg/ffprobe CLI |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Cross-layer | Playback and Download Delivery | decided | A (Presigned GET with byte ranges) | `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0` |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Stable Unique Video URL Identifier | decided | A (Short random ID + unique constraint) | Node.js `node:crypto` (Node 25.6.0) |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Processing State, Delivery Guarantees, and Failures | decided | A (Persisted lifecycle + outbox + retries + idempotent worker) | TypeORM `^0.3.28`, `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.7` |
| openapi-docs-nestjs/TD-01 | technical-decisions-openapi-docs-nestjs.md | Backend | OpenAPI Documentation Tooling | decided | A (`@nestjs/swagger` + CLI plugin) | `@nestjs/swagger` |
| openapi-docs-nestjs/TD-02 | technical-decisions-openapi-docs-nestjs.md | Cross-layer | OpenAPI Spec Artifact Strategy | decided | C (Runtime UI + exported `openapi.json`) | — |
| openapi-docs-nestjs/TD-03 | technical-decisions-openapi-docs-nestjs.md | Backend | Production Exposure Policy for Swagger UI | decided | B (Only in dev/staging via env flag) | — |

_Source files:_

- `phase-03-videos` — `docs/decisions/technical-decisions-phase-03-videos.md` (`scope_type: phase`, `related_phases: [3]`)
- `openapi-docs-nestjs` — `docs/decisions/technical-decisions-openapi-docs-nestjs.md` (`scope_type: ad-hoc`, `related_phases: []`; correlated because the phase adds API endpoints)

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-02 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-06 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-06 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-03, phase-03-videos/TD-06 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-05 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-04 |
| Download do vídeo pelo usuário | phase-03-videos/TD-04 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ + Redis — it provides the cleanest NestJS producer/worker integration and built-in retry/recovery semantics for the CPU-heavy, independently scalable video workload.
**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.7`, `redis:7-alpine`

### phase-03-videos/TD-02

**Recommendation:** Direct S3-compatible multipart upload with presigned part URLs — it meets the 10GB and resume requirements while keeping the API out of the data path; use the already-decided S3-compatible storage with MinIO locally.
**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`
**Revisions:**
- 2026-12-07 — Contract fixed at a 10 GiB maximum and 64 MiB parts; part URLs expire after 15 minutes and can be reissued from the multipart upload ID and uploaded-part list; inactive draft uploads expire after 7 days and are aborted by worker cleanup. Rationale: make large uploads resumable with bounded storage usage.

### phase-03-videos/TD-03

**Recommendation:** Separate FFmpeg worker — it matches the target architecture, isolates heavy work, and provides the required metadata and thumbnail without introducing a managed service.
**Libraries:** FFmpeg/ffprobe CLI (container binaries; no new Node media wrapper)

### phase-03-videos/TD-04

**Recommendation:** Direct presigned GET — object storage supports byte ranges and keeps large data transfers off the API; keep originals private and authorize URL issuance through the API.
**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`
**Revisions:**
- 2026-12-07 — Ready videos are anonymously playable/downloadable in this phase; drafts are owner-only. The API issues a private-object GET URL valid for 1 hour, and clients renew it through the API when needed. Rationale: support public playback while keeping bucket access private and credentials temporary.

### phase-03-videos/TD-05

**Recommendation:** Short opaque random ID plus unique constraint — it keeps routes compact and stable, while the database uniqueness constraint prevents conflicting URLs.
**Libraries:** Node.js `node:crypto` (built-in, Node 25.6.0)
**Revisions:**
- 2026-12-07 — Generate 12 cryptographically random bytes encoded as 16 base64url characters; retry generation up to 3 times on a unique-constraint collision, then return a conflict error. Rationale: make the route format and collision path executable.

### phase-03-videos/TD-06

**Recommendation:** Persisted lifecycle + transactional outbox — it makes draft creation immediate, gives the API durable lifecycle state, and prevents a completed upload from being silently lost when the broker is unavailable.
**Libraries:** TypeORM `^0.3.28`, `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.7`
**Revisions:**
- 2026-12-07 — State transitions are `draft → queued → processing → ready|failed`; the API commits `queued` plus an outbox row, and an outbox relay publishes pending events at startup and every 5 seconds with the video ID as the idempotent BullMQ job ID. Jobs get 3 attempts total with exponential backoff starting at 5 seconds; exhausted or invalid-media jobs become `failed`. A worker sweep aborts multipart uploads for drafts inactive for 7 days. Rationale: recover after broker/process outages and define observable terminal behavior.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** `@nestjs/config` — its `registerAs()` factory works both as a NestJS DI token and as a plain function for `data-source.ts`.
**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Joi — first-class integration with `@nestjs/config` through `validationSchema` and native string-to-number coercion.
**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Namespaced config factories with `registerAs` — clear domain boundaries, typed injection and compatibility with NestJS and TypeORM CLI.
**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** A shared `registerAs` config factory avoids duplicated configuration in NestJS and TypeORM CLI.
**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — the greenfield password hashing choice here; its native build dependency is a one-time Docker setup cost.
**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** `@nestjs/passport` supports future login methods and follows NestJS documentation; the implementation chose custom guards to keep dependencies smaller.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Refresh-token rotation provides reuse detection and revocation; PostgreSQL is already available and refresh writes are infrequent relative to video operations.
**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Random opaque tokens stored in the database can be revoked, are shorter than JWTs, and remain separate from JWT auth.
**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** `@nestjs-modules/mailer` fits SMTP and local Mailpit development, integrates with NestJS, and supports Handlebars without vendor lock-in.
**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** `class-validator` and `class-transformer` follow the documented NestJS DTO pattern and fit the existing decorator-based stack.
**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** A custom domain exception filter returns a simple machine-readable error shape for the first-party frontend.
**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** `@nestjs/throttler` integrates through NestJS guards and is sufficient for the current single-instance project.
**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Opaque refresh tokens avoid JWT signature overhead when a database lookup is already required; implementation retained JWTs to reuse token infrastructure.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Restrict channel handles to `[a-z0-9_]` with a `user_<random>` fallback for portable URL handles.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` with the CLI plugin preserves the existing `class-validator` stack and infers schemas with low boilerplate.
**Libraries:** `@nestjs/swagger`

### openapi-docs-nestjs/TD-02

**Recommendation:** Keep the runtime Swagger UI and export `openapi.json` so development usability and future offline code generation are both supported.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Expose Swagger UI only in development/staging behind an environment flag; the committed OpenAPI artifact remains the spec for external review.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs` factories — one file per domain in `src/config/`. _(from phase 01)_
- Environment variables use the Joi schema in `src/config/env.validation.ts`, with `allowUnknown: true` and `abortEarly: false`. _(from phase 01)_
- Inject config using `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; factories remain importable outside NestJS, including by the TypeORM CLI. _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'`, then imports and calls the `databaseConfig` factory. _(from phase 01)_
- Database connection settings come from one `databaseConfig` factory; do not duplicate them between `AppModule` and `data-source.ts`. _(from phase 01)_
- Use `TypeOrmModule.forRootAsync` with `autoLoadEntities: true` and `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` was not initialized in Phase 01. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | Full UI coverage was deferred to a later phase. |
| Confirmação de conta via e-mail com link de ativação | deferred | phase-02-auth-frontend | The confirmation landing screen was de-scoped. |
| Logout | deferred | phase-02-auth-frontend | Logout UI depends on authenticated chrome in a later phase. |
| Recuperação de senha (destination screen / set-new-password) | deferred | phase-02-auth-frontend | The reset destination screen is absent from the current design. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

Refer to `testing-guide-nestjs-project` for layer requirements. Phase 03 introduces persistence, configured storage and queue clients, worker processing and HTTP endpoints.

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity and migration-backed constraints | Integration (real PostgreSQL) |
| Service with branching and database access | Unit + Integration (real PostgreSQL) |
| Storage or queue side effects | Integration with real local MinIO/Redis |
| Queue processor with business logic | Unit + Integration (real PostgreSQL/storage) |
| Module with configured imports | Unit (Nest testing module compilation) |
| Controller and DTO | E2E (Supertest HTTP contract and validation wiring) |
