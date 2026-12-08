---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.3
target_file: test/videos-uploads.e2e-spec.ts
---

# Upload Creation and Resume Test Plan

## Application Overview

The upload API creates an owner-scoped draft and lets the browser send video parts directly to private S3-compatible storage. These scenarios verify the HTTP contract and the real multipart upload state without routing video bytes through NestJS.

## Test Scenarios

### 1. Upload initialization and resume

**Setup:** Reset the test database, bootstrap the Nest application, and use real PostgreSQL and MinIO services.

#### 1.1. creates-owner-draft-and-multipart-upload

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Create an authenticated user with a channel and submit `POST /videos/uploads` with valid title, filename, video content type, and a small declared size.
    - expect: the response is `201` with a UUID, 16-character base64url `publicId`, `status: draft`, 64 MiB `partSizeBytes`, `totalParts: 1`, and expiry.
    - expect: the database row belongs to the caller's channel and MinIO has an active multipart upload for the server-derived key.
    - expect: the response does not contain the multipart upload ID, bucket, or storage key.

#### 1.2. rejects-invalid-upload-metadata-and-size

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Submit requests with a size above 10 GiB, zero/negative size, malformed title, and a non-video content type.
    - expect: each request returns `400` with `error: VALIDATION_ERROR`.
    - expect: no video draft or active multipart upload is left for a rejected request.

#### 1.3. derives-part-count-from-fixed-part-size

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Initialize uploads with sizes of 1 byte, exactly 64 MiB, and exactly 10 GiB.
    - expect: `totalParts` is respectively 1, 1, and 160; the last part may be smaller than 64 MiB.
    - expect: `partSizeBytes` is always 67,108,864.

#### 1.4. lists-uploaded-parts-and-reissues-expired-part-urls

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Request a signed URL for part 1, upload a part directly to MinIO, and call `GET /videos/:id/upload-parts`.
    - expect: the list includes part number, ETag, and size for the uploaded part.
  2. Request fresh signed URLs for the unfinished parts using `POST /videos/:id/upload-parts`.
    - expect: each URL expires after 900 seconds and the request never accepts a caller-supplied key or upload ID.

#### 1.5. blocks-another-channel-from-reading-or-signing-upload-parts

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Create a draft as user A and request its status, uploaded parts, and part URLs as user B.
    - expect: each request returns `403` with `error: VIDEO_FORBIDDEN`.
    - expect: the response does not reveal storage identifiers or part state.
