---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: test/videos-playback.e2e-spec.ts
---

# Video Playback and Download Test Plan

## Application Overview

Playback and download endpoints authorize a ready video by its stable public ID and return short-lived signed storage URLs. The browser streams byte ranges directly from private MinIO while download responses use a sanitized attachment filename.

## Test Scenarios

### 1. Public playback and download delivery

**Setup:** Reset the test database, bootstrap the Nest application, and use real PostgreSQL and MinIO services with a ready video object.

#### 1.1. issues-one-hour-url-for-ready-private-object

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Call `GET /videos/:publicId/playback` anonymously for a ready video.
    - expect: response is `200` with URL, `expiresAt` one hour later, and content type.
    - expect: bucket/object remains private and storage credentials are not returned separately from the short-lived URL.

#### 1.2. streams-range-request-directly-from-object-storage

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Request a signed playback URL and issue a browser-style GET with `Range: bytes=0-99` against MinIO.
    - expect: MinIO returns `206 Partial Content`, the matching `Content-Range`, and only the requested bytes.
  2. Request a second non-overlapping range using the same unexpired URL.
    - expect: the second request also returns only its requested byte range; NestJS does not proxy the object body.

#### 1.3. downloads-with-sanitized-attachment-filename

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Call `GET /videos/:publicId/download` for a ready video whose original filename contains path separators or control characters.
    - expect: response is `200` with a signed URL valid for one hour and a sanitized filename.
    - expect: following the URL returns an attachment disposition; playback delivery remains inline.

#### 1.4. rejects-missing-and-not-ready-public-videos

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-07T16:08:52-03:00

**Steps:**
  1. Request playback and download for an unknown public ID, a draft, and a processing video.
    - expect: an unknown ID returns `404 VIDEO_NOT_FOUND`.
    - expect: draft and processing videos return `409 VIDEO_NOT_READY` for anonymous and authenticated callers.
