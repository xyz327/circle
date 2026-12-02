# Download Audit Trail and Access Logging

## Context
ADR-0017 established direct, zero-trace Markdown file downloads via a dedicated download port (`8789`) protected by short-lived HMAC-signed tokens. While this prevented data leakage to Feishu servers, direct HTTP downloads currently leave no audit trail on the Gateway.

Security, compliance, and auditing teams need to verify:
1. **Traceability**: Which Feishu chat, message, or case did an exported file originate from?
2. **Access Provenance**: When was the link accessed, and from which client IP (`cf-connecting-ip` / `x-forwarded-for`) and browser User-Agent?
3. **Integrity & Anomaly Detection**: Were there invalid token tampering attempts, expired link clicks, or unauthorized traversal scans?

## Decision

1. **Full-Spectrum HTTP Event Auditing**:
   - Every request to `/api/download` is recorded as an audit event.
   - Successful downloads (`200 OK`) log the served file name, byte size, and duration.
   - Rejected attempts (`400 Bad Request`, `403 Forbidden` for expired or forged tokens, `404 Not Found`) log the failure reason.
   - Both `reply` (normal markdown replies) and `case` (investigation reports) are audited identically.

2. **Feishu Context Binding in Download URLs**:
   - When generating download URLs on completed cards, the bridge embeds trace metadata:
     - `chatId`: Feishu chat/group ID
     - `messageId`: Originating message ID
     - `appId`: Feishu application ID
     - `senderId`: Triggering user ID (if present)
   - To prevent tampering, the token signature calculation incorporates the contextual identifier so parameters cannot be swapped across chats or cases.

3. **Daily Partitioned Append-Only JSONL Storage**:
   - Audit records are appended directly to `~/.circle/download-audits/YYYY-MM-DD.jsonl`, matching the pattern used by `job-runs`.
   - Schema per record:
     ```json
     {
       "timestamp": "2026-11-06T18:47:00.000Z",
       "status": 200,
       "type": "reply",
       "targetId": "om_xxxx",
       "filename": "reply-om_xxxx.md",
       "sizeBytes": 1420,
       "clientIp": "198.51.100.42",
       "userAgent": "Mozilla/5.0 ...",
       "chatId": "oc_yyyy",
       "messageId": "om_xxxx",
       "appId": "cli_zzzz",
       "error": null
     }
     ```

4. **Gateway RPC & Console Audit Inspection**:
   - Gateway exposes `downloads.listAudits` RPC allowing administrators to query download history by date range, type, or keyword without direct SSH/filesystem access.
   - Console UI includes an audit inspection view to review recent downloads and security events.

5. **Configurable Auth Mode (`downloadAuthMode`) & Link TTL (`downloadTokenTtlHours`)**:
   - `signed_token` (default): Zero-configuration direct HMAC token verification. Suitable for intranet, test environments, or when Feishu Redirect URI is not yet configured.
   - `feishu_oauth`: Seamless Web SSO flow via Feishu OAuth 2.0. Verifies real employee identities (`userName`, `userOpenId`) inside Feishu before serving downloads.
   - `downloadTokenTtlHours`: Download links and tokens are valid for **24 hours** by default, configurable in system settings. Expired links are rejected with 403 Forbidden.

6. **Dedicated OAuth App & 302 Ephemeral Cookie Workflow**:
   - When `feishu_oauth` is active, download authorizations are handled by a dedicated Feishu app (`downloadOauthAppId` & `downloadOauthAppSecret`) specified in download settings.
   - The Feishu authorize redirect URL passes the HMAC token via the OAuth `state` parameter:
     `https://open.feishu.cn/open-apis/authen/v1/authorize?client_id={appId}&redirect_uri={downloadServerUrl}&response_type=code&state={token}`
   - Upon receiving `code` and `state`:
     1. Download server exchanges `code` for user credentials (`userName`, `openId`) using the dedicated app secret.
     2. Validates HMAC signature in `state`.
     3. Writes an audit record containing employee name and OpenID.
     4. Sets a 10-minute HttpOnly ephemeral session cookie (`circle_dl_session`) and issues a `302 Found` redirect to the clean download URL without `code`.
     5. Subsequent browser requests, refreshes (F5), or range requests authenticate via the session cookie, eliminating single-use code expiration failures.

## Rejected Alternatives
- **Pure Feishu SSO Without Local HMAC Token**: Rejected because relying solely on SSO would allow any corporate employee to enumerate or tamper with `caseId` / `id` parameters to download arbitrary cases without authorization (IDOR).
- **In-Memory Code Caching Instead of 302 Cookie**: Rejected because cookies cleanly strip expired codes from browser history/address bar and standardly support multi-range download managers.
- **Feishu Card Callback for Downloads**: Feishu card `multi_url` buttons open URLs directly in the client browser without generating an interactive card action callback to the bot backend. Auditing must happen at the HTTP download endpoint.
- **In-Memory Logging**: Rejected because gateway restarts would wipe out audit history required for compliance post-mortems.
- **Storing Audit Logs in Git Repositories**: Rejected because audit logs are machine-generated operational telemetry and should not pollute source control or workspace Git histories.
