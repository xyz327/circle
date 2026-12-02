import assert from "node:assert/strict";
import { CircuitBreaker, classifyModelFailure } from "../src/runner/circuit_breaker.ts";

// 1. Initial state
const cb = new CircuitBreaker({ cooldownMs: 100 });
assert.equal(cb.isOpen("claude-3-7-sonnet"), false, "new model is not open");
assert.equal(cb.getRemainingCooldownMs("claude-3-7-sonnet"), 0, "remaining cooldown is 0");

// 2. A real model failure trips the circuit breaker
cb.recordFailure("claude-3-7-sonnet", "500 Server Error");
assert.equal(cb.isOpen("claude-3-7-sonnet"), true, "model is open after failure");
assert.ok(cb.getRemainingCooldownMs("claude-3-7-sonnet") > 0, "remaining cooldown > 0");

const state = cb.getState("claude-3-7-sonnet");
assert.ok(state, "state exists");
assert.equal(state?.lastError, "500 Server Error");
assert.equal(state?.failureCount, 1);

// Normalization (case-insensitive & trimmed)
assert.equal(cb.isOpen("  CLAUDE-3-7-SONNET  "), true, "key lookup is normalized");

// Other models remain untripped
assert.equal(cb.isOpen("deepseek-chat"), false, "independent model is not tripped");

// 3. Success clears tripped state
cb.recordSuccess("claude-3-7-sonnet");
assert.equal(cb.isOpen("claude-3-7-sonnet"), false, "cleared after success");

// 4. Cooldown expiration
cb.recordFailure("claude-3-7-sonnet", "500 Server Error");
assert.equal(cb.isOpen("claude-3-7-sonnet"), true, "tripped again");

// Wait for 100ms cooldown to expire
await new Promise((r) => setTimeout(r, 120));
assert.equal(cb.isOpen("claude-3-7-sonnet"), false, "closed after cooldown expires");
assert.equal(cb.getRemainingCooldownMs("claude-3-7-sonnet"), 0, "cooldown is 0 after expiration");

// 5. Default 5-minute cooldown check
const cbDefault = new CircuitBreaker();
assert.equal(cbDefault.cooldownMs, 5 * 60 * 1000, "default cooldown is 5 minutes");

// 6. Failure classification. A context overflow never trips, a rate limit trips
// only the second time, and a success clears the forgiveness.
assert.equal(classifyModelFailure("prompt is too long for the context window"), "compact");
assert.equal(classifyModelFailure("429 Too Many Requests"), "backoff");
assert.equal(classifyModelFailure("invalid api key"), "trip");

const cbKind = new CircuitBreaker({ cooldownMs: 100 });
assert.equal(cbKind.recordFailure("m", "context length exceeded"), "compact");
assert.equal(cbKind.isOpen("m"), false, "a context overflow does not trip the model");

assert.equal(cbKind.recordFailure("m", "429 rate limit"), "backoff");
assert.equal(cbKind.isOpen("m"), false, "the first rate limit is forgiven");
assert.equal(cbKind.recordFailure("m", "429 rate limit"), "trip");
assert.equal(cbKind.isOpen("m"), true, "the second rate limit trips the model");

cbKind.recordSuccess("m");
assert.equal(cbKind.recordFailure("m", "too many requests"), "backoff", "success restores the one forgiveness");

console.log("circuit_breaker check: PASS");
