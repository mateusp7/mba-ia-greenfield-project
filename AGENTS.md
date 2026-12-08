# AGENTS.md

## Project Overview

StreamTube — a video sharing platform (YouTube-like). Users can upload, manage, and publish videos. Anonymous users can watch freely; social features (comments, subscriptions, likes) require authentication.

More info in the project overview: [docs/project-plan.md](docs/project-plan.md)

## Repository Structure

This is a monorepo with two main areas:

- `nestjs-project/` — Backend API (NestJS 11, TypeScript, Express). Contains the authentication, users, channels, and videos modules.
- `docs/` — Project documentation, architecture diagrams, and planning.
- `next-frontend/` — Next.js frontend for the base and authentication phases

## Architecture (C4 Container Diagram)

See `docs/diagrams/software-arch.mermaid` for the full diagram. Key containers:

- **Frontend** (Next.js) → calls API via REST, streams from Object Storage
- **API** (Nest.js) → business rules, auth, reads/writes DB, uploads to storage, publishes jobs to queue, sends emails
- **Video Worker** (FFmpeg) → consumes jobs from queue, processes videos, updates DB and storage
- **Database** (PostgreSQL) → users, channels, videos, and the processing outbox
- **Object Storage** (S3/MinIO) → video files and thumbnails
- **Message Queue** (BullMQ backed by Redis) → video processing jobs published by the API and consumed by the worker
- **Email Service** (SMTP) → account confirmation and password recovery

## Phase 03 — Video upload and processing

The API creates a draft and signs multipart PUT URLs for direct uploads to
private MinIO storage. After upload completion, the API records a processing
event in the PostgreSQL outbox and relays it to BullMQ. The separate
`video-worker` Compose service uses ffprobe to read metadata and FFmpeg to
generate a thumbnail. Ready videos support anonymous streaming by byte range
and download through signed URLs.

See the [backend guide](nestjs-project/CLAUDE.md#video-upload-and-delivery)
for routes, configuration, and Docker Compose commands.

## Docker Networking

This project runs entirely in Docker containers. When configuring connections between services (database, cache, queue, etc.), **always use the Docker Compose service name** as the host — never `localhost` or `127.0.0.1`.

Inside a container, `localhost` refers to the container itself, not the host machine or other containers. Services communicate through the Docker Compose network using their service names (e.g., `db`, `nestjs-api`).

- **Correct:** `DB_HOST=db` (the Compose service name)
- **Wrong:** `DB_HOST=localhost`

This applies to all environment variables, configuration files, and code that references service hosts.

## Working Principles

- **Single Responsibility:** each module, service, and function should have a clear, focused responsibility. Re-evaluate adherence at every step — when a module starts owning logic or entities that are not its own (e.g., a service creating an entity from another domain), extract it immediately into the proper module instead of deferring to a later corrective task.
- **Type Safety:** Strict TypeScript usage across all layers.
- **Testing:** Strong emphasis on pyramid testing at all levels to ensure reliability and maintainability.
- **Code Quality:** Use ESLint and Prettier for consistent code style. Code reviews should focus on readability, maintainability, and adherence to best practices.
- **Documentation:** Comprehensive docs for architecture, setup, and troubleshooting in `docs/`.

## Definition of Done (Technical)

A change is only considered complete when **all** of the following pass:

1. The relevant test suite passes (unit + integration + e2e affected by the change).
2. The full test suite passes before finishing the task.
3. TypeScript compiles cleanly: `npx tsc --noEmit` exits with code 0. Compilation errors must never be left as debt for future tasks.
4. Lint passes: `npm run lint`.

If any of these fails, the task is not done — fix the underlying issue before declaring completion.


## Git Conventions

- **Main branch:** `main` — never commit directly to it
- Branches: `feature/*`, `bugfix/*`, `hotfix/*`, `docs/*`
- **Commits:** short, descriptive messages focused on the "why" of the change
- **Workflow:** Git Flow conventions. Two long-lived branches:
  - `main` — stable, production-ready code 
  - `dev` — integration branch; all feature/bugfix/hotfix branches start from `dev` and merge back into `dev`
  - When `dev` is stable, it is merged into `main`

## Testing Policy

Every change must be tested. During development, run only the tests related to the modified code. Before finishing, always run the full test suite to ensure nothing is broken.

## Scope Limits

- Work on **one feature, fix, or refactoring at a time** — do not mix scopes
- Do not include cosmetic changes (formatting, renaming) alongside functional changes
- If something out of scope comes up during work, note it as a separate task instead of acting on it
- Focus on the defined scope for each task to ensure clarity and maintainability of the codebase.
- If you identify a necessary change that is out of scope, create a new issue or task for it instead of including it in the current work.

## Codex Skills and Agents

Project skills live in `.agents/skills/`. Use the relevant skill for the task at hand; do not load unrelated skills. Invoke a skill by name (for example `$plan-context`) or follow it when its description matches the request. Supporting files are kept beside each skill.

- Backend work in `nestjs-project/`: consult `$project-nestjs-rules` and `$testing-guide-nestjs-project` when relevant.
- Frontend work in `next-frontend/`: consult `$project-nextjs-rules` and `$testing-guide-next-frontend` when relevant.
- Planning workflows and specialized readers are available in `.agents/skills/` and `.codex/agents/`.
- Reusable project subagents are defined as TOML profiles in `.codex/agents/`. Delegate only independent read-heavy planning steps in parallel; keep dependent writes and user decisions in the main agent.

Codex file work uses shell tools such as `rg`, `rg --files`, `sed`, and `cat`. Reader-agent profiles describe a read-only workflow but inherit the parent session permissions. Ask questions directly in the conversation.

## Library Documentation Lookup

Before implementing any feature, you MUST use the **context7** MCP tool to look up the relevant library APIs and official documentation.

Always:

- Check the installed library version in the project manifest
- Retrieve the corresponding documentation using context7
- Cross-reference APIs to avoid deprecated or incompatible patterns
- Follow the official documentation over training data

Skip documentation lookup only for trivial operations such as:

- Variable declarations
- Basic control flow
- Simple CRUD using established project patterns

If a library is involved and there is uncertainty, documentation lookup is mandatory.
If the documentation returned does not match the installed version, flag the discrepancy before proceeding.