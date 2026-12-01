<div align="center">

<img src="client/public/brand/wordmark-dark.png" alt="ReelStack" height="56" />

### Ask any video. Jump straight to the answer.

A long-form video platform built with the MERN stack and TypeScript. It has adaptive HLS streaming, hardened JWT auth with refresh-token rotation, and **Ask the Video**: ask a question about a lecture or talk and get an answer that cites the exact second it was said.

![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Node](https://img.shields.io/badge/Node-%E2%89%A524-5FA04E?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-8-47A248?logo=mongodb&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-FF4438?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Vitest](https://img.shields.io/badge/tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)

</div>

---

## Contents
- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Auth flow](#auth-flow)
- [Getting started](#getting-started)
- [Local infrastructure (Docker)](#local-infrastructure-docker)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [API](#api)
- [Project layout](#project-layout)
- [Testing](#testing)
- [Roadmap](#roadmap)

---

## Features

### Built
- **JWT auth with refresh-token rotation:**
  - short-lived access token, kept in memory on the client
  - refresh token in an `httpOnly` cookie scoped to `/api/auth`
  - **reuse detection**: replaying a token that has already been rotated revokes the whole session family
- **Session management:** list every signed-in device, sign one out, or sign out everywhere.
- **Roles and permissions:** `user`, `moderator` and `admin`, with one permission map shared by the client and the server (`shared/src/permissions.ts`).
- **Rate limiting:**
  - per-IP and per-email limits on login, register, refresh and the username check
  - backed by **Redis**, with an automatic **MongoDB fallback** if Redis is down
- **Hardening:**
  - argon2id password hashing
  - Helmet security headers
  - a CSRF header check on cookie-authenticated routes
  - constant-time login (a dummy hash is checked when the user doesn't exist)
  - 100 KB JSON body limit
- **Three-step signup:**
  - **Account:** email, password with a strength meter, confirm password.
  - **Profile:** name, a unique `@username` with a live availability check, date of birth (13 or older).
  - **Interests:** pick topics and accept the terms.
  - Every rule is validated by the same zod schema on the client and the API.
- **Real catalogue (Phase 4a):**
  - Home: a featured stage of the most-watched videos, Top 10, Fresh, **For you** (matched to the topics picked at signup) and one shelf per category
  - Explore by category with **cursor pagination** (`createdAt, _id`, so equal timestamps are never skipped or repeated) and "Load more"
  - search on a MongoDB **text index** (title matches rank above description matches), also in the ⌘K palette
  - channel pages with video and subscriber counts; owners also see their unlisted videos there
  - "Up next" on the watch page: same category first, then newest
  - one listing rule everywhere: only ready, public videos that aren't taken down and whose owner isn't suspended ever appear in a list; unlisted videos open only by link
  - every video has a **category** (the same 8 topics as signup interests), picked while it uploads or later
- **Your library on the server (Phase 4b):**
  - likes, Watch later, watch history and subscriptions are stored per account under `/api/me`, with a Subscriptions feed
  - the watch page resumes where you stopped; history can be paused, cleared or edited
  - **race-safe counters:** a like or subscribe moves the count only when a row was really inserted or deleted, so double clicks and parallel requests can't skew it
  - buttons update optimistically and roll back with a message if the server refuses; clicks on one button reach the server in order
- **Comments (Phase 4c):** newest first, one level of replies (oldest first), edit, delete by the author, the video's owner or a moderator (audited); a deleted comment with replies stays as a tombstone; 10 a minute and 200 a day per user; a suspended user's comments are hidden until unban; deleting a video removes its comments, likes, saves and history entries
- **Reporting:** signed-in users report a video or a comment (spam, harassment, hate speech, violent or graphic, sexual content, misinformation, copyright, or something else with a short explanation). One open report per person per item, 10 an hour and 50 a day, never your own content, and nothing is hidden until a moderator decides. Reports close by themselves when the content is deleted or removed elsewhere
- **View counts:** a view counts once per viewer per 30 minutes (Redis `SET NX EX`) and only with a valid playback token for that video; counts wait in a Redis hash and the worker adds them to MongoDB in one batch every 30 s (falls back to a direct `$inc` if Redis is down)
- **Client UI:**
  - a cinematic home page with a featured "stage" and shelves
  - Explore, Subscriptions, History, Watch later, Liked and Library pages, plus channel pages
  - a ⌘K search palette
  - a floating glass sidebar on desktop and a drawer on mobile
  - light and dark themes, responsive from 390px up
- **Watch page:** the HLS player (resumes where you stopped), channel link with Subscribe, Like, Save, share-at-this-moment, views, category, comments and Up next
- **Admin console** (`/admin`) for moderators and admins:
  - **Dashboard:** live user totals, a 30-day signup chart, role split, top interests, newest members, video count, storage used and pipeline failures
  - **Users:** search by name, email or @handle; filter by role and status; change roles; sign a user out of every device; suspend or unsuspend
  - **Audit log:** every admin action, who did it and when
  - **Videos:** every upload with owner, size, resolution and pipeline state; remove with a reason (the owner sees it), restore, re-run a failed file check, all audited
  - **Reports:** one case per reported video or comment, grouping every report on it (reasons with counts, the newest reporters' notes, a link to the author for suspending); **dismiss** or **remove** the content, both audited; open and resolved tabs; an open-count badge in the nav and on the dashboard
  - **After login, staff choose** between the admin console and the app (and can remember the choice)
- **Direct-to-storage video uploads:**
  - the browser splits the file into 10 MB parts and PUTs them **straight to S3-compatible storage** (RustFS locally, R2 in prod) with presigned URLs; video bytes never pass through the API
  - 4 parts in flight, per-part retry with backoff and a fresh URL, live MB/s and time left, cancel at any point (the multipart upload is aborted)
  - on completion the API checks the stored size against what the client claimed, then queues a job (a mismatch marks the video failed and deletes the file)
  - quotas: 5 GB per file, 3 uploads in progress and 10 a day per user
- **Background worker (BullMQ):** a separate process runs **ffprobe** on each upload over a presigned URL (no full download), rejects files that aren't real videos with a plain-language reason (playlist formats and non-HTTP protocols are blocked, so an upload can't make the worker fetch other URLs), retries when storage is down, records duration, resolution and codec, and sweeps uploads abandoned for 24 hours.
- **Transcoding to adaptive HLS:** FFmpeg makes 360p / 720p / 1080p (by the short side, never upscaled; portrait works) plus a thumbnail.
  - one fMP4 file per quality with byte ranges, so a single signed URL protects it
  - live progress, retries, stall detection, a disk check, and a conditional publish: a retry, deletion or worker restart never leaves half a video behind
- **Protected playback:** the API checks visibility on every playlist request and points the player at short-lived signed storage URLs. Playlists use a token scoped to one video (Safari's native HLS can't send headers). Links last up to 12 hours, so someone already watching keeps access until theirs runs out.
- **Player:** hls.js (or native HLS) with a quality menu, seek, volume, fullscreen, keyboard shortcuts, and automatic renewal of expired links.
- **Your videos:** live status (Uploading → Checking file → Transcoding 43% → Ready), edit title, description and visibility, delete (removes the files from storage too).
- **Account suspension that takes effect immediately:** login, token refresh and every authenticated request refuse a suspended account, and all its sessions are revoked.
- **Health endpoint** reporting MongoDB and Redis status.

> Everything you browse is real data from the API, including likes, Watch later, history and subscriptions, which are stored per account and follow you across devices. Videos have comments with one level of replies, and anything can be reported to the moderators' Reports queue. Ask, transcripts and chapters return in Phase 5.

### In progress / planned
- **Groq Whisper** transcription, then embeddings, then **RAG with timestamp citations**
- **Prometheus + Grafana** monitoring with a provisioned dashboard
- GitHub Actions CI and a production deploy

See the [Roadmap](#roadmap) for details.

---

## Tech stack

| Layer | Tools |
|---|---|
| **Client** | React 19, Vite, TypeScript, Tailwind CSS v4, shadcn/ui (Radix), Motion, react-hook-form + zod, sonner, cmdk |
| **Server** | Node.js ≥ 24, Express 5, Mongoose, zod, argon2, jsonwebtoken, Helmet, express-rate-limit, pino |
| **Shared** | `@reelstack/shared`: zod schemas, DTO types, the permission map (one source of truth for both sides) |
| **Database** | MongoDB 8 |
| **Cache / limits / queue** | Redis 7 via ioredis (rate limits) and **BullMQ** (media jobs) |
| **Storage** | S3 API via `@aws-sdk/client-s3`: multipart uploads with presigned part URLs (RustFS locally, Cloudflare R2 in prod) |
| **Object storage** | RustFS locally (S3-compatible), Cloudflare R2 in production |
| **Media** | ffprobe file checks, FFmpeg → adaptive HLS (fMP4), hls.js |
| **AI** *(planned)* | Groq Whisper (transcripts), local bge-small embeddings, Groq LLM for answers |
| **Monitoring** *(planned)* | prom-client → Prometheus → Grafana |
| **Testing** | Vitest, Supertest, mongodb-memory-server |
| **Tooling** | npm workspaces, Docker Compose, oxlint |

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["React client<br/>(Vite, :5173)"]
    end

    subgraph API["Express API (:4000)"]
        AUTH["/api/auth<br/>JWT + refresh rotation"]
        ADMIN["/api/admin<br/>roles & permissions"]
        VIDEOS["/api/videos<br/>uploads"]
        HEALTH["/api/health"]
    end

    UI -- "access token (memory)<br/>refresh cookie (httpOnly)" --> API
    UI == "10 MB parts, presigned PUT" ==> S3[("RustFS / R2<br/>uploads/ · hls/")]
    API --> MONGO[("MongoDB<br/>users, sessions, videos,<br/>audit log")]
    API --> REDIS[("Redis<br/>rate limits · BullMQ")]
    API -- "create / complete<br/>multipart" --> S3
    REDIS --> W["Worker<br/>ffprobe · FFmpeg HLS · cleanup"]
    W -- "source in, HLS out" --> S3
    UI -- "signed HLS byte ranges" --> S3
    W --> MONGO

    subgraph Planned
        direction TB
        T["Whisper · embeddings"]
        PROM["Prometheus"] --> GRAF["Grafana"]
    end

    W -.-> T
    API -. /metrics .-> PROM
    W -. /metrics .-> PROM
```

Solid lines are running today; dotted lines and the **Planned** box are the next phases.

### Upload flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant S as RustFS / R2
    participant Q as BullMQ
    participant W as Worker
    B->>A: POST /videos {name, size, type, title}
    A->>A: quotas, then Video {status: uploading}
    A->>S: CreateMultipartUpload
    A-->>B: {video, partSize, partCount}
    loop 4 parts at a time
        B->>A: POST /videos/:id/parts (batches of 20)
        A-->>B: presigned UploadPart URLs
        B->>S: PUT part → ETag
    end
    B->>A: POST /videos/:id/complete {parts + ETags}
    A->>S: CompleteMultipartUpload, HeadObject (size must match)
    A->>Q: probe job, status processing
    Q->>W: probe
    W->>S: ffprobe over a presigned GET
    W->>W: video stream? 1 s – 6 h? save duration, resolution
    W->>Q: transcode job
    W->>S: HLS + thumbnail to hls/{id}/{run}/
    W->>W: publish: status ready
```

---

## Auth flow

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as API
    participant DB as MongoDB

    C->>A: POST /api/auth/login {email, password}
    A->>DB: verify argon2id hash
    A-->>C: { accessToken } + Set-Cookie rs_refresh (httpOnly, /api/auth)

    Note over C: access token lives in memory only

    C->>A: GET /api/... Authorization: Bearer <access>
    A-->>C: 401 when the access token expires (15 min)

    C->>A: POST /api/auth/refresh (cookie + X-Requested-With)
    A->>DB: revoke the presented token, issue the next one in the same family
    A-->>C: new accessToken + rotated cookie

    Note over A,DB: Replaying an already-rotated token<br/>revokes the WHOLE family (stolen-token defence)
```

- Concurrent refreshes are de-duplicated on the client, so the app never races itself into a reuse detection.
- `tokenVersion` on the user lets *log out everywhere* and role changes invalidate existing access tokens.

---

## Getting started

**Prerequisites:** Node.js ≥ 24, npm, and Docker (with Compose v2).

```bash
# 1. Install all workspaces
npm install

# 2. Configure the environment
cp .env.example .env
#    then set JWT_ACCESS_SECRET, e.g.:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# 3. Start MongoDB, Redis, RustFS and mongo-express (waits for the healthchecks)
npm run infra:up

# 4. Run shared (watch), the API, the worker and the client together
npm run dev
```

| URL | What |
|---|---|
| http://localhost:5173 | The app |
| http://localhost:4000/api/health | API health (`mongo` / `redis` status) |
| http://localhost:8081 | mongo-express (database browser) |
| http://localhost:9001/rustfs/console/ | RustFS console (object storage) |

**Try the admin console with demo data:**

```bash
npm run seed:demo
```

This creates a demo admin, a demo moderator, about 40 users with spread-out signup dates, interests and a few suspensions, plus audit history. It's safe to re-run (it replaces the previous demo data) and refuses to run with `NODE_ENV=production`.

| Account | Email | Password |
|---|---|---|
| Admin | `admin@demo.reelstack.test` | `ReelStack-demo-2026` |
| Moderator | `mod@demo.reelstack.test` | `ReelStack-demo-2026` |

**Fill Home and Explore with real videos** (needs `seed:demo` first, and `npm run dev` running so the worker can process them):

```bash
npm run seed:videos
```

This generates 16 short clips across the 8 categories with FFmpeg, stores each one like an upload and queues it, so the worker probes and transcodes them for real (a couple of minutes on a laptop). Re-running replaces the previous seed videos.

**Or make your own account an admin** (after registering in the app):

```bash
npm run user:role -- you@example.com admin     # user | moderator | admin
```

---

> The worker needs **FFmpeg and ffprobe** on your PATH (`sudo apt install ffmpeg`).

## Local infrastructure (Docker)

Everything runs from `docker-compose.yml`. All ports bind to `127.0.0.1` only, and data lives in named volumes, so it survives `infra:down`.

| Service | Image | Port(s) | Purpose |
|---|---|---|---|
| **mongo** | `mongo:8` | 27017 | Main database: users, refresh-token families, the rate-limit fallback |
| **mongo-express** | `mongo-express` | 8081 | Web UI for the database (basic auth from `.env`) |
| **redis** | `redis:7-alpine` | 6379 | Rate-limit store and the BullMQ job queue. Runs AOF persistence with `noeviction`, so queued jobs are never dropped |
| **rustfs** | `rustfs/rustfs` | 9000 (S3), 9001 (console) | S3-compatible object storage, standing in for Cloudflare R2 |
| **storage-init** | `rustfs/rustfs` | none | One-shot job that creates the bucket and sets its **CORS rule** (PUT from `APP_URL`, `ETag` exposed) with SigV4-signed `curl` calls (no extra CLI image) |

```bash
npm run infra:up      # start + wait for the healthchecks
npm run infra:down    # stop (volumes are kept)
docker compose logs -f redis
docker compose down -v   # ⚠ also deletes all local data
```

> **Why RustFS and not MinIO?** MinIO stopped publishing free container images. RustFS is Apache-2.0 and speaks the same S3 API, so the code is identical against R2 in production.

**Redis is optional for the API, required for the worker.** If it's unreachable, the API logs a warning once, `/api/health` reports `redis: "down"`, and rate limiting falls back to MongoDB for each call. Uploads still complete, but with no Redis the file check can't be queued, so new videos stay at *Checking file* until the worker's hourly sweep re-queues them.

> **Bucket CORS is required for browser uploads.** Locally `storage-init` sets it. On **Cloudflare R2**, add a CORS policy in the dashboard: allowed origin = your app URL, methods `PUT, GET, HEAD`, headers `*`, and **expose `ETag`**, otherwise the browser can't read part ETags and uploads fail at the first part.

### Monitoring stack *(planned: Phase 6)*

A separate `monitoring/docker-compose.yml` will run:

| Service | Port | Purpose |
|---|---|---|
| **Prometheus** | 9090 | Scrapes `/metrics` from the API and the worker |
| **Grafana** | 3000 | A provisioned datasource plus a dashboard committed under `monitoring/grafana/`, so it works with no clicking |

The dashboard will show request rate, latency (p95) and errors by route; auth events (logins, refreshes, reuse detections, rate-limit hits); BullMQ queue depth and job duration and failures for transcode, transcribe and embed; and Ask latency with LLM token usage. Load is generated with **k6**.

---

## Environment variables

From `.env.example`. Never commit `.env`.

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | |
| `PORT` | `4000` | API port |
| `APP_URL` | `http://localhost:5173` | Client origin |
| `LOG_LEVEL` | *(empty → info)* | pino level |
| `MONGO_URI` | `mongodb://localhost:27017/reelstack` | |
| `REDIS_URL` | `redis://localhost:6379` | Leave empty to disable Redis |
| `JWT_ACCESS_SECRET` | **required** | 48+ random bytes |
| `ACCESS_TOKEN_TTL_SEC` | `900` | 15 minutes |
| `REFRESH_TOKEN_TTL_DAYS` | `7` | Also the "stay signed in" period |
| `S3_ENDPOINT` | `http://localhost:9000` | RustFS locally, the R2 endpoint in prod |
| `S3_REGION` | `us-east-1` | |
| `S3_BUCKET` | `reelstack` | Created by `storage-init` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | `rustfsadmin` | Also the RustFS console login |
| `S3_PUBLIC_ENDPOINT` | *(empty → `S3_ENDPOINT`)* | The storage URL browsers reach; presigned URLs are signed for it |
| `TRANSCODE_DIR` | *(empty → `.transcode/`)* | Worker scratch space; needs real disk, not a RAM-backed `/tmp` |
| `PLAYBACK_TOKEN_SECRET` | *(empty → derived)* | Signs playback links; derived from `JWT_ACCESS_SECRET` when blank |
| `UPLOAD_MAX_BYTES` | *(empty → 5 GB)* | Largest file the API accepts |
| `GROQ_API_KEY` | *(empty)* | Whisper and the LLM for Ask the Video (planned) |
| `MONGO_EXPRESS_USER` / `MONGO_EXPRESS_PASSWORD` | `admin` / `reelstack` | mongo-express basic auth |

---

## Scripts

Run these from the repo root.

| Command | What it does |
|---|---|
| `npm run dev` | Build `shared`, then run shared (watch), the API, the **worker** (both `tsx watch`) and the client (Vite) together |
| `npm run worker` | Run only the media worker (needs `REDIS_URL`) |
| `npm run build` | Build shared, then server, then client |
| `npm test` | Server tests, then client tests |
| `npm run typecheck` | Type-check shared and server |
| `npm run lint` | oxlint on the client |
| `npm run infra:up` / `infra:down` | Start / stop the Docker services |
| `npm run user:role -- <email> <role>` | Change a user's role from the CLI |
| `npm run seed:demo` | Fill the dev database with demo staff, users and audit history |
| `npm run seed:videos` | Generate 16 clips with FFmpeg and send them through the real pipeline (`-- --dir <folder>` uses your own files) |

---

## API

All routes are under `/api`. Errors use one shape, `{ message, errors? }`; validation failures are `422` with `errors` keyed by field.

| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | none | Uptime and MongoDB / Redis status |
| `POST` | `/auth/register` | none | Create an account. 5 per hour per IP |
| `GET` | `/auth/username-available?username=` | none | Live `@handle` check. 60 per hour per IP |
| `POST` | `/auth/login` | none | 5 failed attempts per minute per email + IP |
| `POST` | `/auth/refresh` | cookie + CSRF header | Rotate the refresh token, get a new access token |
| `POST` | `/auth/logout` | cookie + CSRF header | End this session |
| `POST` | `/auth/logout-all` | Bearer | End every session |
| `GET` | `/auth/me` | Bearer | The current user |
| `GET` | `/auth/sessions` | Bearer | Signed-in devices |
| `DELETE` | `/auth/sessions/:familyId` | Bearer | Sign one device out |
| `GET` | `/admin/stats` | Bearer + `moderation:view` | Dashboard numbers: totals, signups by day, roles, interests, active sessions |
| `GET` | `/admin/users?q=&role=&status=&sort=&page=` | Bearer + `user:view` | Search and paginate users |
| `GET` | `/admin/users/:id` | Bearer + `user:view` | One user, with account state |
| `PATCH` | `/admin/users/:id/role` | Bearer + `user:set-role` | Change a role (audited) |
| `POST` | `/admin/users/:id/ban` | Bearer + `user:ban` | Suspend with a reason; revokes every session |
| `POST` | `/admin/users/:id/unban` | Bearer + `user:ban` | Lift a suspension |
| `POST` | `/admin/users/:id/revoke-sessions` | Bearer + `user:ban` | Sign the user out of every device |
| `GET` | `/admin/audit?action=&target=&page=` | Bearer + `audit:view` | The audit log |
| `POST` | `/videos` | Bearer | Start an upload: quotas, Video record, multipart upload. 30 per hour per IP |
| `POST` | `/videos/:id/parts` | Bearer (owner) | Presigned part URLs, up to 20 per call |
| `POST` | `/videos/:id/complete` | Bearer (owner) | Assemble the parts, verify the size, queue the file check |
| `DELETE` | `/videos/:id/upload` | Bearer (owner) | Cancel an upload in progress |
| `GET` | `/videos/mine` | Bearer | Your videos with their status |
| `GET` / `PATCH` / `DELETE` | `/videos/:id` | Bearer (owner; moderators can `GET`) | One video; edit details; delete it and its files |
| `GET` | `/videos/:id/watch` | optional Bearer | Player data and a tokenised playlist URL. 404 if not ready or not allowed |
| `GET` | `/feed?category=&cursor=&limit=` | optional Bearer | Newest listable videos, cursor-paginated |
| `GET` | `/feed/popular?category=` | optional Bearer | Top 10 by views (last 30 days, topped up from all time) |
| `GET` | `/feed/for-you?cursor=` | Bearer | Newest in the user's interests, excluding their own |
| `GET` | `/channels/:id` · `/channels/:id/videos?cursor=` | optional Bearer | Channel header and its videos |
| `GET` | `/search?q=&page=` | optional Bearer | Text search, 20 per page, 5 pages max. 120 per minute per IP |
| `GET` | `/videos/:id/related` | optional Bearer | Up next: same category first |
| `GET` | `/feed/subscriptions?cursor=` | Bearer | Newest listable videos from followed channels |
| `GET` | `/me/library` | Bearer | Liked, saved and followed ids (newest 1,000 each), history paused, counts |
| `PUT` / `DELETE` | `/me/likes/:videoId` | Bearer | Like / unlike; returns the new count. Idempotent |
| `PUT` / `DELETE` | `/me/watch-later/:videoId` | Bearer | Save / unsave |
| `PUT` / `DELETE` | `/me/subscriptions/:channelId` | Bearer | Follow / unfollow; returns the subscriber count |
| `PUT` | `/me/history/:videoId` | Bearer | Record playback position (ignored while history is paused) |
| `DELETE` | `/me/history/:videoId` · `/me/history` | Bearer | Remove one entry / clear history |
| `PUT` | `/me/history/paused` | Bearer | Pause or resume history |
| `GET` | `/me/likes` · `/me/watch-later` · `/me/history` · `/me/subscriptions` | Bearer | The lists, newest first, cursor-paginated |
| `GET` | `/videos/:id/comments?cursor=` | optional Bearer | Top-level comments, newest first. 404 if the viewer can't watch the video |
| `GET` | `/comments/:id/replies?cursor=` | optional Bearer | Replies, oldest first |
| `POST` | `/videos/:id/comments` | Bearer | Comment, or reply with `parentId` (one level deep). 10 per minute, 200 per day per user |
| `PATCH` | `/comments/:id` | Bearer (author) | Edit |
| `DELETE` | `/comments/:id` | Bearer (author, video owner or `comment:moderate`) | Delete; kept as a tombstone while it has replies. Moderator deletes are audited |
| `POST` | `/reports` | Bearer | Report a video or comment you can see. Idempotent while open; 10 per hour, 50 per day per user |
| `GET` | `/admin/reports?status=&kind=&page=` | Bearer + `moderation:view` | Reported items as cases, most reported first (or resolved, newest decision first) |
| `GET` | `/admin/reports/count` | Bearer + `moderation:view` | Reported items waiting for a decision |
| `POST` | `/admin/reports/resolve` | Bearer + `video:moderate` / `comment:moderate` | Dismiss, or remove the content; closes every open report on it (409 if already handled) |
| `POST` | `/videos/:id/view` | playback token in body | Count a view (once per viewer per 30 min) |
| `GET` | `/playback/:id/master.m3u8` · `/:height.m3u8` | `?token=` | HLS playlists; media URLs are signed |
| `GET` | `/admin/videos?q=&status=&page=` | Bearer + `moderation:view` | Every upload, with owner |
| `POST` | `/admin/videos/:id/remove` · `/restore` | Bearer + `video:moderate` | Take down with a reason / put back (audited) |
| `POST` | `/admin/videos/:id/reprocess` | Bearer + `video:moderate` | Process a failed video again (audited) |

| Permission | Moderator | Admin |
|---|:-:|:-:|
| `moderation:view` (console, dashboard, content queues) | ✓ | ✓ |
| `video:moderate`, `comment:moderate` | ✓ | ✓ |
| `user:view`, `user:ban`, `user:set-role`, `audit:view` | | ✓ |

Username availability is public on purpose (handles are public). There is deliberately **no** email availability endpoint, to avoid account enumeration.

---

## Project layout

```
reelstack/
├── shared/                 @reelstack/shared: zod schemas, DTOs, permissions
│   └── src/  auth.ts · permissions.ts · video.ts · library.ts · comments.ts · reports.ts · health.ts · errors.ts
├── server/                 Express API
│   ├── src/
│   │   ├── auth/           tokens, refresh rotation, cookies, argon2
│   │   ├── middleware/     requireAuth, requirePermission, CSRF, rate limits, validation
│   │   ├── models/         User, RefreshToken, RateLimit, AuditLog, Video, Like, WatchLater, WatchHistory, Subscription, Comment, Report
│   │   ├── routes/         auth, admin, videos, playback, catalog, library, comments, reports, adminReports, health
│   │   ├── lib/            logger (pino), redis, rate-limit store, storage (S3), queue (BullMQ)
│   │   ├── media/          probe, ladder, ffmpeg, transcode
│   │   ├── worker.ts       the BullMQ worker process
│   │   └── cli/            setRole, seedDemo
│   └── test/               Vitest + Supertest (in-memory MongoDB)
├── client/                 React + Vite
│   └── src/
│       ├── pages/          Home, Watch, Explore, Library, Login, Register, …
│       │   └── admin/      Dashboard, Users, UserDetail, Audit, Videos, Reports
│       ├── components/     shell/ · admin/ · media/ · videos/ · watch/ · auth/ · ui/ (shadcn)
│       ├── auth/           AuthProvider, guards, register-form schema
│       ├── api/            axios client with refresh handling; auth, admin, videos calls
│       ├── lib/upload.ts   chunked upload engine (parts, retries, progress)
│       ├── data/           shared lookups over the API; the browser-side library store (until 4b)
│       └── hooks/          library store, appearance, debounce
└── docker-compose.yml      mongo · mongo-express · redis · rustfs · storage-init
```

---

## Testing

```bash
npm test                       # everything
npm run test -w server         # API: auth, rotation, reuse detection, roles, register rules, admin, uploads, probe
npm run test -w client         # client: refresh handling, forms, password scoring, library store, upload engine
```

- Server tests run against **mongodb-memory-server**, so they don't need Docker.
- They cover:
  - register validation: age 13+, terms, interests, password rules, duplicate email and username
  - refresh rotation and reuse detection
  - session revocation
  - rate limits
  - role permissions
  - the admin API: the stats shape, the permission matrix, user search and pagination, suspension (login, access token and refresh all refused), audit entries
  - uploads, against in-memory storage and queue fakes: type and size checks, both quotas, owner-only access, missing parts, a size mismatch, cancel, edit and delete
  - video moderation: remove, restore and reprocess, with audit entries
  - transcoding with a fake FFmpeg (success, retry, deletion, supersede, shutdown) and, if installed, a real one
  - playback: the access matrix, token scope and expiry, takedowns and suspensions
  - the catalogue: private, unlisted, removed, unfinished and suspended-owner videos never appear in the feed, popular, for-you, channel, search or related lists; cursor pages have no gaps or repeats on equal timestamps; title matches outrank description matches; ban and unban hide and restore a channel
  - view counting: the token must match the video, one view per viewer per 30 minutes, and the batched flush
  - the worker's file check (valid, no video stream, too short, too long) and the stale-upload sweep
- Client tests cover the upload engine with a fake `PUT`: the part plan, URL batching, retry then success, giving up, and cancel.

---

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Monorepo, Docker infra | ✅ Done |
| 1 | JWT auth, refresh rotation, sessions, roles, rate limits, 3-step signup | ✅ Done |
| — | Client UI: shell, home, watch, library, auth screens | ✅ Done |
| — | Admin console: dashboard, users, suspensions, audit log, video moderation, reports queue, demo seed | ✅ Done |
| 2 | Upload pipeline: S3 multipart direct to RustFS / R2 with presigned URLs, quotas, BullMQ worker with an ffprobe check, Your videos | ✅ Done |
| 3 | **Transcode and playback:** FFmpeg → 360p/720p/1080p HLS plus a thumbnail, protected playback, hls.js player | ✅ Done |
| 4a | **Real catalogue:** feed, categories, for-you, channels, text search, up next, batched view counts, `seed:videos` | ✅ Done |
| 4b | Likes, Watch later, history and resume, subscriptions on the API | ✅ Done |
| 4c | Comments with replies, editing and moderation | ✅ Done |
| — | Reporting videos and comments, with a real admin Reports queue | ✅ Done |
| 5 | **Ask the Video:** Whisper transcripts → embeddings → hybrid retrieval → cited answers; moment search | ⏳ Next |
| 6 | **Prometheus + Grafana**, k6 load tests, GitHub Actions CI, deploy (API + worker on Render/Fly, client on Vercel, R2, Atlas, managed Redis) | 🗓 Planned |

