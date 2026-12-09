# Security summary

## SSRF protection (`src/security.js`)
- Only `http:`/`https:` URLs; embedded credentials rejected; localhost,
  `.local`, `.internal` rejected.
- Hostname is resolved and **every** address must be public — private,
  loopback, link-local (incl. 169.254.169.254 metadata), CGNAT, multicast,
  reserved and documentation ranges are blocked, IPv4 and IPv6 (incl.
  IPv4-mapped IPv6).
- The connection is made to the **validated IP** with the original Host header
  and TLS SNI/certificate validation against the hostname — this closes the
  DNS-rebinding TOCTOU gap between check and connect.
- Redirects (max 5) are re-validated from scratch on every hop.
- Known platform page hosts (YouTube, Instagram, TikTok, …) are rejected with
  an unsupported-source message; HTML/non-media content types are rejected.
  No scraping, no DRM/login/paywall bypass, no cookie/session theft.

## Resource limits
- Max source size (`MAX_SOURCE_MB`, default 200), download + processing
  timeouts, max concurrent conversion jobs (default 2) with a queue.
- Rate limits per IP: analyze 10/10 min, prepare 20/10 min.
- JSON body capped at 16 KB; client-supplied file paths are never trusted —
  all temp files get random names in one controlled directory.

## Download delivery
- Random 192-bit media/job IDs and download tokens; tokens are single-use and
  expire (default 15 min); media records expire (default 30 min).
- Output is validated with ffprobe before it is offered; safe generated
  filenames; correct MIME types; `Content-Disposition: attachment`.
- Temp source/output/thumbnail files are deleted after download, on failure,
  and by a periodic expiry sweep. Nothing is stored permanently.

## Process execution
- FFmpeg/ffprobe are spawned with argument arrays (`shell: false`) — user
  input can never become a shell command.

## HTTP hardening
- CSP (`default-src 'self'`), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- CORS is off by default (same-origin); set `CORS_ORIGIN` explicitly if the
  frontend is hosted separately.
- Error responses contain only user-facing messages — no paths, stack traces,
  environment values, or secrets. There are no API secrets in this app.

## Known limitations
- In-memory state = single instance (see DEPLOYMENT.md for scaling path).
- Analyze downloads the full source file once (bounded by size/time limits);
  very large sources should lower `MAX_SOURCE_MB` or add range probing later.
- HLS/DASH manifests (.m3u8/.mpd) are not accepted in v1 — direct media files
  only, so segment URLs can never become an SSRF side channel.
