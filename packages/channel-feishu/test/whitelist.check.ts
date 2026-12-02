/**
 * Runnable self-check for Feishu whitelist gating.
 * Run: node --experimental-strip-types test/whitelist.check.ts
 */
import assert from "node:assert/strict";
import { passesWhitelist, shouldExplainWhitelistDeny } from "../src/whitelist.ts";

const empty = { p2p: [] as string[], group: [] as string[] };
const listed = { p2p: ["ou_op"], group: ["oc_grp"] };

assert.equal(passesWhitelist("p2p", "ou_x", "oc_1", empty), true, "empty p2p list allows all");
assert.equal(passesWhitelist("group", "ou_x", "oc_1", empty), true, "empty group list allows all");
assert.equal(passesWhitelist("p2p", "ou_op", "oc_1", listed), true, "listed open_id passes");
assert.equal(passesWhitelist("p2p", "ou_other", "oc_1", listed), false, "unknown open_id denied");
assert.equal(passesWhitelist("group", "ou_op", "oc_grp", listed), true, "listed chat_id passes");
assert.equal(passesWhitelist("group", "ou_op", "oc_other", listed), false, "unknown chat_id denied");

assert.equal(shouldExplainWhitelistDeny("p2p", false), true, "DM always gets a hint");
assert.equal(shouldExplainWhitelistDeny("group", false), false, "unmentioned group stays silent");
assert.equal(shouldExplainWhitelistDeny("group", true), true, "mentioned group gets a hint");

console.log("whitelist check: PASS");
