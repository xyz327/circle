/** Default fallback relative path prefix of a product-investigation archive. */
export const DEFAULT_ARCHIVE_MARK = ".circle/cases/";

function normalizeSlashes(path: string): string {
  return path.replaceAll("\\", "/");
}

function resolveMarks(allowedMarks?: readonly string[]): string[] {
  if (!allowedMarks || allowedMarks.length === 0) return [DEFAULT_ARCHIVE_MARK];
  const list = allowedMarks
    .map((m) => normalizeSlashes(m.trim()))
    .filter(Boolean)
    .map((m) => (m.endsWith("/") ? m : `${m}/`));
  return list.length > 0 ? list : [DEFAULT_ARCHIVE_MARK];
}

/**
 * Turn an absolute or relative write path into an archive case path (e.g. `.circle/cases/…/*.md`).
 * Non-markdown files and path traversal attempts are ignored.
 */
export function historyCaseFromPath(path: string, allowedMarks?: readonly string[]): string | undefined {
  const norm = normalizeSlashes(path.trim());
  if (!norm.toLowerCase().endsWith(".md") || norm.includes("..")) return undefined;
  const marks = resolveMarks(allowedMarks);
  for (const mark of marks) {
    const idx = norm.indexOf(mark);
    if (idx >= 0) {
      return norm.slice(idx);
    }
  }
  return undefined;
}

/** Last successful write/edit this turn that landed in configured archive paths. */
export function historyCaseFromTool(toolName: string, args: unknown, allowedMarks?: readonly string[]): string | undefined {
  if (toolName !== "write" && toolName !== "edit") return undefined;
  if (!args || typeof args !== "object") return undefined;
  const rec = args as Record<string, unknown>;
  const path = rec.path ?? rec.file_path ?? rec.filePath;
  if (typeof path !== "string") return undefined;
  return historyCaseFromPath(path, allowedMarks);
}

/** Last archive mention in assistant markdown (bash-write fallback). */
export function historyCaseFromText(text: string, allowedMarks?: readonly string[]): string | undefined {
  const marks = resolveMarks(allowedMarks);
  let last: string | undefined;
  for (const mark of marks) {
    const escaped = mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`${escaped}[A-Za-z0-9_./-]+\\.md`, "g");
    for (const match of text.matchAll(re)) {
      const hit = historyCaseFromPath(match[0], marks);
      if (hit) last = hit;
    }
  }
  return last;
}
