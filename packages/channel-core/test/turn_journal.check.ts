/**
 * Durable turn leases survive a failed delete only as completed records.
 * Run: node --experimental-strip-types test/turn_journal.check.ts
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TurnJournal } from "../src/turn_journal.ts";

const dir = mkdtempSync(join(tmpdir(), "turn-journal-"));
const journal = new TurnJournal(dir);
const target = { chatId: "oc_1", messageId: "om/user:1", threadId: "topic" };

const created = journal.begin({
  logicalKey: "feishu:app:grp_oc_1",
  target,
  chatType: "group",
  prompt: "continue this",
  images: [{ id: "img", mimeType: "image/png", bytes: Uint8Array.from([1, 2, 3]) }],
});
assert.equal(created.status, "queued");
assert.equal(journal.list().length, 1);

journal.update(target.messageId, { status: "streaming", deliveryHandle: "card_1", sessionFile: "/tmp/s.jsonl" });
const streaming = journal.list()[0]!;
assert.equal(streaming.deliveryHandle, "card_1");
assert.equal(streaming.attempt, 0);
const images = journal.loadImages(streaming);
assert.deepEqual(Array.from(images?.[0]?.bytes ?? []), [1, 2, 3]);

journal.markDone(target.messageId);
assert.equal(journal.list().length, 0, "successful finish removes the lease");
assert.equal(existsSync(streaming.images![0]!.file), false, "image bytes leave with the lease");

journal.begin({ logicalKey: "k", target, chatType: "p2p", prompt: "done but unlink failed" });
journal.update(target.messageId, { status: "done", finishedAt: Date.now() });
const pruned = journal.prune();
assert.equal(pruned.done, 1);
assert.equal(journal.list().length, 0, "a done lease is deleted without replaying");

const stale = journal.begin({ logicalKey: "k", target: { ...target, messageId: "old" }, chatType: "p2p", prompt: "old" });
journal.update("old", { updatedAt: Date.now() - 25 * 60 * 60 * 1000 });
assert.equal(journal.prune().expired, 1);
assert.equal(journal.list().some((lease) => lease.target.messageId === stale.target.messageId), false);

console.log("turn journal check: PASS");
