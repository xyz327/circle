/**
 * Runnable self-check for the session store.
 * Run: pnpm --filter @circle/channel-core exec node --experimental-strip-types test/store.check.ts
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stateDir = mkdtempSync(join(tmpdir(), "channel-store-"));
const { SessionStore } = await import("../src/session_store.ts");

const cwd = "/proj/a";
const store = new SessionStore(cwd, 3, stateDir);

assert.equal(store.current("k1"), undefined, "no current before any session");

store.appendNew("k1", "s1", "/f/s1.jsonl");
assert.equal(store.current("k1")?.id, "s1", "current points at the first session");

store.appendNew("k1", "s2", "/f/s2.jsonl", "named");
assert.equal(store.current("k1")?.id, "s2", "/new moves the pointer to the newest");
assert.equal(store.current("k1")?.name, "named", "name is stored on the session");

const reloaded = new SessionStore(cwd, 3, stateDir);
assert.equal(reloaded.current("k1")?.id, "s2", "state persists across instances");

store.appendNew("k1", "s3", "/f/s3.jsonl");
store.appendNew("k1", "s4", "/f/s4.jsonl");
const fresh = new SessionStore(cwd, 3, stateDir);
assert.equal(fresh.current("k1")?.id, "s4", "pointer tracks newest after cap");

store.appendNew("k2", "z1", "/f/z1.jsonl");
assert.equal(store.current("k2")?.id, "z1", "keys are independent");
assert.equal(store.size() >= 2, true, "store tracks multiple keys");

store.setWorkspace("k1", "ws_repo");
assert.equal(store.workspaceId("k1"), "ws_repo", "mount persists on the key");
assert.equal(store.workspaceId("k2"), cwd, "other keys keep the default workspace");

assert.equal(store.attach("stdio", "k1"), true, "attach copies pointer");
assert.equal(store.current("stdio")?.id, store.current("k1")?.id, "attached key shares current id");
assert.equal(store.workspaceId("stdio"), "ws_repo", "attach copies workspace");
assert.equal(store.attach("stdio", "missing"), false, "attach missing key fails");

store.setOrigin("k1", { channel: "feishu", kind: "dm", title: "张三", id: "ou_1" });
assert.equal(store.origin("k1")?.title, "张三", "origin persists on the key");
assert.equal(store.attach("stdio", "k1"), true, "reattach after origin");
assert.equal(store.origin("stdio")?.title, "张三", "attach copies origin");
store.setOrigin("stdio", { channel: "stdio", kind: "stdio", title: "Chat" });
assert.equal(store.origin("stdio")?.title, "张三", "stdio prompt does not clobber Feishu origin");

const persistOrigin = new SessionStore(cwd, 3, stateDir);
assert.equal(persistOrigin.origin("k1")?.title, "张三", "origin survives reload");

store.setSystemPrompt("k1", "你是代码评审助手");
assert.equal(store.systemPrompt("k1"), "你是代码评审助手", "system prompt persists on the key");
assert.equal(store.systemPrompt("k2"), undefined, "other keys have no system prompt");

const reloadedStore = new SessionStore(cwd, 3, stateDir);
assert.equal(reloadedStore.systemPrompt("k1"), "你是代码评审助手", "system prompt survives reload");

assert.equal(store.attach("stdio", "k1"), true, "attach copies systemPrompt");
assert.equal(store.systemPrompt("stdio"), "你是代码评审助手", "attach copies system prompt");

store.setProfileDir("k1", "/path/to/profile");
assert.equal(store.profileDir("k1"), "/path/to/profile", "profileDir persists on the key");
assert.equal(store.profileDir("k2"), undefined, "other keys have no profileDir");

const reloadedProfileStore = new SessionStore(cwd, 3, stateDir);
assert.equal(reloadedProfileStore.profileDir("k1"), "/path/to/profile", "profileDir survives reload");

assert.equal(store.attach("stdio", "k1"), true, "attach copies profileDir");
assert.equal(store.profileDir("stdio"), "/path/to/profile", "attach copies profileDir");

const migrateFromDir = mkdtempSync(join(tmpdir(), "channel-store-from-"));
writeFileSync(
  join(migrateFromDir, "sessions-map.json"),
  JSON.stringify({
    version: 2,
    keys: {
      kFeishu: {
        currentId: "s1",
        workspaceId: "home",
        sessions: [{ id: "s1", createdAt: 1, file: "/f" }],
        from: { channel: "feishu", kind: "group", title: "产品群", id: "oc_1" },
      },
    },
  }),
);
const migratedFrom = new SessionStore("home", 3, migrateFromDir);
assert.equal(migratedFrom.origin("kFeishu")?.kind, "group", "v2 migrate keeps origin kind");
assert.equal(migratedFrom.origin("kFeishu")?.title, "产品群", "v2 migrate keeps origin title");

assert.equal(store.setCurrent("k1", "s2"), true, "resume an older session in the list");
assert.equal(store.current("k1")?.id, "s2", "current pointer moves back");
assert.equal(store.setCurrent("k1", "missing"), false, "unknown id is rejected");
assert.equal(store.current("k1")?.id, "s2", "failed resume leaves pointer");

const migrateDir = mkdtempSync(join(tmpdir(), "channel-store-v1-"));
writeFileSync(
  join(migrateDir, "sessions-map.json"),
  JSON.stringify({
    "/old/proj": {
      kOld: { currentId: "s1", sessions: [{ id: "s1", createdAt: 1, file: "/f" }] },
    },
  }),
);
const migrated = new SessionStore("home", 3, migrateDir);
assert.equal(migrated.current("kOld")?.id, "s1", "v1 cwd-grouped map flattens");
assert.equal(migrated.workspaceId("kOld"), "home", "v1 keys mount onto the default workspace");

assert.equal(store.updateSessionName("k1", "s2", "new title"), true, "updateSessionName succeeds");
assert.equal(store.current("k1")?.name, "new title", "updated name persists");
assert.equal(store.updateSessionName("k1", "s2", "new title"), false, "duplicate updateSessionName returns false");

console.log("session store check: PASS");
