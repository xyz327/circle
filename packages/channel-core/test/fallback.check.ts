import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ParallelRunner } from "../src/runner/parallel.ts";
import { DEFAULT_CORE_CONFIG, type CoreConfig } from "../src/types.ts";
import { DebugLogger } from "../src/logger.ts";
import { CircuitBreaker } from "../src/runner/circuit_breaker.ts";
import type { Channel } from "../src/channel.ts";

const tmp = mkdtempSync(join(tmpdir(), "runner-fallback-"));

const dummyChannel: Channel = {
  name: "dummy",
  isRunning: true,
  async start() {},
  stop() {},
  onMessage() {},
  async createReply() {
    return { async render() {}, async finish() {} };
  },
};

const cb = new CircuitBreaker({ cooldownMs: 150 });
const config: CoreConfig = {
  ...DEFAULT_CORE_CONFIG,
  model: "claude-3-7-sonnet",
  fallbackModels: ["deepseek-chat", "gpt-4o"],
};

const runner = new ParallelRunner({
  config,
  logger: new DebugLogger(false, tmp),
  cwd: tmp,
  stateDir: tmp,
  channel: dummyChannel,
  workspaces: {
    defaultId: "home",
    pathOf: () => tmp,
  },
  circuitBreaker: cb,
});

// 1. getModelCandidates
const candidates = runner.getModelCandidates();
assert.deepEqual(candidates, ["claude-3-7-sonnet", "deepseek-chat", "gpt-4o"], "candidates listed in order");

// 2. selectInitialModel - initially primary model is selected
const s1 = runner.selectInitialModel();
assert.equal(s1.model, "claude-3-7-sonnet");
assert.equal(s1.isFallback, false);

// 3. Trip primary model
cb.recordFailure("claude-3-7-sonnet", "500 Server Error");
assert.equal(cb.isOpen("claude-3-7-sonnet"), true);

// Runner now automatically selects first untripped fallback
const s2 = runner.selectInitialModel();
assert.equal(s2.model, "deepseek-chat", "selects first fallback when primary is tripped");
assert.equal(s2.isFallback, true);

// 4. Trip first fallback as well
cb.recordFailure("deepseek-chat", "503 Service unavailable");
const s3 = runner.selectInitialModel();
assert.equal(s3.model, "gpt-4o", "selects second fallback when both primary and first fallback are tripped");
assert.equal(s3.isFallback, true);

// 5. Success resets tripped model
cb.recordSuccess("claude-3-7-sonnet");
const s4 = runner.selectInitialModel();
assert.equal(s4.model, "claude-3-7-sonnet", "switches back to primary model when it succeeds/recovers");
assert.equal(s4.isFallback, false);

// 6. Test cooldown expiration
cb.recordFailure("claude-3-7-sonnet", "503 Service unavailable");
assert.equal(runner.selectInitialModel().model, "gpt-4o"); // deepseek-chat still tripped, gpt-4o healthy
await new Promise((r) => setTimeout(r, 160)); // wait for 150ms cooldown
assert.equal(runner.selectInitialModel().model, "claude-3-7-sonnet", "recovers after cooldown");

// 7. Test private binding model overrides global candidates
const boundKey = "chat_bound_custom";
const unboundKey = "chat_unbound_default";

// Inject private model into store
(runner as any).store.setModel(boundKey, "qwen-max");
(runner as any).store.setFallbackModels(boundKey, ["qwen-plus"]);

// Bound key must use private model and private fallbacks
const boundCandidates = runner.getModelCandidates(boundKey);
assert.deepEqual(boundCandidates, ["qwen-max", "qwen-plus"], "bound key uses private model and private fallbacks");
const boundInitial = runner.selectInitialModel(boundKey);
assert.equal(boundInitial.model, "qwen-max");
assert.equal(boundInitial.isFallback, false);

// Unbound key continues using global model candidates
const unboundCandidates = runner.getModelCandidates(unboundKey);
assert.deepEqual(unboundCandidates, ["claude-3-7-sonnet", "deepseek-chat", "gpt-4o"], "unbound key continues using global candidates");

runner.stopAll();
console.log("fallback check: PASS");
