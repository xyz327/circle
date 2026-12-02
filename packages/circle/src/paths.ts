import { homedir } from "node:os";
import { join } from "node:path";

export function stateRoot(): string {
  return process.env.CIRCLE_STATE_DIR || join(homedir(), ".circle");
}

export function homeWorkspace(): string {
  return process.env.CIRCLE_HOME || join(stateRoot(), "home");
}

export function socketPath(): string {
  return join(stateRoot(), "gateway.sock");
}

export function gatewayLogPath(): string {
  return join(stateRoot(), "gateway.log");
}

export function httpHost(): string {
  return "127.0.0.1";
}

export function httpPort(): number {
  const n = Number(process.env.CIRCLE_HTTP_PORT);
  return Number.isFinite(n) && n > 0 ? n : 8787;
}


export function downloadHost(): string {
  const host = (process.env.CIRCLE_DOWNLOAD_HOST ?? "").trim();
  return host || "127.0.0.1";
}

export function downloadPort(): number {
  const n = Number(process.env.CIRCLE_DOWNLOAD_PORT);
  return Number.isFinite(n) && n >= 0 ? n : 8789;
}

export function defaultDownloadUrl(): string {
  return `http://${downloadHost()}:${downloadPort()}`;
}

export function consoleUrl(): string {
  return `http://${httpHost()}:${httpPort()}/`;
}

/** Task MCP binds here. Default `0.0.0.0` so LAN clients can reach submit/implement. */
export function mcpHost(): string {
  const host = (process.env.CIRCLE_MCP_HOST ?? "").trim();
  return host || "0.0.0.0";
}

export function mcpPort(): number {
  const n = Number(process.env.CIRCLE_MCP_PORT);
  return Number.isFinite(n) && n > 0 ? n : 8788;
}

export function mcpBaseUrl(advertiseHost = mcpHost()): string {
  const host = advertiseHost === "0.0.0.0" ? "127.0.0.1" : advertiseHost;
  return `http://${host}:${mcpPort()}`;
}

export function mcpSubmitUrl(advertiseHost = mcpHost()): string {
  return `${mcpBaseUrl(advertiseHost)}/mcp/submit`;
}

export function mcpImplementUrl(advertiseHost = mcpHost()): string {
  return `${mcpBaseUrl(advertiseHost)}/mcp/implement`;
}

export function launchdLabel(): string {
  return "cc.circle.gateway";
}

export function launchdPlistPath(): string {
  return join(homedir(), "Library", "LaunchAgents", `${launchdLabel()}.plist`);
}
