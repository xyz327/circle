import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import {
  buildContextEntries,
  parseSessionEntries,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { extractAssistantCleanText, textFromContent } from "./util.ts";

export interface TranscriptToolCall {
  name: string;
  id: string;
  args: Record<string, unknown>;
  result?: unknown;
  status: "running" | "success" | "error";
}

export interface TranscriptImage {
  mimeType: string;
  data: string;
}

export interface TranscriptTurn {
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
  thought?: string;
  tools?: TranscriptToolCall[];
  provider?: string;
  model?: string;
  images?: TranscriptImage[];
}

const MAX_TURNS = 200;

function extractThinking(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter((b: any) => (b?.type === "thinking" || b?.type === "thought") && typeof (b.thinking || b.thought || b.text) === "string")
    .map((b: any) => b.thinking || b.thought || b.text)
    .join("\n");
}

function extractImages(content: unknown): TranscriptImage[] {
  if (!Array.isArray(content)) return [];
  const images: TranscriptImage[] = [];
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    const item = b as any;
    if (item.type === "image" || item.type === "image_url") {
      let mimeType = "image/png";
      let data = "";
      if (typeof item.data === "string" && item.data) {
        data = item.data;
        if (typeof item.mimeType === "string") mimeType = item.mimeType;
      } else if (item.source && typeof item.source.data === "string") {
        data = item.source.data;
        if (typeof item.source.media_type === "string") mimeType = item.source.media_type;
      } else if (item.image_url?.url && typeof item.image_url.url === "string") {
        const url: string = item.image_url.url;
        const match = /^data:(image\/[^;]+);base64,(.+)$/.exec(url);
        if (match) {
          mimeType = match[1];
          data = match[2];
        } else {
          data = url;
        }
      }
      if (data) {
        images.push({ mimeType, data });
      }
    }
  }
  return images;
}

function extractToolCalls(content: unknown): TranscriptToolCall[] {
  if (!Array.isArray(content)) return [];
  const tools: TranscriptToolCall[] = [];
  for (const b of content) {
    if (b && (b.type === "toolCall" || b.type === "tool_call" || b.type === "tool")) {
      let parsedArgs: Record<string, unknown> = {};
      const rawArgs = b.arguments ?? b.args ?? b.parameters;
      if (typeof rawArgs === "string") {
        try {
          parsedArgs = JSON.parse(rawArgs);
        } catch {
          parsedArgs = { raw: rawArgs };
        }
      } else if (rawArgs && typeof rawArgs === "object") {
        parsedArgs = rawArgs as Record<string, unknown>;
      }

      tools.push({
        name: String(b.name ?? b.toolName ?? "tool"),
        id: String(b.id ?? b.toolCallId ?? ""),
        args: parsedArgs,
        status: "running",
      });
    }
  }
  return tools;
}

interface TranscriptState {
  turns: TranscriptTurn[];
  toolMap: Map<string, TranscriptToolCall>;
  lastProvider?: string;
  lastModel?: string;
  lastEntryId?: string;
}

interface TranscriptCacheEntry extends TranscriptState {
  /** File size the cached state reflects. */
  size: number;
  mtimeMs: number;
  /** Byte offset of the first line not yet folded into `turns`. */
  offset: number;
}

/** Cache a little past the returned window so a trim does not touch visible turns. */
const MAX_CACHED_TURNS = MAX_TURNS + 50;
const TRANSCRIPT_CACHE_LIMIT = 8;
/**
 * Per-file transcript state. Pi appends JSONL linearly, so a grown file is
 * folded in from the last line boundary; a branch, compaction, rewrite or
 * malformed tail invalidates the entry and the next read rebuilds from byte 0.
 */
const transcriptCache = new Map<string, TranscriptCacheEntry>();

function emptyState(): TranscriptState {
  return { turns: [], toolMap: new Map() };
}

function tailTurns(turns: TranscriptTurn[]): TranscriptTurn[] {
  return turns.length > MAX_TURNS ? turns.slice(-MAX_TURNS) : turns.slice();
}

/** Bound memory on long sessions; tool results for dropped calls are ignoreable. */
function trimState(state: TranscriptState): void {
  if (state.turns.length <= MAX_CACHED_TURNS) return;
  state.turns = state.turns.slice(-MAX_TURNS);
  const keep = new Set<string>();
  for (const turn of state.turns) {
    for (const tool of turn.tools ?? []) {
      if (tool.id) keep.add(tool.id);
    }
  }
  for (const id of state.toolMap.keys()) {
    if (!keep.has(id)) state.toolMap.delete(id);
  }
}

function remember(file: string, entry: TranscriptCacheEntry): void {
  transcriptCache.delete(file);
  transcriptCache.set(file, entry);
  while (transcriptCache.size > TRANSCRIPT_CACHE_LIMIT) {
    const oldest = transcriptCache.keys().next().value;
    if (oldest === undefined) break;
    transcriptCache.delete(oldest);
  }
}

function readRange(file: string, start: number, end: number): Buffer | null {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.allocUnsafe(end - start);
    let read = 0;
    while (read < buf.length) {
      const n = readSync(fd, buf, read, buf.length - read, start + read);
      if (n <= 0) break;
      read += n;
    }
    // A short read means the file changed under us; the caller rebuilds instead.
    return read === buf.length ? buf : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

function rebuildCache(file: string, mtimeMs: number): TranscriptTurn[] {
  transcriptCache.delete(file);
  let buf: Buffer;
  try {
    buf = readFileSync(file);
  } catch {
    return [];
  }
  const raw = buf.toString("utf8");
  try {
    const parsed = parseSessionEntries(raw);
    const entries = parsed.filter((e): e is SessionEntry => Boolean(e) && typeof e === "object" && e.type !== "session");
    const state = emptyState();
    reduceEntries(state, buildContextEntries(entries));
    trimState(state);
    // Only an append-only view from a line boundary can be extended incrementally.
    const newlineAt = buf.lastIndexOf(0x0a);
    if (newlineAt >= 0) {
      state.lastEntryId = typeof (parsed.at(-1) as any)?.id === "string" ? (parsed.at(-1) as any).id : undefined;
      remember(file, { ...state, size: buf.length, mtimeMs, offset: newlineAt + 1 });
    }
    return tailTurns(state.turns);
  } catch {
    return naiveTranscript(raw).slice(-MAX_TURNS);
  }
}

/** Read the active leaf path of a Pi JSONL as user/assistant turns (with thoughts & tools). */
export function readTranscript(file: string | undefined): TranscriptTurn[] {
  if (!file) return [];
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(file);
  } catch {
    return [];
  }
  if (!stat.isFile()) return [];

  const cached = transcriptCache.get(file);
  if (cached) {
    if (cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
      return tailTurns(cached.turns);
    }
    if (stat.size > cached.size && stat.size > cached.offset) {
      const appended = readRange(file, cached.offset, stat.size);
      if (appended) {
        const text = appended.toString("utf8");
        const newlineAt = text.lastIndexOf("\n");
        const chunk = newlineAt >= 0 ? text.slice(0, newlineAt) : "";
        if (chunk) {
          const parsed = parseSessionEntries(chunk);
          const invalid = parsed.some((e) => !e || typeof e !== "object");
          let expected = cached.lastEntryId;
          let branched = false;
          for (const entry of parsed as any[]) {
            if (entry.type === "session" || entry.type === "compaction") {
              branched = true;
              break;
            }
            if (entry.parentId != null && expected != null && entry.parentId !== expected) {
              branched = true;
              break;
            }
            if (typeof entry.id === "string") expected = entry.id;
          }
          if (!invalid && !branched) {
            try {
              reduceEntries(
                cached,
                parsed.filter((e): e is SessionEntry => Boolean(e) && typeof e === "object" && e.type !== "session"),
              );
              trimState(cached);
              cached.lastEntryId = expected;
              cached.offset += Buffer.byteLength(text.slice(0, newlineAt + 1), "utf8");
              cached.size = stat.size;
              cached.mtimeMs = stat.mtimeMs;
              remember(file, cached);
              return tailTurns(cached.turns);
            } catch {
              /* fall through to a full rebuild */
            }
          }
        }
      }
    }
  }

  return rebuildCache(file, stat.mtimeMs);
}

function reduceEntries(state: TranscriptState, entries: SessionEntry[]): void {
  const { turns, toolMap } = state;

  for (const e of entries) {
    if ((e as any).type === "model_change") {
      const mc = e as any;
      if (typeof mc.provider === "string" && mc.provider.trim()) state.lastProvider = mc.provider.trim();
      if (typeof mc.modelId === "string" && mc.modelId.trim()) state.lastModel = mc.modelId.trim();
      continue;
    }
    if (e.type !== "message") continue;
    const msg = (e as any).message;
    if (!msg) continue;
    const role = msg.role;

    if (role === "toolResult" || role === "tool_result") {
      const toolCallId = msg.toolCallId;
      if (toolCallId && toolMap.has(toolCallId)) {
        const target = toolMap.get(toolCallId)!;
        const resText = textFromContent(msg.content);
        target.result = resText || msg.content;
        target.status = msg.isError ? "error" : "success";
      }
      continue;
    }

    if (role !== "user" && role !== "assistant") continue;

    const text = (role === "assistant" ? extractAssistantCleanText(msg.content) : textFromContent(msg.content)).trim();
    const thought = role === "assistant" ? extractThinking(msg.content).trim() : "";
    const tools = role === "assistant" ? extractToolCalls(msg.content) : [];
    const images = role === "user" ? extractImages(msg.content) : [];

    for (const tool of tools) {
      if (tool.id) toolMap.set(tool.id, tool);
    }

    if (!text && !thought && tools.length === 0 && images.length === 0) continue;

    const turn: TranscriptTurn = {
      role,
      text,
      timestamp: e.timestamp,
    };
    if (thought) turn.thought = thought;
    if (tools.length > 0) turn.tools = tools;
    if (images.length > 0) turn.images = images;
    if (role === "assistant") {
      const p = typeof msg.provider === "string" ? msg.provider.trim() : "";
      const m = typeof msg.model === "string" ? msg.model.trim() : "";
      if (p || state.lastProvider) turn.provider = p || state.lastProvider;
      if (m || state.lastModel) turn.model = m || state.lastModel;
    }

    turns.push(turn);
  }
}

function naiveTranscript(raw: string): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  const toolMap = new Map<string, TranscriptToolCall>();
  let lastProvider: string | undefined;
  let lastModel: string | undefined;

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as {
        type?: string;
        timestamp?: string;
        provider?: string;
        modelId?: string;
        message?: { role?: string; content?: unknown; toolCallId?: string; isError?: boolean; provider?: string; model?: string };
      };
      if (row.type === "model_change") {
        if (typeof row.provider === "string" && row.provider.trim()) lastProvider = row.provider.trim();
        if (typeof row.modelId === "string" && row.modelId.trim()) lastModel = row.modelId.trim();
        continue;
      }
      if (row.type !== "message" || !row.message) continue;
      const role = row.message.role;

      if (role === "toolResult" || role === "tool_result") {
        const toolCallId = row.message.toolCallId;
        if (toolCallId && toolMap.has(toolCallId)) {
          const target = toolMap.get(toolCallId)!;
          const resText = textFromContent(row.message.content);
          target.result = resText || row.message.content;
          target.status = row.message.isError ? "error" : "success";
        }
        continue;
      }

      if (role !== "user" && role !== "assistant") continue;
      const text = (role === "assistant" ? extractAssistantCleanText(row.message.content) : textFromContent(row.message.content)).trim();
      const thought = role === "assistant" ? extractThinking(row.message.content).trim() : "";
      const tools = role === "assistant" ? extractToolCalls(row.message.content) : [];
      const images = role === "user" ? extractImages(row.message.content) : [];

      for (const tool of tools) {
        if (tool.id) toolMap.set(tool.id, tool);
      }

      if (!text && !thought && tools.length === 0 && images.length === 0) continue;

      const turn: TranscriptTurn = {
        role,
        text,
        timestamp: row.timestamp,
      };
      if (thought) turn.thought = thought;
      if (tools.length > 0) turn.tools = tools;
      if (images.length > 0) turn.images = images;
      if (role === "assistant") {
        const p = typeof row.message.provider === "string" ? row.message.provider.trim() : "";
        const m = typeof row.message.model === "string" ? row.message.model.trim() : "";
        if (p || lastProvider) turn.provider = p || lastProvider;
        if (m || lastModel) turn.model = m || lastModel;
      }

      turns.push(turn);
    } catch {
      /* skip bad line */
    }
  }
  return turns;
}
