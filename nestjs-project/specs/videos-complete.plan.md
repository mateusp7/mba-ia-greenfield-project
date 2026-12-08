---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.4
target_file: test/videos-complete.e2e-spec.ts
---

# Upload Completion and Queue Test Plan

## Application Overview

The completion endpoint assembles verified multipart parts, confirms the final object size, and atomically persists the queued video state with an outbox event. A relay publishes durable work to BullMQ so broker outages do not lose processing requests.

## Test Scenarios

### 1. Upload completion and processing enqueue

**Setup:** Reset the test database, bootstrap API and relay, and use real PostgreSQL, MinIO, and Redis services.

#### 1.1. rejects-missing-parts-and-size-mismatch

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Complete an upload with a missing part, an ETag that does not match MinIO, and an object whose actual length differs from `expected_size_bytes`.
    - expect: each completion returns `409` with `error: VIDEO_UPLOAD_INCOMPLETE`.
    - expect: the video remains `draft`, no outbox row is inserted, and no BullMQ job is present.

#### 1.2. commits-queued-state-and-outbox-atomically

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Complete a valid multipart upload and query the video and outbox rows after the response.
    - expect: the endpoint returns `202` with `status: queued`.
    - expect: exactly one pending `video.processing.requested` row exists for that video.
  2. Force the database transaction to fail while inserting the outbox row.
    - expect: the status transition rolls back and no partial queued state is visible.

#### 1.3. republishes-pending-outbox-after-redis-recovery

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Complete an upload while Redis is unavailable.
    - expect: the API retains the committed `queued` status and unpublished outbox event.
  2. Restore Redis and wait for the relay interval.
    - expect: the relay publishes the job and fills `published_at` without requiring another client request.

#### 1.4. deduplicates-repeated-completion-and-relay-delivery

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Repeat completion after the source object has been assembled and trigger the relay more than once for the same event.
    - expect: completion is idempotent and the queue contains at most one logical job with the video UUID as `jobId`.

#### 1.5. configures-bounded-retries-and-exponential-backoff

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Inspect the queued job options from real Redis.
    - expect: `attempts` is 3 and exponential backoff starts at 5000 ms.
    - expect: completed and failed queue records use bounded retention.
