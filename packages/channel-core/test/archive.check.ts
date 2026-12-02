/**
 * Runnable self-check: history archive path extraction.
 */
import assert from "node:assert/strict";
import { historyCaseFromPath, historyCaseFromText, historyCaseFromTool } from "../src/archive.ts";

assert.equal(
  historyCaseFromPath("/workspace/.circle/cases/billing/2026-08-12-invoice.md"),
  ".circle/cases/billing/2026-08-12-invoice.md",
);
assert.equal(
  historyCaseFromPath(".circle/cases/sync/2026-07-28-state-not-sync.md"),
  ".circle/cases/sync/2026-07-28-state-not-sync.md",
);
assert.equal(historyCaseFromPath(".agents/project/sample-doc.md"), undefined);
assert.equal(historyCaseFromPath(".circle/cases/../secret.md"), undefined);
assert.equal(historyCaseFromPath(".circle/cases/notes.txt"), undefined);

assert.equal(
  historyCaseFromTool("write", { path: "/tmp/ws/.circle/cases/issue-1.md" }),
  ".circle/cases/issue-1.md",
);
assert.equal(historyCaseFromTool("edit", { file_path: ".circle/cases/client/bar.md" }), ".circle/cases/client/bar.md");
assert.equal(historyCaseFromTool("read", { path: ".circle/cases/issue-1.md" }), undefined);
assert.equal(historyCaseFromTool("write", { path: "README.md" }), undefined);
assert.equal(historyCaseFromTool("bash", { command: "echo hi" }), undefined);

const md = [
  "结论见 `.circle/cases/old.md`",
  "本轮归档：`.circle/cases/billing/2026-09-04-new.md`",
].join("\n");
assert.equal(historyCaseFromText(md), ".circle/cases/billing/2026-09-04-new.md");
assert.equal(historyCaseFromText("闲聊，没有归档"), undefined);
assert.equal(historyCaseFromText("见 .agents/project/2026-09-04-design.md"), undefined);

// Configurable custom archive marks
const customMarks = [".circle/cases/", ".agents/project/"];
assert.equal(
  historyCaseFromPath(".agents/project/2026-09-04-design.md", customMarks),
  ".agents/project/2026-09-04-design.md",
);
assert.equal(
  historyCaseFromTool("write", { path: ".agents/project/design.md" }, customMarks),
  ".agents/project/design.md",
);
assert.equal(
  historyCaseFromText("见 .agents/project/2026-09-04-design.md", customMarks),
  ".agents/project/2026-09-04-design.md",
);

console.log("archive.check.ts: ok");
