# Deployment

SaveMedia needs a host that can run **Node.js + FFmpeg** with temporary disk
and enough CPU/RAM for transcoding. That is the whole requirement — no
database, no queue service, no paid APIs.

## Option A: Docker (recommended, works on any VPS/container host)

```bash
docker build -t savemedia .
docker run -d --name savemedia -p 4173:4173 \
  -e PUBLIC_BASE_URL=https://your-domain.example \
  --restart unless-stopped savemedia
```

Put HTTPS in front (Caddy/Nginx/Cloudflare/host TLS) and point your domain at it.

## Option B: Plain Node on a VPS

```bash
# install Node >=18 and ffmpeg (e.g. apt install ffmpeg)
npm start   # behind a reverse proxy; use systemd/pm2 to keep it running
```

## Free-tier reality check

- Static-only free hosting (GitHub Pages, Netlify/Vercel static) **cannot** run
  the backend or FFmpeg. The frontend alone does nothing without the API.
- Free/low-cost container tiers (e.g. small VPS, Fly.io/Render/Railway entry
  plans) can run it, but transcoding is CPU-heavy: expect slow conversions and
  possible timeouts on the smallest instances. A 1–2 vCPU / 1–2 GB RAM VPS
  (typically ~$5–10/month) is the realistic starting point. No paid service is
  integrated by default; nothing here charges you automatically.
- Tune `MAX_SOURCE_MB`, `MAX_CONCURRENT_JOBS` (default 2) and timeouts to your
  instance size. Each job needs temporary disk ≈ source + output size.

## Scaling later

Current state (media records, jobs, rate limits) is in-memory on one instance —
correct and simple for a single server. To scale horizontally: move job/media
state to Redis/Postgres, temp files to shared/object storage, and run
conversion workers separately. The adapter + route structure already isolates
those pieces.

## Environment

See `.env.example`. Never set `ALLOW_PRIVATE_SOURCES_FOR_TESTS` in production —
it disables SSRF private-IP blocking for local test fixtures only.
