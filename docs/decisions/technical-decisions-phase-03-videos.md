---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-07
scope_description: "Backend upload, storage access, queue and video processing choices for Phase 03."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — API, persistence, queue producer and separate video worker.
- `next-frontend/` — no frontend implementation in this backend phase; the upload and playback decisions define the client-to-API/object-storage contract only.

---

## TD-01: Video Processing Queue

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** Metadata extraction and thumbnail generation must happen outside request handling. The queue must survive API/worker restarts, support retries, and fit the NestJS backend. Redis is not in the current Compose stack, so the choice also adds an infrastructure service.

**Options:**

### Option A: BullMQ backed by Redis
- A NestJS API publishes durable video-processing jobs to BullMQ and a separate worker consumes them. BullMQ provides retry/backoff and recovery behavior; the Compose stack adds Redis.
- **Pros:** Native NestJS integration; clear producer/worker boundaries; built-in retries, job lifecycle and stalled-job recovery; scales workers separately from the API.
- **Cons:** Adds Redis and operational configuration; jobs are at-least-once, so processors must be idempotent; Redis is not the source of truth for video state.

### Option B: RabbitMQ with NestJS microservices
- The API publishes messages to a RabbitMQ exchange and a consumer acknowledges or requeues them.
- **Pros:** Mature broker semantics, routing and dead-letter support; suitable for multiple independent consumers.
- **Cons:** Adds more broker configuration; NestJS integration and retry/dead-letter behavior require more application wiring for this single job type.

### Option C: PostgreSQL-backed job table
- The API stores pending jobs in PostgreSQL and workers claim rows with locking and polling.
- **Pros:** Reuses existing infrastructure and can share transactions with video state.
- **Cons:** Requires custom locking, polling, retry and job cleanup behavior; processing load and operational concerns share the application database.

**Recommendation:** **Option A (BullMQ + Redis)** — it provides the cleanest NestJS producer/worker integration and built-in retry/recovery semantics for the CPU-heavy, independently scalable video workload.

**Decision:** A (BullMQ + Redis)

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.7`, `redis:7-alpine`

**Sources:** [BullMQ with NestJS](https://docs.bullmq.io/guide/nestjs/), [BullMQ retrying failed jobs](https://docs.bullmq.io/guide/retrying-failing-jobs), [BullMQ job delivery and stalled jobs](https://docs.bullmq.io/guide/jobs/stalled)

---

## TD-02: Large Video Upload Protocol

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance"

**Context:** Sending a 10GB request body through NestJS would tie up API bandwidth and resources. The client needs a resumable upload path, while the backend must authenticate ownership, cap size, and confirm completion before processing.

**Options:**

### Option A: Direct S3-compatible multipart upload with short-lived presigned part URLs
- The API creates a draft and multipart upload on the configured S3-compatible storage, then returns short-lived URLs for requested parts. The browser sends parts directly to storage and calls the API to complete; the API verifies the object and enqueues processing.
- **Pros:** Video bytes bypass the API; multipart parts can be retried or resumed; storage holds the assembled object; the same AWS SDK v3 API works against MinIO and S3.
- **Cons:** Requires a multipart upload state/handshake and CORS; the API must validate part numbers, declared size and completion; abandoned multipart uploads need explicit cleanup.

### Option B: Stream the request through the API to object storage
- The browser sends one long upload request to NestJS, which streams the bytes to storage without buffering the whole file.
- **Pros:** Simpler client/storage protocol; all authorization and validation happen in the API.
- **Cons:** API still carries all upload traffic and connection lifetime; network failures restart more work; proxy and timeout limits complicate 10GB transfers.

### Option C: Resumable tus server in the API tier
- The client uploads chunks through a tus endpoint, with the API or a tus server assembling/persisting upload state.
- **Pros:** Standardized resumable protocol with well-defined client behavior.
- **Cons:** Adds a separate protocol/server integration and still requires deliberate object-storage integration and upload-state lifecycle handling.

**Recommendation:** **Option A (S3-compatible multipart with presigned part URLs)** — it meets the 10GB and resume requirements while keeping the API out of the data path; use the already-decided S3-compatible storage with MinIO locally.

**Decision:** A (Direct S3-compatible multipart upload)

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`

**Revisions:**
- 2026-12-07 — Contract fixed at a 10 GiB maximum and 64 MiB parts; part URLs expire after 15 minutes and can be reissued from the multipart upload ID and uploaded-part list; inactive draft uploads expire after 7 days and are aborted by worker cleanup. Rationale: make large uploads resumable with bounded storage usage.

**Sources:** [AWS multipart upload overview](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html), [S3 multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [AWS SDK for JavaScript v3 presigned URLs](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html), [MinIO S3 API compatibility](https://min.io/docs/minio/linux/reference/s3-api-compatibility.html)

---

## TD-03: Video Worker and Media Inspection

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Probing media and decoding a frame can consume CPU, memory and disk. The API must remain responsive, and worker failures must not interrupt upload or playback endpoints.

**Options:**

### Option A: Separate worker container using FFmpeg/ffprobe CLI
- Run a dedicated worker process/container from the backend codebase, connected to the queue, database and object storage. It downloads the completed source to temporary disk, invokes `ffprobe` for duration/stream/container metadata, extracts one thumbnail frame with `ffmpeg`, uploads the thumbnail, and updates the video.
- **Pros:** Isolates CPU and disk usage from the API; worker count/resources can scale separately; FFmpeg provides mature media inspection and frame extraction; no Node wrapper is required.
- **Cons:** Requires a maintained FFmpeg image and bounded temporary disk; subprocess arguments, timeouts and cleanup need careful handling.

### Option B: Run queue processors inside the API container
- The API process consumes the queue and invokes FFmpeg alongside HTTP request handling.
- **Pros:** Fewer containers and simpler local startup.
- **Cons:** CPU/disk pressure competes with HTTP traffic; API restarts interrupt both responsibilities; cannot scale processing independently.

### Option C: Managed transcoding service
- Upload to object storage and invoke a cloud media-processing service for inspection and thumbnail output.
- **Pros:** Managed scaling and reduced FFmpeg operations work.
- **Cons:** Adds a provider-specific dependency and cost; does not match the local Compose/MinIO development architecture.

**Recommendation:** **Option A (separate FFmpeg worker)** — it matches the target architecture, isolates heavy work, and provides the required metadata and thumbnail without introducing a managed service.

**Decision:** A (Separate worker container with FFmpeg/ffprobe)

**Libraries:** FFmpeg/ffprobe CLI (container binaries; no new Node media wrapper)

**Sources:** [FFprobe documentation](https://www.ffmpeg.org/ffprobe.html), [BullMQ NestJS worker integration](https://docs.bullmq.io/guide/nestjs/)

---

## TD-04: Playback and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Browsers need byte-range responses to seek and start playback before downloading the complete object. The API should authorize access and return delivery information without proxying large response bodies.

**Options:**

### Option A: Short-lived presigned object GET with direct byte-range requests
- The API issues a short-lived presigned GET URL for a ready video; the browser requests the object directly from S3-compatible storage. The same storage GET supports range requests for playback and a `Content-Disposition: attachment` response override for download.
- **Pros:** Video egress bypasses NestJS; storage handles `Range` and `206 Partial Content`; one delivery path supports streaming and download.
- **Cons:** Requires correct public/storage endpoint configuration and browser CORS; URLs are bearer credentials until expiry; anonymous playback is available only for videos the API permits.

### Option B: API proxy with explicit range forwarding
- The API reads object storage and forwards the client's range request and partial response.
- **Pros:** API retains control of response headers and access checks on each request; storage endpoints remain hidden.
- **Cons:** Every playback/download byte traverses the API and consumes its connections and bandwidth; range and client-disconnect handling add complexity.

### Option C: HLS/DASH segment delivery
- A processing stage creates segmented adaptive-bitrate media and a manifest, served from storage or a CDN.
- **Pros:** Enables adaptive bitrate and better performance on variable networks.
- **Cons:** Adds transcoding, packaging, multiple output assets and a manifest/segment contract beyond Phase 03's requirements.

**Recommendation:** **Option A (direct presigned GET)** — object storage supports byte ranges and keeps large data transfers off the API; keep originals private and authorize URL issuance through the API.

**Decision:** A (Direct presigned GET with byte-range playback)

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`

**Revisions:**
- 2026-12-07 — Ready videos are anonymously playable/downloadable in this phase; drafts are owner-only. The API issues a private-object GET URL valid for 1 hour, and clients renew it through the API when needed. Rationale: support public playback while keeping bucket access private and credentials temporary.

**Sources:** [Amazon S3 GetObject and Range](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html), [Amazon S3 object downloads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/download-objects.html), [AWS SDK for JavaScript v3 presigned URLs](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html)

---

## TD-05: Stable Unique Video URL Identifier

**Scope:** Backend

**Capability:** Geração de URL única por vídeo, sem conflito com outros vídeos

**Context:** A video URL must remain stable when its title changes and must not collide across channels. The identifier is part of a user-facing route and should not expose database ordering.

**Options:**

### Option A: Random opaque identifier with a unique database constraint
- Generate a short URL-safe random identifier with Node's cryptographic random source, store it in a unique indexed column, and retry generation if the database reports a collision.
- **Pros:** Independent from title/channel changes; compact and non-sequential; database constraint is the final uniqueness guarantee; no additional library.
- **Cons:** The identifier is not human-readable; collision handling must be explicit.

### Option B: Slug from video title
- Normalize the title into a route slug and add a suffix when it conflicts.
- **Pros:** Readable and descriptive URLs.
- **Cons:** Title edits affect identity or require redirects; common titles need collision handling; exposes title text in the route.

### Option C: Database UUID as the public identifier
- Use the persisted UUID directly in the video route.
- **Pros:** Simple and unique by construction; no extra generation flow.
- **Cons:** Longer URL than a short opaque token; exposes a database-shaped identifier.

**Recommendation:** **Option A (short opaque random ID plus unique constraint)** — it keeps routes compact and stable, while the database uniqueness constraint prevents conflicting URLs.

**Decision:** A (Short random ID with a unique constraint)

**Libraries:** Node.js `node:crypto` (built-in, Node 25.6.0)

**Revisions:**
- 2026-12-07 — Generate 12 cryptographically random bytes encoded as 16 base64url characters; retry generation up to 3 times on a unique-constraint collision, then return a conflict error. Rationale: make the route format and collision path executable.

---

## TD-06: Processing State, Delivery Guarantees, and Failures

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The draft is created before storage transfer, while queue delivery and workers can fail or retry. Database state must distinguish incomplete uploads, waiting work, active work, completed media and terminal errors; duplicate deliveries must not create duplicate output or corrupt state.

**Options:**

### Option A: Persisted state machine plus transactional outbox and idempotent worker
- Create the video as `draft` at upload initiation. After multipart completion is verified, atomically transition it to `queued` and write a processing outbox event; a dispatcher publishes that event to BullMQ. The worker transitions to `processing`, writes metadata/thumbnail, then marks `ready`. Retry transient failures with bounded exponential backoff; after exhaustion mark `failed` and preserve an error code. Worker writes are idempotent by video ID.
- **Pros:** The database remains authoritative; the outbox closes the commit-versus-publish failure window; persisted statuses represent the lifecycle; retries tolerate transient storage/worker failures and duplicate delivery.
- **Cons:** Adds an outbox table and dispatcher/reconciliation path; idempotency and retryable versus permanent errors must be explicit.

### Option B: Update status and enqueue directly from the API
- After upload completion, set status to processing and call BullMQ directly; retry only within the request or let a client repeat completion.
- **Pros:** Fewer moving pieces and no outbox table.
- **Cons:** A process failure between database commit and enqueue can strand a video; retries and duplicate requests need custom recovery.

### Option C: Treat queue state as the lifecycle source
- Keep a draft row and derive processing/ready/failed from BullMQ job state.
- **Pros:** Avoids duplicating queue states in the database.
- **Cons:** Job retention/cleanup can erase state needed by API consumers; queue state and persisted video metadata become separate sources of truth.

**Recommendation:** **Option A (state machine + outbox)** — it makes draft creation immediate, gives the API durable lifecycle state, and prevents a completed upload from being silently lost when the broker is unavailable.

**Decision:** A (Persisted lifecycle, transactional outbox, bounded retries, idempotent processing)

**Libraries:** `typeorm@^0.3.28` (already installed), `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.7`

**Revisions:**
- 2026-12-07 — State transitions are `draft → queued → processing → ready|failed`; the API commits `queued` plus an outbox row, and an outbox relay publishes pending events at startup and every 5 seconds with the video ID as the idempotent BullMQ job ID. Jobs get 3 attempts total with exponential backoff starting at 5 seconds; exhausted or invalid-media jobs become `failed`. A worker sweep aborts multipart uploads for drafts inactive for 7 days. Rationale: recover after broker/process outages and define observable terminal behavior.

**Sources:** [BullMQ job lifecycle](https://docs.bullmq.io/guide/architecture), [BullMQ retrying failed jobs](https://docs.bullmq.io/guide/retrying-failing-jobs), [BullMQ at-least-once and stalled jobs](https://docs.bullmq.io/guide/jobs/stalled)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Video Processing Queue | BullMQ + Redis | A |
| TD-02 | Cross-layer | Large Video Upload Protocol | Direct multipart upload to S3-compatible storage | A |
| TD-03 | Backend | Video Worker and Media Inspection | Separate worker container using FFmpeg/ffprobe | A |
| TD-04 | Cross-layer | Playback and Download Delivery | Short-lived presigned GET with byte ranges | A |
| TD-05 | Backend | Stable Unique Video URL Identifier | Short random ID and database unique constraint | A |
| TD-06 | Backend | Processing State, Delivery Guarantees, and Failures | Persisted lifecycle, transactional outbox, bounded retries, idempotent worker | A |
