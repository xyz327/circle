/**
 * Run: node --experimental-strip-types test/origin.check.ts
 */
import assert from "node:assert/strict";
import { feishuFallbackOrigin, feishuOriginKind, shortOriginId } from "../src/origin.ts";

assert.equal(feishuOriginKind("p2p"), "dm");
assert.equal(feishuOriginKind("group"), "group");
assert.equal(feishuOriginKind("group", "omt_1"), "topic");
assert.equal(shortOriginId("oc_abcdef12"), "abcdef12");

const dm = feishuFallbackOrigin("p2p", "oc_chat", "ou_user_12345678");
assert.equal(dm.channel, "feishu");
assert.equal(dm.kind, "dm");
assert.equal(dm.id, "ou_user_12345678");
assert.match(dm.title, /私聊/);

const group = feishuFallbackOrigin("group", "oc_group_abcd", "");
assert.equal(group.kind, "group");
assert.equal(group.id, "oc_group_abcd");

const topic = feishuFallbackOrigin("group", "oc_group_abcd", "", "omt_x");
assert.equal(topic.kind, "topic");

console.log("feishu origin check: PASS");
