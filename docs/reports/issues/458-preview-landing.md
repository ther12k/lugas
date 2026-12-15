# #458 preview landing (AI Studio diff, Astra revision)

- Source: AI Studio push to `zulcoding/lugas-slim` commit `774c28f` (3 files).
- Astra 6.3 High verdict 45/100 merge-partial-with-revision; Rizky approved revision 2026-12-15 17:30 WIB.
- Applied: HTML landing moved to `GET /preview` only; typed JSON + OpenAPI `GET /` unchanged; JSON typed-client test retained; new HTML `/preview` test added.
- Rejected: `package.json` generic `dev`/`start` scripts with `HOST=0.0.0.0` (protected file; repeats PR #8 Dot rejection). Loopback default unchanged.
- Frame policy: `/preview` sets `x-frame-options: SAMEORIGIN` (preview-only exception); API routes keep secureHeaders `deny`.
