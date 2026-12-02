/**
 * A turn recovered after a restart marks the card subtitle, whether the
 * original card is still patchable or has to be sent again.
 * Run: node --experimental-strip-types test/resume_subtitle.check.ts
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ParallelRunner } from "../src/runner/parallel.ts";
import { TurnJournal } from "../src/turn_journal.ts";
import { DEFAULT_CORE_CONFIG, type CoreConfig, type ReplyTarget } from "../src/types.ts";
import { DebugLogger } from "../src/logger.ts";
import type { Channel, Reply } from "../src/channel.ts";

const tmp = mkdtempSync(join(tmpdir(), "resume-subtitle-"));
const target: ReplyTarget = { chatId: "oc_grp", messageId: "m1", app: "acme" };
const subtitles: string[] = [];
let resumeCalls = 0;

function reply(): Reply {
  return {
    async render(state) {
      if (state.subtitle) subtitles.push(state.subtitle);
    },
    async finish(_phase, _markdown, _blocks, meta) {
      if (meta?.subtitle) subtitles.push(meta.subtitle);
    },
    deliveryHandle: () => "card_1",
  };
}

const channel: Channel = {
  name: "dummy",
  isRunning: true,
  async start() {},
  stop() {},
  onMessage() {},
  async createReply() {
    return reply();
  },
  async resumeReply() {
    resumeCalls += 1;
    return reply();
  },
};

const config: CoreConfig = { ...DEFAULT_CORE_CONFIG, model: "", replyUpdateMs: 60_000 };
const runner = new ParallelRunner({
  config,
  logger: new DebugLogger(false, tmp),
  cwd: tmp,
  stateDir: tmp,
  channel,
  workspaces: { defaultId: "home", pathOf: () => tmp },
});

const session = {
  sessionId: "sess",
  sessionFile: join(tmp, "missing.jsonl"),
  model: null,
  sessionManager: { getLeafId: () => null },
  subscribe: () => () => {},
  prompt: async () => {},
  abort: () => {},
  getLastAssistantText: () => "resumed ok",
} as never;

const item = {
  prompt: "check the service",
  target,
  chatType: "group" as const,
  chatId: target.chatId,
  app: "acme",
};

await (runner as unknown as { executeTurn: (...a: unknown[]) => Promise<void> }).executeTurn(
  session,
  item,
  "feishu:acme:grp_oc_grp",
);
assert.equal(resumeCalls, 0, "a fresh turn never touches resume");
assert.ok(subtitles.length > 0);
assert.ok(subtitles.every((s) => !s.includes("中断恢复")), subtitles.join(" | "));

// The gateway restarted mid-turn: the lease records one recovery attempt and
// the card it was streaming into.
subtitles.length = 0;
const journal = new TurnJournal(tmp);
journal.begin({ logicalKey: "k", target, chatType: "group", prompt: item.prompt });
journal.update(target.messageId, { attempt: 1, status: "streaming", deliveryHandle: "card_1" });

await (runner as unknown as { executeTurn: (...a: unknown[]) => Promise<void> }).executeTurn(
  session,
  item,
  "feishu:acme:grp_oc_grp",
);
assert.equal(resumeCalls, 1, "a patched card still goes through resumeReply");
assert.ok(subtitles.length > 0);
assert.ok(subtitles.every((s) => s.includes("↩️ 中断恢复")), subtitles.join(" | "));

// The original card is gone. The first recovery already finished and cleared
// its lease, so arm a fresh one: recovery sends a new card, with the same mark.
subtitles.length = 0;
journal.begin({ logicalKey: "k", target, chatType: "group", prompt: item.prompt });
journal.update(target.messageId, { attempt: 1, status: "streaming", deliveryHandle: "card_gone" });
channel.resumeReply = async () => null;
await (runner as unknown as { executeTurn: (...a: unknown[]) => Promise<void> }).executeTurn(
  session,
  item,
  "feishu:acme:grp_oc_grp",
);
assert.ok(
  subtitles.length > 0 && subtitles.every((s) => s.includes("↩️ 中断恢复")),
  `a recreated card keeps the mark: ${subtitles.join(" | ")}`,
);

runner.stopAll();
console.log("resume subtitle check: PASS");
