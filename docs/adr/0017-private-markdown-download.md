# Private Markdown Download Action for Feishu Binding

## Context
When an investigation finishes, engineers in Feishu groups often need to export the investigation conclusion as a Markdown file for post-mortems or tickets.

Enterprise compliance and security require that:
1. **Investigation conclusion files must never leave traces on Feishu servers** (avoiding Feishu's `im/v1/files` upload API and Feishu Drive/Docx hosting).
2. **The administrative Console must never be exposed to the public internet** (ADR-0015 strictly binds Console and RPC to `127.0.0.1` with no authentication).

If the download endpoint shared the same HTTP port as the Console (8787), routing a Cloudflare Tunnel to it would inadvertently expose the entire administrative control plane (`/rpc`, `/events`, settings, agent execution) to the internet.

## Decision

1. **Strict Port Separation (Console vs. Download Server)**:
   - **Console Port (`8787`)**: Strictly binds to `127.0.0.1`. Only serves the web console UI, `/rpc`, and `/events`. Protected by local loopback trust.
   - **Download Port (`8789`, `CIRCLE_DOWNLOAD_PORT`)**: Dedicated minimal-surface HTTP server. Cloudflare Tunnel points exclusively to this port. It *only* handles `GET /api/download` (and tunnel health checks), rejecting `/rpc`, `/events`, and console assets with 404.

2. **Group Binding Switch (`enableDownload`)**:
   - Added to `FeishuBinding`: `enableDownload?: boolean`, default `false`.
   - The download action is only attached to completed turn cards for groups where this is explicitly enabled.

3. **Public Base URL (`publicBaseUrl`)**:
   - Added to System Settings (`CoreConfig`): `publicBaseUrl: string`.
   - Pointed to the Cloudflare Tunnel hostname (e.g. `https://circle-download.example.com`).
   - Download URLs generated in cards use this base URL when configured, falling back to `http://127.0.0.1:8789`.

4. **Temporary Signed Credentials (`/api/download`)**:
   - Download links are direct links: `/api/download?type=...&id=...&expires=...&token=...`.
   - Download server validates HMAC-SHA256 signature and timestamp expiry (default 2 hours). Unauthorized traversal (`..`) is strictly rejected.
   - Files are served directly from Gateway to the engineer's browser as `text/markdown` attachments, completely bypassing Feishu server storage.

5. **Scope: Unified Reply Downloads**:
   - Downloads always deliver the current turn's raw original Markdown reply content (`type=reply`), saved into Gateway local storage (`downloads/<messageId>.md`).
   - Investigation reports (`caseId` present) and normal replies are unified: neither generates a separate case file download; both attach `📥 下载回复 (.md)`.
   - Normal threshold (`downloadMinChars`, default 200 chars) ensures short trivial replies do not clutter the chat with download buttons.

6. **Lifecycle Persistence**:
   - When a report card is reviewed (verified or rejected), the download button remains accessible on the final locked card for future audits.

## Rejected Alternatives
- **Sharing port 8787 between Console and Download**: Rejected because exposing 8787 to Cloudflare Tunnel would expose the unauthenticated administration surface to the public internet.
- **Feishu native file messages (`im/v1/files`)**: Rejected because Feishu servers retain copies of uploaded files.
- **Unauthenticated public download links**: Rejected due to risk of enumeration and information leakage of internal troubleshooting cases.
