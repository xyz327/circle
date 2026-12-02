import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { launchdLabel, launchdPlistPath, gatewayLogPath, stateRoot } from "./paths.ts";

function nodeBin(): string {
  return process.execPath;
}

function mainTs(): string {
  return fileURLToPath(new URL("./main.ts", import.meta.url));
}

function buildLaunchdPath(): string {
  const dirs = new Set<string>();
  dirs.add(dirname(nodeBin()));
  if (process.env.PATH) {
    for (const p of process.env.PATH.split(":")) {
      if (p) dirs.add(p);
    }
  }
  for (const p of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]) {
    dirs.add(p);
  }
  return Array.from(dirs).join(":");
}

export function installLaunchd(): string {
  const plist = launchdPlistPath();
  mkdirSync(dirname(plist), { recursive: true });
  mkdirSync(stateRoot(), { recursive: true });
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${launchdLabel()}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProgramArguments</key>
  <array>
    <string>${nodeBin()}</string>
    <string>--experimental-strip-types</string>
    <string>${mainTs()}</string>
    <string>gateway</string>
  </array>
  <key>StandardOutPath</key><string>${gatewayLogPath()}</string>
  <key>StandardErrorPath</key><string>${gatewayLogPath()}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${buildLaunchdPath()}</string>
  </dict>
</dict>
</plist>
`;
  writeFileSync(plist, body);
  spawnSync("launchctl", ["unload", plist], { stdio: "ignore" });
  const r = spawnSync("launchctl", ["load", plist], { encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(r.stderr || r.stdout || "launchctl load failed");
  }
  return plist;
}

export function uninstallLaunchd(): void {
  const plist = launchdPlistPath();
  if (existsSync(plist)) {
    spawnSync("launchctl", ["unload", plist], { stdio: "ignore" });
  }
}
