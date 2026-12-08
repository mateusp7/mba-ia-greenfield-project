---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "bullmq":
    version: "^6.7.7"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1185.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1185.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "redis":
    version: "7-alpine (Docker image tag)"
    context7_id: "/redis/docs"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "ffmpeg/ffprobe":
    version: "OS package in worker image (no npm dependency)"
    context7_id: "/websites/ffmpeg_documentation"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "node:crypto":
    version: "Node.js 25.6.0 (built-in)"
    context7_id: "/nodejs/node"
    fetched_at: "2026-12-07T15:49:06-03:00"
  "typeorm":
    version: "^0.3.28 (already installed)"
    context7_id: "/typeorm/typeorm"
    fetched_at: "2026-12-07T15:49:06-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T15:48:24-03:00"
---

# Library References — phase-03-videos

Context7-sourced references for the selected libraries and runtime tools. The backend manifest currently has NestJS 11 and TypeORM 0.3.28; the new package ranges below are compatible with that baseline. Confirm the resolved lockfile versions when implementation begins.

## Version verification

O lockfile do SI-03.1 resolveu `@nestjs/bullmq@11.0.5`, `bullmq@6.7.13`, `@aws-sdk/client-s3@3.1186.0` e `@aws-sdk/s3-request-presigner@3.1186.0` dentro dos intervalos do plano.

Context7 served current documentation rather than an exact snapshot for BullMQ 6.7.7 and AWS SDK 3.1185.0. The selected versions were cross-checked against the projects' official release histories: BullMQ 6.7.7 is in the 6.7 series, AWS SDK 3.1185.0 was released on 2026-12-04, and `@nestjs/bullmq` 11.0.5 explicitly adds BullMQ 6 support. `^6.7.7` allows compatible patch updates; record the resolved lockfile version when installing. [BullMQ releases](https://github.com/taskforcesh/bullmq/releases), [AWS SDK v3 releases](https://github.com/aws/aws-sdk-js-v3/releases), [`@nestjs/bullmq` 11.0.5 release](https://github.com/nestjs/bull/releases/tag/%40nestjs%2Fbullmq%4011.0.5).

### @nestjs/bullmq

**Used by:** `phase-03-videos/TD-01` and `TD-06`.

**Install:** `npm install @nestjs/bullmq@^11.0.5 bullmq@^6.7.7`.

NestJS's integration uses `BullModule.forRoot()` for the Redis connection, `BullModule.registerQueue()` to provide a named queue, and `@Processor()` + `WorkerHost` in a provider for a consumer. The implementation uses a separate worker bootstrap/container, so the API registers the producer queue and the worker registers the processor with the same queue name. Inject configuration from the project's namespaced config factories; use the Compose service hostname `redis`.

**Version check:** `@nestjs/bullmq@11.0.5` is the Nest 11 line and its release notes add BullMQ 6 support. The current 12.x line aligns with Nest 12 and is not selected for the installed Nest 11 application. BullMQ 6.7.7 is selected as a current 6.x version accepted by the integration.

**Retry and idempotency contract:** BullMQ job `attempts` is the total attempt count; configure 3 attempts and exponential backoff starting at 5 seconds. Use the video ID as `jobId` so a relay retry does not enqueue duplicate work. BullMQ delivery is at-least-once, so worker writes and object keys remain idempotent by video ID. Keep completed/failed job retention bounded so Redis does not become the video-state source of truth.

**Context7:** [`@nestjs/bullmq` README](https://github.com/nestjs/bull/blob/%40nestjs/bull@11.0.5/packages/bullmq/README.md), [NestJS queues](https://docs.nestjs.com/techniques/queues), [BullMQ retries](https://docs.bullmq.io/guide/retrying-failing-jobs), [BullMQ deduplication](https://docs.bullmq.io/guide/jobs/deduplication), [stalled jobs](https://docs.bullmq.io/guide/jobs/stalled).

### bullmq

**Used by:** `phase-03-videos/TD-01` and `TD-06`.

Queue connection and API remain BullMQ 6-compatible. The API relay adds a job only after the video and outbox row commit. If enqueue succeeds but the relay crashes before marking the outbox row published, the same `jobId` makes the retry safe. The worker marks `processing` on claim, writes deterministic metadata/thumbnail keys, then marks `ready`; a terminal failure or invalid media marks `failed`.

**Context7:** [BullMQ architecture and job lifecycle](https://docs.bullmq.io/guide/architecture), [retry/backoff options](https://docs.bullmq.io/guide/retrying-failing-jobs), [job deduplication](https://docs.bullmq.io/guide/jobs/deduplication).

### @aws-sdk/client-s3

**Used by:** `phase-03-videos/TD-02` and `TD-04`.

Use the AWS SDK v3 `S3Client` and command API against the already-selected S3-compatible object storage. For MinIO, set the internal endpoint to `http://minio:9000`, a region value, credentials from configuration, and `forcePathStyle: true`. Keep originals and thumbnails in private buckets/prefixes; use stable keys based on the internal video ID, not user-supplied filenames.

**Multipart flow:** `CreateMultipartUploadCommand` returns the storage upload ID; `UploadPartCommand` is signed per part; `ListPartsCommand` supports resume; `CompleteMultipartUploadCommand` assembles the object; `AbortMultipartUploadCommand` cancels it. Use 64 MiB parts for the 10 GiB ceiling (160 parts maximum), verify the completed object's actual length with `HeadObjectCommand`, then atomically update the video to `queued` and insert its outbox row. AWS multipart rules allow up to 10,000 parts, with a 5 MiB minimum for non-final parts and a 5 GiB maximum part size.

**MinIO signed URL host:** presigned URLs must contain a host reachable by the browser and the same host used when signing. Configure a second S3 client for signing against `S3_PUBLIC_ENDPOINT=http://localhost:9000`; API/worker object operations use `S3_INTERNAL_ENDPOINT=http://minio:9000`. Do not rewrite the host after signing. Enable MinIO CORS for the allowed frontend origin and required `PUT`/`GET`/`HEAD` methods/headers.

**Context7:** [AWS SDK v3 code examples](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html), [multipart overview](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html), [multipart limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [MinIO S3 API compatibility](https://min.io/docs/minio/linux/reference/s3-api-compatibility.html).

### @aws-sdk/s3-request-presigner

**Used by:** `phase-03-videos/TD-02` and `TD-04`.

Use `getSignedUrl(client, command, { expiresIn })` for each `UploadPartCommand` (900 seconds) and ready-video `GetObjectCommand` (3600 seconds). Clients resume by requesting the uploaded-part list from the API and obtaining fresh URLs for unfinished parts. The API must not accept arbitrary bucket/key input from the caller; it derives the authorized object key from the video's database record.

For download, sign `GetObjectCommand` with `ResponseContentDisposition: attachment` and a sanitized filename. Playback uses the same private object without the attachment override. S3 GET supports the `Range` request header and returns `206 Partial Content`; range requests go directly to the signed storage URL so the API does not proxy video bytes. The API can issue a replacement signed URL when the current one expires.

**Context7:** [AWS SDK v3 presigned URLs](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html), [S3 GetObject Range contract](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html).

### redis

**Used by:** `phase-03-videos/TD-01`.

Run Redis as the `redis` Compose service using the `redis:7-alpine` image tag and a persistent `/data` volume for local queue recovery. Configure BullMQ connections through the service hostname, not `localhost`. Keep PostgreSQL as the source of truth for video lifecycle and outbox state; Redis persistence is for queue durability only.

**Context7:** [Redis persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/), [Redis in Docker](https://redis.io/docs/latest/operate/oss_and_stack/install/install-stack/docker/).

### ffmpeg/ffprobe

**Used by:** `phase-03-videos/TD-03`.

Install the `ffmpeg` OS package in the dedicated worker image. Use `ffprobe` with error-only logging, JSON output, `-show_format` and `-show_streams` to read duration and format/video/audio stream metadata. Invoke the process without a shell, impose a timeout, and cap output size. Use `ffmpeg` to seek to a bounded timestamp, extract exactly one frame and scale it to the chosen thumbnail dimensions; no transcoding is in scope. Store temporary source/frame files on a worker volume with a `finally` cleanup path. The worker needs enough scratch space for a maximum source file plus generated output.

**Context7:** [ffprobe documentation](https://www.ffmpeg.org/ffprobe.html), [thumbnail/frame extraction examples](https://ffmpeg.org/ffmpeg-all.html#thumbnail).

### node:crypto

**Used by:** `phase-03-videos/TD-05`.

Use the built-in `randomBytes(12).toString('base64url')` to make a 16-character URL-safe ID. Twelve random bytes encode to 16 base64url characters without padding. Persist the result under a unique database index and retry up to three times on a unique violation; do not add an npm ID-generation dependency.

**Context7:** [Node.js `crypto.randomBytes`](https://nodejs.org/api/crypto.html#cryptorandombytessize-callback), [Buffer `base64url` encoding](https://nodejs.org/api/buffer.html#buffers-and-character-encodings).

### typeorm

**Used by:** `phase-03-videos/TD-06`; already installed as `typeorm@^0.3.28`.

Use `DataSource.transaction()` for the single database boundary that changes the video to `queued` and inserts its outbox record. Every query in the callback must use the provided transactional `EntityManager`, not an injected/global repository. Create schema changes through versioned migrations; keep `synchronize: false`.

**Context7:** [TypeORM 0.3.28 transactions](https://typeorm.io/docs/advanced-topics/transactions/), [TypeORM migrations](https://typeorm.io/docs/migrations/).
