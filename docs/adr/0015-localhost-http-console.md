# Localhost HTTP Console is a Client

The Operator needs a browser surface for Gateway operations, and a later Tauri/Electron shell must not invent a second protocol.

The Console is a Vite + React SPA (shadcn-style Tailwind) served from `packages/console/dist`. It includes Chat, Sessions, Workspaces, Pi, Settings, and Logs. Settings writes Circle config. The Pi page lists `~/.pi/agent` credentials and installs Pi packages. Dev: `pnpm console:dev` (proxies `/rpc`). Production: `pnpm console:build` then Gateway serves the dist.

The HTTP Console does not use a token. Trust is bind-to-`127.0.0.1` plus an Origin allowlist (localhost / tauri). The CLI still uses the Unix socket.

Rejected: HTTP as a third Channel. Rejected: binding `0.0.0.0`. Rejected: a login token on the web page.
