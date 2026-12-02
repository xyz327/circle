export type ExtractedImageKey = {
  key: string;
  source: "image" | "post";
};

export type ExtractedInbound = {
  text: string;
  imageKeys: ExtractedImageKey[];
};

/** Flatten Feishu post payload into plain text, ignoring image segments. */
export function flattenPost(parsed: any): string {
  return extractPostParts(parsed).text;
}

/** Extract text + image_keys from a Feishu post (rich text) payload. */
export function extractPostParts(parsed: any): { text: string; imageKeys: string[] } {
  if (!parsed || typeof parsed !== "object") return { text: "", imageKeys: [] };
  const block = Array.isArray(parsed.content)
    ? parsed
    : (Object.values(parsed).find(
        (v: any) => v && typeof v === "object" && Array.isArray(v.content),
      ) as any);
  if (!block) return { text: "", imageKeys: [] };

  const title = typeof block.title === "string" ? block.title : "";
  const lines: any[][] = Array.isArray(block.content) ? block.content : [];
  const imageKeys: string[] = [];
  const body = lines
    .map((line) =>
      (Array.isArray(line) ? line : [])
        .map((seg) => {
          const key = postSegImageKey(seg);
          if (key) imageKeys.push(key);
          return postSegText(seg);
        })
        .join(""),
    )
    .join("\n");

  const text = [title, body].filter((s) => s && s.trim()).join("\n").trim();
  return { text, imageKeys };
}

function postSegText(seg: any): string {
  if (!seg || typeof seg !== "object") return "";
  if (seg.tag === "at") return "";
  if (typeof seg.text === "string") return seg.text;
  if (seg.tag === "a") return seg.href ?? "";
  return "";
}

function postSegImageKey(seg: any): string | undefined {
  if (!seg || typeof seg !== "object") return undefined;
  const key =
    (typeof seg.image_key === "string" && seg.image_key) ||
    (typeof seg.imageKey === "string" && seg.imageKey) ||
    (seg.tag === "img" && typeof seg.image_key === "string" && seg.image_key) ||
    undefined;
  return key || undefined;
}

/**
 * Pick a locale from a card `i18n_*` map, preferring Chinese then English.
 * Cards built with the Larksuite Go SDK (`SwitchLocale`) keep all blocks under
 * `i18n_elements` and leave `elements` empty.
 */
function pickLocalized<T>(map: any): T | undefined {
  if (!map || typeof map !== "object") return undefined;
  for (const locale of ["zh_cn", "en_us", "ja_jp"]) {
    const value = map[locale];
    if (value !== undefined && value !== null) return value as T;
  }
  const first = Object.values(map)[0];
  return first === undefined || first === null ? undefined : (first as T);
}

/** TextForm content, falling back to its localized variants. */
function textFormContent(form: any): string {
  if (!form || typeof form !== "object") return "";
  if (typeof form.content === "string" && form.content) return form.content;
  const localized = pickLocalized<string>(form.i18n);
  return typeof localized === "string" ? localized : "";
}

const GENERIC_CARD_TITLES = new Set([
  "处理中",
  "完成",
  "出错",
  "Processing",
  "Done",
  "Error",
  "Card",
]);

function pushCardTitle(lines: string[], raw: string): void {
  const title = raw.trim();
  if (title && !GENERIC_CARD_TITLES.has(title)) lines.push(title);
}

/** Extract human-readable text from a Feishu interactive card payload. */
export function extractCardParts(parsed: any): { text: string } {
  if (!parsed || typeof parsed !== "object") return { text: "" };
  const lines: string[] = [];

  const header = parsed.header;
  if (header && typeof header === "object") {
    const title =
      textFormContent(header.title) ||
      (typeof header.title?.text === "string" && header.title.text) ||
      (typeof header.title === "string" ? header.title : "");
    pushCardTitle(lines, title);
    const subtitle =
      textFormContent(header.subtitle) ||
      (typeof header.subtitle?.text === "string" && header.subtitle.text) ||
      (typeof header.subtitle === "string" ? header.subtitle : "");
    if (subtitle && subtitle.trim()) {
      lines.push(subtitle.trim());
    }
  } else if (typeof parsed.title === "string") {
    // Degraded card content the API returns without `card_msg_content_type`:
    // `{ title, elements: [[{ tag: "text", text }]] }`.
    pushCardTitle(lines, parsed.title);
  }

  const elements: any[] = Array.isArray(parsed.elements)
    ? parsed.elements
    : Array.isArray(parsed.body?.elements)
      ? parsed.body.elements
      : pickLocalized<any[]>(parsed.i18n_elements) ??
        pickLocalized<any[]>(parsed.body?.i18n_elements) ??
        [];

  function walk(el: any) {
    if (!el || typeof el !== "object") return;
    // The degraded structure groups elements into rows.
    if (Array.isArray(el)) {
      for (const child of el) walk(child);
      return;
    }
    const tag = el.tag;
    if (tag === "button" || tag === "action") return;

    if (
      (tag === "markdown" || tag === "lark_md") &&
      typeof el.content === "string" &&
      el.content.trim()
    ) {
      lines.push(el.content.trim());
    } else if (tag === "plain_text" && typeof el.content === "string" && el.content.trim()) {
      lines.push(el.content.trim());
    } else if (tag === "text" && typeof el.text === "string" && el.text.trim()) {
      lines.push(el.text.trim());
    } else if (tag === "div") {
      const divText =
        textFormContent(el.text) || (typeof el.text === "string" ? el.text : "");
      if (divText.trim()) lines.push(divText.trim());

      if (Array.isArray(el.fields)) {
        for (const field of el.fields) {
          const fText =
            textFormContent(field?.text) || (typeof field?.text === "string" ? field.text : "");
          if (fText.trim()) lines.push(fText.trim());
        }
      }
    } else if (Array.isArray(el.elements)) {
      for (const child of el.elements) walk(child);
    } else if (Array.isArray(el.columns)) {
      for (const col of el.columns) {
        if (Array.isArray(col?.elements)) {
          for (const child of col.elements) walk(child);
        }
      }
    }
  }

  for (const el of elements) walk(el);

  return { text: lines.join("\n").trim() };
}

/** Format a quoted message block in Markdown blockquote style. */
export function formatQuoteBlock(senderName: string | undefined, quotedText: string): string {
  const clean = quotedText.trim();
  if (!clean) return "";
  const header = senderName?.trim() ? `[引用 ${senderName.trim()} 的消息]:` : `[引用消息]:`;
  const quoted = clean
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `${header}\n${quoted}`;
}

/** Normalize Feishu text / post / image / interactive payloads into text + image keys. */
export function extractInbound(message: any, mentions: any[] = []): ExtractedInbound {
  let text = "";
  const imageKeys: ExtractedImageKey[] = [];
  try {
    const rawContent = message?.body?.content ?? message?.content;
    const parsed = typeof rawContent === "string"
      ? JSON.parse(rawContent || "{}")
      : (rawContent ?? {});
    const messageType = message?.message_type ?? message?.msg_type;
    if (messageType === "text") {
      text = typeof parsed.text === "string" ? parsed.text : "";
    } else if (messageType === "post") {
      const parts = extractPostParts(parsed);
      text = parts.text;
      for (const key of parts.imageKeys) imageKeys.push({ key, source: "post" });
    } else if (messageType === "interactive") {
      const card = extractCardParts(parsed);
      text = card.text;
    } else if (messageType === "image") {
      const key =
        (typeof parsed.image_key === "string" && parsed.image_key) ||
        (typeof parsed.imageKey === "string" && parsed.imageKey) ||
        "";
      if (key) imageKeys.push({ key, source: "image" });
    } else if (messageType === "audio") {
      text = "[语音]";
    } else if (messageType === "file") {
      const name = typeof parsed.file_name === "string" ? parsed.file_name : "";
      text = name ? `[文件: ${name}]` : "[文件]";
    } else if (messageType === "video" || messageType === "media") {
      text = "[视频]";
    } else if (messageType === "sticker") {
      text = "[表情]";
    } else if (messageType === "system") {
      text = "[系统消息]";
    } else if (messageType === "share_chat") {
      text = "[群名片]";
    } else if (messageType === "share_user") {
      text = "[个人名片]";
    } else if (messageType === "merge_forward") {
      text = "[合并转发消息]";
    }
  } catch {
    text = "";
  }

  for (const m of mentions) {
    if (m?.key) text = text.split(m.key).join("");
  }
  return { text: text.trim(), imageKeys };
}
