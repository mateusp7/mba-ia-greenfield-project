---
kind: phase
name: phase-03-videos
test_specs_aware: true
affected_subprojects: [nestjs-project]
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-07T16:08:33-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-07T16:08:25-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T15:48:24-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-08-07T13:50:52-03:00"
  docs/project-plan.md: "2026-08-07T13:50:52-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-08-07T13:50:52-03:00"
  docs/phases/phase-02-auth/context.md: "2026-08-07T13:50:52-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-08-07T13:50:52-03:00"
  .agents/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-07T15:17:21-03:00"
  .agents/skills/testing-guide-nestjs-project/artifacts/future-types.md: "2026-12-07T15:17:21-03:00"
---

# Fase 03 — Upload e Processamento de Vídeos

## Objective

Entregar armazenamento de vídeos e thumbnails, upload multipart direto para S3/MinIO de até 10 GiB, processamento assíncrono com metadados e thumbnail, URL única, reprodução por streaming e download.

---

## Step Implementations

### SI-03.1 — Preparar dependências, configuração e serviços locais

**Description:** Adicionar os clientes de S3 e BullMQ, a configuração validada e os serviços MinIO/Redis necessários para desenvolvimento e testes reais.

**Technical actions:**

1. Adicionar `@nestjs/bullmq`, `bullmq`, `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` nas versões fixadas em `library-refs.md` e atualizar o lockfile (per `phase-03-videos/TD-01`, `TD-02`).
2. Criar `src/config/videos.config.ts` e `src/config/queue.config.ts`; validar endpoint interno/externo S3, credenciais, buckets, Redis, tamanho máximo e expiração via Joi, seguindo as factories namespaced existentes.
3. Estender `compose.yaml` com `redis`, `minio` e inicialização idempotente de buckets privados; persistir dados de Redis/MinIO em volumes e habilitar CORS do MinIO para o origin permitido, `PUT`/`GET`/`HEAD`, `Range` e exposição de `ETag`, `Accept-Ranges`, `Content-Range` e `Content-Length` (per `phase-03-videos/TD-01`, `TD-02`, `TD-04`).
4. Usar `redis` e `minio` como hosts entre containers; separar endpoint interno para API/worker do endpoint público usado para assinar URLs do navegador (per `phase-03-videos/TD-02`).

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d db mailpit redis minio minio-init nestjs-api` inicia os serviços e os healthchecks confirmam PostgreSQL, Redis e MinIO prontos.
- Buckets de origem e thumbnails existem e permanecem privados após a inicialização; reinicializar o serviço de bootstrap não apaga objetos.
- A API lê `redis` e `minio` como hosts internos, e o cliente de URL assinada usa o host público configurado.
- O lockfile contém as dependências fixadas em `library-refs.md` e a imagem de desenvolvimento mantém o Node 25.6.0 do `Dockerfile.dev`.

---

### SI-03.2 — Persistir vídeos e eventos de processamento

**Description:** Criar o modelo persistente de vídeos ligado ao canal proprietário e o outbox transacional, com migration reversível.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` com os campos, estados, relação `Channel`, índices e chaves de storage definidos em `### Data Model`.
2. Criar `src/videos/entities/video-processing-outbox.entity.ts` com a relação única ao vídeo e os campos de publicação definidos em `### Data Model` (per `phase-03-videos/TD-06`).
3. Criar `src/database/migrations/<timestamp>-CreateVideosAndVideoProcessingOutbox.ts`; incluir FK de canal/vídeo, índice parcial de pendências e constraints coerentes com o modelo.
4. Registrar `VideosModule` com `TypeOrmModule.forFeature([Video, VideoProcessingOutbox])`; preservar `synchronize: false` e os padrões de migrations do projeto.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: status default, relação com canal, unique `public_id`/`source_object_key`, tamanho e duração | `src/videos/entities/video.entity.integration-spec.ts` |
| `VideoProcessingOutbox` | Integration: FK, `video_id` único, `published_at` nullable, índice de pendências | `src/videos/entities/video-processing-outbox.entity.integration-spec.ts` |
| Migration | Integration: sobe e desfaz as duas tabelas e constraints | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: módulo compila com providers e repositórios registrados | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.1 — banco e convenções de configuração já existem; a infra S3/Redis suporta as etapas seguintes.

**Acceptance criteria:**

- `npm run migration:run` cria `videos` e `video_processing_outbox` com as constraints do `### Data Model`.
- Uma linha de vídeo sempre referencia um canal existente; colisões de `public_id` e `source_object_key` são rejeitadas pelo PostgreSQL.
- O estado novo persiste como `draft`; somente os cinco estados especificados são aceitos.
- `migration:revert` remove as tabelas na ordem correta sem deixar índices ou constraints órfãos.

---

### SI-03.3 — Iniciar e retomar uploads multipart

**Description:** Criar drafts no canal autenticado e oferecer inspeção de parts e URLs assinadas para upload multipart direto ao storage.

**Technical actions:**

1. Implementar o adaptador S3 com cliente interno (`minio:9000`) e cliente de presigning no endpoint público configurado, `forcePathStyle: true`, bucket e chaves derivados do registro do vídeo (per `phase-03-videos/TD-02`).
2. Implementar criação do draft com ID UUID, `public_id` de 12 bytes base64url, chave `videos/{videoId}/source`, `CreateMultipartUpload` e compensação de storage/DB em falha; limitar colisões públicas a 3 tentativas (per `phase-03-videos/TD-02`, `TD-05`).
3. Implementar leitura paginada de parts e emissão de URLs presigned por part de 64 MiB, expirando em 900 segundos; validar proprietário, status `draft` e intervalo de partNumbers (per `phase-03-videos/TD-02`).
4. Expor `POST /videos/uploads`, `GET /videos/:id`, `GET /videos/:id/upload-parts` e `POST /videos/:id/upload-parts` com DTOs, `CurrentUser`/JWT; registrar `VideosModule` em `AppModule` e usar responses/erros de `### API Contracts` e `### Authorization Matrix`.

**Route:** POST /videos/uploads; GET /videos/:id; GET/POST /videos/:id/upload-parts
**Test Specs:** see `nestjs-project/specs/videos-uploads.plan.md`
**Authorization:** Owner for drafts; JWT required for all routes in this SI.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: size/part calculation, owner checks, ID collision retry, multipart compensation | `src/videos/videos.service.spec.ts` |
| `S3StorageService` | Integration: create multipart upload, list parts, presign against real MinIO | `src/videos/storage/s3-storage.service.integration-spec.ts` |
| Upload controller | E2E: auth, validation, response contract and ownership | `test/videos.e2e-spec.ts` |

**Dependencies:** SI-03.1 — S3 client config and MinIO are available; SI-03.2 — video records can be persisted.

**Acceptance criteria:**

- `POST /videos/uploads` with valid JWT and metadata returns `201`, persists `draft`, assigns a unique 16-character public ID, and creates a multipart upload without accepting video bytes through the API.
- A declared size over 10,737,418,240 bytes, invalid media type, or malformed metadata returns `400 VALIDATION_ERROR` and creates no active multipart upload.
- Part count is derived from 64 MiB; requests for repeated or out-of-range parts return `400 VALIDATION_ERROR`.
- Owner can list completed parts and receive newly signed URLs for unfinished parts; each URL expires after 900 seconds.
- A non-owner cannot inspect or sign a draft's parts; responses use `403 VIDEO_FORBIDDEN` and do not expose storage IDs or keys.

---

### SI-03.4 — Completar upload e publicar evento pelo outbox

**Description:** Verificar o objeto multipart completo e enfileirar o processamento com estado e evento persistidos atomicamente.

**Technical actions:**

1. Implementar conclusão S3 validando parts/ETags por `ListParts`, chamando `CompleteMultipartUpload` e confirmando `HeadObject.ContentLength` contra `expected_size_bytes` (per `phase-03-videos/TD-02`).
2. Implementar `POST /videos/:id/complete`; validar owner e `draft`, responder de forma idempotente quando o objeto já estiver concluído e retornar `202` conforme `### API Contracts` (per `phase-03-videos/TD-02`, `TD-06`).
3. Na mesma transação TypeORM, transicionar `draft → queued` e inserir `VideoProcessingOutbox`; executar todas as queries com o `EntityManager` transacional (per `phase-03-videos/TD-06`).
4. Registrar a queue `video-processing` e o `VideoProcessingOutboxRelay`, que publica pendências no startup e a cada 5 segundos, marca `published_at` após sucesso e usa o UUID do vídeo como `jobId` (per `phase-03-videos/TD-01`, `TD-06`).
5. Configurar jobs com 3 tentativas totais, exponential backoff inicial de 5 segundos e retenção limitada; falha do Redis deixa o outbox pendente para nova publicação (per `phase-03-videos/TD-01`, `TD-06`).

**Route:** POST /videos/:id/complete
**Test Specs:** see `nestjs-project/specs/videos-complete.plan.md`
**Authorization:** Owner of the draft.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Upload completion | Integration: real MinIO part verification, complete, `HeadObject` size and mismatch handling | `src/videos/videos.service.integration-spec.ts` |
| Outbox transaction | Integration: `queued` plus one pending event commit together and rollback together | `src/videos/video-processing-outbox.integration-spec.ts` |
| Outbox relay | Integration: real Redis enqueue, restart recovery, repeated relay deduplicated by `jobId` | `src/videos/video-processing-outbox-relay.integration-spec.ts` |
| Completion controller | E2E: owner, non-owner, incomplete parts and idempotent response | `test/videos.e2e-spec.ts` |

**Dependencies:** SI-03.1 — Redis and S3 clients are configured; SI-03.2 — status/outbox schema exists; SI-03.3 — multipart upload can be initialized and resumed.

**Acceptance criteria:**

- Completing with missing, reordered/invalid ETags or an object size different from the declared size returns `409 VIDEO_UPLOAD_INCOMPLETE` and does not enqueue processing.
- Successful completion returns `202` with status `queued`; the transition and single outbox row are committed or rolled back together.
- If Redis is unavailable after commit, the row remains unpublished and the relay enqueues it after Redis recovers.
- Re-running completion or relay publication does not create a second logical job for the same video.
- Worker queue options expose 3 total attempts and exponential backoff beginning at 5 seconds.

---

### SI-03.5 — Processar vídeos em worker isolado

**Description:** Executar inspeção de mídia e geração de thumbnail em processo/contêiner separado, atualizando o estado do vídeo com segurança contra entrega duplicada.

**Technical actions:**

1. Criar `src/video-worker/main.ts`, `VideoWorkerModule` e `Dockerfile.video-worker` com FFmpeg/ffprobe; registrar `VideoProcessingProcessor` com BullMQ, limitar concorrência inicial a 1 job e adicionar `video-worker` ao Compose com hosts `db`, `redis` e `minio` (per `phase-03-videos/TD-01`, `TD-03`).
2. Baixar o objeto fonte para diretório temporário, invocar `ffprobe` sem shell com timeout/limite de saída, validar mídia e extrair duração e metadados de container/streams (per `phase-03-videos/TD-03`).
3. Usar `ffmpeg` para extrair um frame em timestamp limitado à duração, gerar JPEG de thumbnail e enviar para `videos/{videoId}/thumbnail.jpg`; limpar arquivos temporários em `finally` (per `phase-03-videos/TD-03`).
4. Atualizar `queued → processing → ready` com metadados/duração/chave da thumbnail; tornar processamento repetido idempotente pelo `videoId`, ignorando jobs para vídeos já `ready` (per `phase-03-videos/TD-01`, `TD-06`).
5. Marcar mídia inválida como `failed` sem retry; após 3 tentativas transitórias, persistir `failed` com `VIDEO_PROCESSING_FAILED`. Executar sweep de drafts inativos há 7 dias para abortar multipart uploads (per `phase-03-videos/TD-02`, `TD-03`, `TD-06`).
**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Media inspection | Unit: metadata parsing, duration validation, bounded thumbnail timestamp, invalid-media mapping | `src/videos/processing/media-processor.service.spec.ts` |
| Queue processor | Unit: transitions, ready-job idempotency, permanent versus retryable errors | `src/videos/processing/video-processing.processor.spec.ts` |
| Worker processing | Integration: real Redis/MinIO and FFmpeg fixture produce metadata and thumbnail and reach `ready` | `src/videos/processing/video-processing.integration-spec.ts` |
| Draft cleanup | Integration: aborts expired multipart IDs and preserves drafts within the 7-day window | `src/videos/processing/expired-upload-cleanup.integration-spec.ts` |

**Dependencies:** SI-03.1 — Redis and MinIO services/config exist; SI-03.2 — lifecycle and metadata columns exist; SI-03.4 — queue event and outbox producer exist.

**Acceptance criteria:**

- Worker runs in a separate Compose container from the HTTP API and consumes `video-processing` jobs.
- A valid fixture becomes `ready` with finite duration, ffprobe metadata and a JPEG thumbnail present in MinIO.
- Re-delivery after a successful run does not create a second thumbnail or regress `ready` status.
- Invalid media reaches `failed` with a stable error code; transient failures retry 3 times with exponential backoff and then reach `failed`.
- Temporary source/frame files are removed on both success and failure; stale drafts have their multipart uploads aborted after 7 days.

---

### SI-03.6 — Entregar playback e download por URL assinada

**Description:** Autorizar acesso a vídeos prontos e emitir URLs temporárias que deixam o storage responder diretamente a playback por byte range e download.

**Technical actions:**

1. Implementar consulta de vídeo por `public_id` e presigning de `GetObjectCommand` por 3600 segundos, sem aceitar bucket/key do caller (per `phase-03-videos/TD-04`, `TD-05`).
2. Expor `GET /videos/:publicId/playback` para GET inline e `GET /videos/:publicId/download` com `ResponseContentDisposition: attachment` e filename sanitizado, conforme `### API Contracts`.
3. Permitir emissão anônima somente quando status `ready`; drafts ficam acessíveis somente ao owner e erros seguem `### Authorization Matrix` e `### Error Catalog` (per `phase-03-videos/TD-04`).
4. Documentar e validar CORS de MinIO para o origin do browser, métodos GET/HEAD/PUT, `Range` e exposição de `ETag`, `Accept-Ranges`, `Content-Range` e `Content-Length` (per `phase-03-videos/TD-02`, `TD-04`).

**Route:** GET /videos/:publicId/playback; GET /videos/:publicId/download
**Test Specs:** see `nestjs-project/specs/videos-playback.plan.md`
**Authorization:** Anonymous and authenticated callers for `ready` videos; draft visibility is owner-only through `GET /videos/:id`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Playback/download URL service | Unit: status gate, response disposition, filename sanitization, expiry | `src/videos/videos-delivery.service.spec.ts` |
| Playback/download URLs | Integration: signed MinIO GET returns object and `Range` request yields partial bytes | `src/videos/videos-delivery.service.integration-spec.ts` |
| Delivery controller | E2E: anonymous ready access, draft denial, missing public ID and error envelope | `test/videos.e2e-spec.ts` |

**Dependencies:** SI-03.1 — public signing endpoint and CORS are configured; SI-03.2 — public ID and object keys are persisted; SI-03.5 — a processed object is available as `ready`.

**Acceptance criteria:**

- Ready videos return signed GET URLs valid for one hour; the original object remains private and API responses contain no credentials beyond the short-lived URL.
- An anonymous browser request with a `Range` header to the playback URL receives `206 Partial Content` and can request another byte range without proxying bytes through NestJS.
- Download URLs include attachment disposition with a sanitized filename; playback URLs do not force attachment.
- Missing IDs return `404 VIDEO_NOT_FOUND`; drafts and processing videos return `409 VIDEO_NOT_READY` to all playback/download callers.

---

### SI-03.7 — Fechar documentação e Definition of Done

**Description:** Reconciliar a documentação operacional com o código final e executar os gates completos de qualidade da fase.

**Technical actions:**

1. Atualizar `nestjs-project/CLAUDE.md` com módulo/endpoints de vídeo, status, worker, MinIO, Redis, variáveis e comandos Compose existentes; remover qualquer afirmação não sustentada pelo código.
2. Revisar `compose.yaml`, `.env.example`, migrations e OpenAPI exportado em conjunto; confirmar que hosts de serviços entre containers são `db`, `redis` e `minio` (per `phase-03-videos/TD-01`, `TD-02`, `TD-03`).
3. Rodar a suíte completa de unit/integration (`docker compose exec nestjs-api npm test -- --runInBand`) e E2E (`docker compose exec nestjs-api npm run test:e2e`) com MinIO/Redis reais disponíveis.
4. Rodar `docker compose exec nestjs-api npx tsc --noEmit`, `docker compose exec nestjs-api npm run lint` e `docker compose exec nestjs-api npm run build`; corrigir falhas antes de fechar a fase.
5. Atualizar `docs/phases/phase-03-videos/progress.md` com estado final e resultado observado por SI; marcar a fase `completed` somente após todos os gates verdes.

**Tests:** _(empty — documentação e gate final da fase; testes funcionais estão listados nas SIs proprietárias)_

**Dependencies:** SI-03.1, SI-03.2, SI-03.3, SI-03.4, SI-03.5 e SI-03.6 — a documentação e os gates finais dependem de toda a implementação.

**Acceptance criteria:**

- `nestjs-project/CLAUDE.md` descreve apenas módulos, endpoints, Compose services e comportamentos que existem no código concluído.
- Suíte completa unit/integration e E2E passam dentro dos containers com `db`, `redis` e `minio` prontos.
- `npx tsc --noEmit`, `npm run lint` e `npm run build` terminam com código 0 dentro do container.
- `progress.md` registra o resultado observado de cada SI e só usa status `completed` após Definition of Done verde.

---

## Technical Specifications

### Data Model

#### Video

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated |
| public_id | varchar(16) | unique, not null; 12 random bytes encoded as base64url; retry at most 3 collisions |
| channel_id | uuid | FK → channels.id, not null, indexed |
| title | varchar(200) | not null; supplied when upload draft is created |
| status | enum | `draft`, `queued`, `processing`, `ready`, `failed`; not null, default `draft` |
| source_object_key | varchar(512) | unique, not null; generated by the API |
| thumbnail_object_key | varchar(512) | nullable until processing succeeds |
| multipart_upload_id | varchar(512) | nullable after multipart completion |
| original_filename | varchar(255) | not null; sanitized display value, never used as object key |
| content_type | varchar(127) | not null; client hint, verified by media inspection |
| expected_size_bytes | bigint | not null; range 1..10 GiB |
| duration_seconds | numeric(12,3) | nullable until processing succeeds |
| media_metadata | jsonb | nullable; container and stream metadata from ffprobe |
| processing_error_code | varchar(64) | nullable; stable code for terminal processing failures |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now() |

**Relations:** `Video` belongs to `Channel`; `Channel` has many `Video`.
**Indexes:** unique on `public_id`; unique on `source_object_key`; index on `(channel_id, status)`.

#### VideoProcessingOutbox

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated |
| video_id | uuid | FK → videos.id, unique, not null |
| event_type | varchar(64) | not null; `video.processing.requested` |
| payload | jsonb | not null; includes video ID and source object key |
| created_at | timestamptz | default now() |
| published_at | timestamptz | nullable until the queue accepts the job |
| attempts | integer | not null, default 0 |
| last_error | text | nullable; latest relay failure for operations |

**Relations:** one outbox record belongs to one `Video`.
**Indexes:** partial index on `created_at` for rows where `published_at IS NULL`.

### API Contracts

#### POST /videos/uploads (SI-03.3)

**Request headers:**
- Authorization: Bearer JWT
- Content-Type: application/json

**Request body:**
- title: string, required, 1–200 characters
- originalFilename: string, required, 1–255 characters
- contentType: string, required, video media type
- sizeBytes: integer, required, 1–10,737,418,240

**Response 201:**
- id: string (uuid)
- publicId: string (16 base64url characters)
- status: `draft`
- partSizeBytes: 67,108,864
- totalParts: integer (1–160)
- expiresAt: ISO-8601 timestamp (draft upload expiry, 7 days)

**Error responses:**
- 400 VALIDATION_ERROR: when metadata or declared size is invalid
- 401 authentication error: when the bearer JWT is missing or invalid (NestJS `UnauthorizedException` envelope)
- 502 VIDEO_STORAGE_UNAVAILABLE: when multipart initiation fails; no draft is committed

---

#### GET /videos/:id/upload-parts (SI-03.3)

**Request headers:**
- Authorization: Bearer JWT

**Response 200:**
- parts: array of `{ partNumber: integer, etag: string, sizeBytes: integer }`
- totalParts: integer

**Error responses:**
- 401 authentication error: when the bearer JWT is missing or invalid (NestJS `UnauthorizedException` envelope)
- 403 VIDEO_FORBIDDEN: when the caller does not own the draft
- 404 VIDEO_NOT_FOUND: when the video does not exist
- 409 VIDEO_UPLOAD_NOT_OPEN: when the video is not in `draft` status

---

#### POST /videos/:id/upload-parts (SI-03.3)

**Request headers:**
- Authorization: Bearer JWT
- Content-Type: application/json

**Request body:**
- partNumbers: integer array, required; unique values from 1 through `totalParts`, at most 160 items

**Response 200:**
- uploads: array of `{ partNumber: integer, url: string, expiresAt: ISO-8601 timestamp }`
- expiresInSeconds: 900

**Error responses:**
- 400 VALIDATION_ERROR: when a part number is out of range or duplicated
- 401 authentication error: when the bearer JWT is missing or invalid (NestJS `UnauthorizedException` envelope)
- 403 VIDEO_FORBIDDEN: when the caller does not own the draft
- 404 VIDEO_NOT_FOUND: when the video does not exist
- 409 VIDEO_UPLOAD_NOT_OPEN: when the video is not in `draft` status
- 502 VIDEO_STORAGE_UNAVAILABLE: when signing or listing parts fails

---

#### POST /videos/:id/complete (SI-03.4)

**Request headers:**
- Authorization: Bearer JWT
- Content-Type: application/json

**Request body:**
- parts: array of `{ partNumber: integer, etag: string }`, required; must match the uploaded multipart parts

**Response 202:**
- id: string (uuid)
- status: `queued`
- processingAccepted: true

**Error responses:**
- 400 VALIDATION_ERROR: when part descriptors are malformed
- 401 authentication error: when the bearer JWT is missing or invalid (NestJS `UnauthorizedException` envelope)
- 403 VIDEO_FORBIDDEN: when the caller does not own the draft
- 404 VIDEO_NOT_FOUND: when the video does not exist
- 409 VIDEO_UPLOAD_INCOMPLETE: when storage parts or final object size do not match the declaration
- 409 VIDEO_UPLOAD_NOT_OPEN: when the upload cannot be completed from its current state
- 502 VIDEO_STORAGE_UNAVAILABLE: when storage cannot complete or verify the object

---

#### GET /videos/:id (SI-03.3)

**Request headers:**
- Authorization: Bearer JWT

**Response 200:**
- id: string (uuid)
- publicId: string
- title: string
- status: `draft | queued | processing | ready | failed`
- durationSeconds: number | null
- thumbnailUrl: string | null (short-lived signed URL when ready)
- processingErrorCode: string | null

**Error responses:**
- 401 UNAUTHORIZED: when the caller has no valid JWT
- 403 VIDEO_FORBIDDEN: when the caller does not own the video
- 404 VIDEO_NOT_FOUND: when the video does not exist

---

#### GET /videos/:publicId/playback (SI-03.6)

**Response 200:**
- url: string (short-lived signed object GET URL)
- expiresAt: ISO-8601 timestamp (1 hour after issuance)
- contentType: string

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the public ID does not exist
- 409 VIDEO_NOT_READY: when processing has not reached `ready`
- 502 VIDEO_STORAGE_UNAVAILABLE: when URL signing fails

---

#### GET /videos/:publicId/download (SI-03.6)

**Response 200:**
- url: string (short-lived signed object GET URL with attachment disposition)
- expiresAt: ISO-8601 timestamp (1 hour after issuance)
- filename: string (sanitized original filename)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the public ID does not exist
- 409 VIDEO_NOT_READY: when processing has not reached `ready`
- 502 VIDEO_STORAGE_UNAVAILABLE: when URL signing fails

#### Validation Rules — upload contract

- Maximum source size is 10 GiB (10,737,418,240 bytes); the API derives the part count with 64 MiB parts (maximum 160).
- Part upload URLs are valid for 15 minutes; clients resume by listing stored parts and requesting fresh URLs for unfinished parts.
- The API derives bucket and object keys from the owner-scoped video record; callers never provide arbitrary storage identifiers.
- The declared content type is advisory; ffprobe determines whether the completed object is valid video media.
- Completion verifies the returned S3 part list and `HeadObject` size before changing the video state.

### Authorization Matrix

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos/uploads | ✗ | ✓ | ✓ |
| GET /videos/:id | ✗ | ✓ | ✓ |
| GET /videos/:id/upload-parts | ✗ | ✓ | ✓ |
| POST /videos/:id/upload-parts | ✗ | ✓ | ✓ |
| POST /videos/:id/complete | ✗ | ✓ | ✓ |
| GET /videos/:publicId/playback | ✓ when `ready` | ✓ when `ready` | ✓ when `ready` |
| GET /videos/:publicId/download | ✓ when `ready` | ✓ when `ready` | ✓ when `ready` |

Owner is an additional channel-ownership condition for draft endpoints; the authenticated column indicates the required JWT. Playback/download are available to any caller only after `ready`.

### Error Catalog

| error | HTTP | Trigger |
|-------|------|---------|
| VIDEO_FORBIDDEN | 403 | Authenticated user attempts to inspect or mutate another channel's draft/video |
| VIDEO_NOT_FOUND | 404 | Internal UUID or public ID does not match a video |
| VIDEO_UPLOAD_NOT_OPEN | 409 | Part listing/signing or completion is requested for a non-draft video |
| VIDEO_UPLOAD_INCOMPLETE | 409 | Uploaded parts are missing/mismatched or completed object size differs from declaration |
| VIDEO_NOT_READY | 409 | Playback or download is requested before processing reaches `ready` |
| VIDEO_STORAGE_UNAVAILABLE | 502 | S3/MinIO operation or presigning fails |
| VIDEO_PROCESSING_FAILED | persisted code | Media is invalid or processing exhausts retries; API exposes `processingErrorCode` on the owner's status response |

Use the inherited HTTP envelope `{ statusCode, error, message }`; validation failures keep `error: VALIDATION_ERROR`.

### Events/Messages

#### `video.processing.requested`

**Payload:**

```json
{
  "videoId": "uuid",
  "sourceObjectKey": "videos/<video-uuid>/source"
}
```

**Producer:** `VideoProcessingOutboxRelay` (per `phase-03-videos/TD-06`)
**Consumer:** `VideoProcessingProcessor` in the separate worker process (per `phase-03-videos/TD-01`, `TD-03`)
**Trigger:** API verifies multipart completion, then commits `queued` and the outbox row in one database transaction (per `phase-03-videos/TD-06`).
**Delivery semantics:** at-least-once; BullMQ `jobId` is the video ID and worker output is idempotent (per `phase-03-videos/TD-01`, `TD-06`).
**Retry policy:** 3 total attempts with exponential backoff starting at 5 seconds; exhausted transient errors and invalid media end in `failed` with a stable error code (per `phase-03-videos/TD-06`).
**Recovery:** relay scans pending outbox records at startup and every 5 seconds; expired draft multipart uploads are aborted after 7 inactive days (per `phase-03-videos/TD-02`, `TD-06`).

---

## Dependency Map

SI-03.1 (root — configuration and local infrastructure)
└── SI-03.2 — depends on SI-03.1 (database and storage/queue configuration)
    └── SI-03.3 — depends on SI-03.1 + SI-03.2 (multipart upload needs storage and video records)
        └── SI-03.4 — depends on SI-03.1 + SI-03.2 + SI-03.3 (completion verifies the upload and writes the outbox)
            └── SI-03.5 — depends on SI-03.1 + SI-03.2 + SI-03.4 (worker consumes jobs and persists processing output)
                └── SI-03.6 — depends on SI-03.1 + SI-03.2 + SI-03.5 (delivery needs signed URLs and ready objects)
                    └── SI-03.7 — depends on SI-03.1–SI-03.6 (documentation and full Definition of Done)

---

## Deliverables

- [ ] SI-03.1 — Dependências, configuração Joi, MinIO/Redis Compose, buckets privados e CORS.
- [ ] SI-03.2 — Entidades Video/VideoProcessingOutbox, relações, índices e migration reversível.
- [ ] SI-03.3 — Criação de draft, parts/resume, presigned multipart URLs e endpoints owner-only.
- [ ] SI-03.4 — Verificação/completion S3, transação queued+outbox e relay BullMQ recuperável.
- [ ] SI-03.5 — Worker container FFmpeg/ffprobe, metadados, thumbnail, retries, estado terminal e limpeza de drafts expirados.
- [ ] SI-03.6 — URLs presigned de playback/download e entrega direta por byte ranges.
- [ ] SI-03.7 — Documentação atualizada, `progress.md` preenchido e Definition of Done verde.

**Full test suites:**

- [ ] Backend unit/integration tests pass (`docker compose exec nestjs-api npm test -- --runInBand`).
- [ ] Backend E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`).
- [ ] TypeScript compiles cleanly (`docker compose exec nestjs-api npx tsc --noEmit`).
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`).
- [ ] Backend build succeeds (`docker compose exec nestjs-api npm run build`).
- [ ] Real Compose dependencies are healthy and video integration tests use PostgreSQL, MinIO and Redis rather than mocks.
