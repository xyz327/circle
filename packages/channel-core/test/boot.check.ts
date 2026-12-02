/**
 * Unconfigured IM must still start the runner and wire stdio.
 * Chat/CLI prompt must not hang just because Feishu is missing.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Channel } from "../src/channel.ts";
import { DEFAULT_CORE_CONFIG, type CoreConfig } from "../src/types.ts";
import { bootChannel, type ChannelPlugin } from "../src/startup.ts";

const tmp = mkdtempSync(join(tmpdir(), "channel-boot-"));
const i18nDir = join(dirname(fileURLToPath(import.meta.url)), "..", "i18n");

let stdioBound = false;
const stdio: Channel = {
  name: "stdio",
  isRunning: false,
  async start() {
    (this as { isRunning: boolean }).isRunning = true;
  },
  stop() {
    (this as { isRunning: boolean }).isRunning = false;
  },
  onMessage() {
    stdioBound = true;
  },
  async createReply() {
    return { async render() {}, async finish() {} };
  },
};

const plugin: ChannelPlugin<CoreConfig> = {
  name: "fake",
  i18nDir,
  isConfigured: () => false,
  describeConfig: () => "fake",
  createChannel: () => ({
    name: "fake",
    isRunning: false,
    async start() {},
    stop() {},
    onMessage() {},
    async createReply() {
      return { async render() {}, async finish() {} };
    },
  }),
  config: {
    dirName: "fake",
    defaults: DEFAULT_CORE_CONFIG,
    globalPath: join(tmp, "config.json"),
    projectPath: () => join(tmp, "project.json"),
    stateDir: tmp,
    load: () => ({ ...DEFAULT_CORE_CONFIG }),
    save() {},
    fromEnv: () => ({}),
  },
};

const booted = bootChannel(plugin, { cwd: tmp, stateDir: tmp, stdio });
try {
  const msg = await booted.start();
  assert.match(msg, /尚未配置|not configured/i, "start still reports IM missing");
  assert.ok(booted.getRunner(), "runner must start without IM credentials so Chat/CLI can prompt");
  assert.equal(stdioBound, true, "stdio Channel must be wired when IM is not configured");
  assert.equal(stdio.isRunning, true, "stdio Channel must be started");
} finally {
  booted.stop();
}

console.log("boot unconfigured + stdio: PASS");
