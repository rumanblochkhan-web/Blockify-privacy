# SaveMedia API

All responses are JSON. Errors: `{ "success": false, "error": "<user-facing message>", "code": "<CODE>" }`
with a matching HTTP status. Internal paths/stack traces are never exposed.

## POST /api/analyze
Request: `{ "url": "https://example.com/my-video.mp4" }`

200 response:
```json
{
  "success": true,
  "mediaId": "…",
  "title": "my video",
  "source": "example.com",
  "durationSeconds": 95.2,
  "width": 1280, "height": 720,
  "hasVideo": true, "hasAudio": true,
  "sizeBytes": 12345678,
  "thumbnailUrl": "/api/media/<mediaId>/thumbnail",
  "formats": [
    { "id": "mp4-360", "type": "video", "format": "mp4", "quality": "360p", "label": "360p MP4", "estimatedSizeBytes": null },
    { "id": "mp4-720", "type": "video", "format": "mp4", "quality": "720p", "label": "720p MP4", "estimatedSizeBytes": null },
    { "id": "mp3-128", "type": "audio", "format": "mp3", "quality": "128 kbps", "label": "MP3 128 kbps", "estimatedSizeBytes": 1523200 }
  ],
  "limitations": []
}
```
Formats are detected from the real streams: 720p only if the source is ≥720p,
360p only if ≥360p, MP3 only if an audio stream exists.

Errors: 400 invalid URL / SSRF-blocked · 403 authorization required ·
404 media not found · 408 timeout · 413 file too large ·
422 unsupported source/media or no supported formats · 429 rate limited.

## POST /api/download/prepare
Request: `{ "mediaId": "…", "format": "mp4", "quality": "720p" }`
(`quality` is one of `360p`, `720p`, `128 kbps`, `192 kbps` and must be among
the formats returned by analyze.)

202 response: `{ "success": true, "jobId": "…", "status": "queued" }`
Errors: 410 media expired · 422 quality not available · 429 rate limited.

## GET /api/download/status/:jobId
```json
{ "success": true, "jobId": "…", "status": "queued|processing|done|failed",
  "progress": 42, "format": "mp4", "quality": "720p", "sizeBytes": null,
  "downloadUrl": null, "error": null }
```
When `status` is `done`, `downloadUrl` is `/api/download/file/<one-time-token>`
and `sizeBytes` is the real output size.

## GET /api/download/file/:token
Streams the converted file as an attachment. The token is single-use and
expires (default 15 minutes). Reuse/expiry → 410 with a clear message.
The output file is deleted after the download completes.

## GET /api/media/:mediaId/thumbnail
JPEG thumbnail extracted from the video (404 for audio-only/expired media).

## GET /healthz
`{ "ok": true }` — for host health checks.
