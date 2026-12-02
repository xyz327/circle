import type { ReplyPhase, RichBlock, Translate } from "@circle/channel-core";
import {
  CARD_TABLE_LIMIT,
  clampMarkdownTables,
  countMarkdownTables,
  mapRichBlocksToElements,
  textTable,
} from "./blocks.ts";

/**
 * Body elements for a card: the markdown reply first, then rich blocks.
 * Feishu allows at most 5 tables per card and counts markdown tables inside a
 * `markdown` element against that budget (ErrCode 11310 "card table number
 * over limit"). Markdown gets first claim — it is what already streamed during
 * the processing phase — and rich tables only get the leftover slots.
 */
function bodyElements(markdown: string, blocks?: RichBlock[], note?: string): any[] {
  const body = clampMarkdownTables(markdown, CARD_TABLE_LIMIT);
  const els: any[] = [{ tag: "markdown", content: body }];
  if (note?.trim()) {
    els.push({
      tag: "div",
      text: { tag: "plain_text", content: note.trim(), text_size: "notation", text_color: "grey" },
    });
  }
  for (const el of mapRichBlocksToElements(blocks, CARD_TABLE_LIMIT - countMarkdownTables(body))) {
    els.push(el);
  }
  return els;
}

/** Action value carried by the card's cancel button (parsed in the card callback). */
export const CANCEL_ACTION = "cancel";
export const APPROVE_ACTION = "approve";
export const DENY_ACTION = "deny";
export const QUESTION_ANSWER_ACTION = "question_answer";
export const QUESTION_CONFIRM_ACTION = "question_confirm";

/** Build a Feishu interactive card JSON string (Card JSON 2.0). */
export function buildCard(
  t: Translate,
  phase: ReplyPhase,
  markdown: string,
  status: string,
  subtitle?: string,
  cancelable = false,
  blocks?: RichBlock[],
  note?: string,
  downloadUrl?: string,
): string {
  const title = t(`card.title.${phase}`);
  const template = phase === "done" ? "green" : phase === "error" ? "red" : "blue";
  const body = markdown && markdown.trim() ? markdown : t("card.body.working");
  // Card JSON 2.0 + markdown rich-text: supports ATX headings (# … ######),
  // tables, lists, code blocks, etc. (div/lark_md does not).
  // Streaming (processing) cards carry no rich blocks, but their markdown
  // still counts against Feishu's 5-table card limit — clamp in both phases.
  const elements: any[] = bodyElements(body, phase !== "processing" ? blocks : undefined, phase === "processing" ? undefined : note);
  if (phase === "processing" && status) {
    // note is removed in schema 2.0; approximate with notation-sized grey text.
    elements.push({
      tag: "div",
      text: { tag: "plain_text", content: status, text_size: "notation", text_color: "grey" },
    });
  }
  if (phase === "processing" && cancelable) {
    // schema 2.0 dropped interactive modules (`tag: "action"`); place button in elements.
    elements.push({
      tag: "button",
      text: { tag: "plain_text", content: t("card.cancel") },
      type: "danger",
      value: { action: CANCEL_ACTION },
    });
  }
  if (phase === "done" && downloadUrl) {
    elements.push({
      tag: "button",
      text: { tag: "plain_text", content: t("card.downloadReply") },
      type: "default",
      multi_url: { url: downloadUrl, pc_url: downloadUrl },
    });
  }
  const header: Record<string, unknown> = {
    template,
    title: { tag: "plain_text", content: title },
  };
  if (subtitle) {
    header.subtitle = { tag: "plain_text", content: subtitle };
  }
  return JSON.stringify({
    schema: "2.0",
    config: { width_mode: "fill", update_multi: true },
    header,
    body: { elements },
  });
}

export function buildQuestionCard(
  t: Translate,
  questions: Array<{
    question: string;
    header?: string;
    multiSelect?: boolean;
    options: Array<{ label: string; description?: string }>;
  }>,
  subtitle?: string,
): string {
  const elements: any[] = [];
  for (let qIndex = 0; qIndex < questions.length; qIndex++) {
    const q = questions[qIndex];
    if (qIndex > 0) elements.push({ tag: "hr" });
    const headerPrefix = q.header ? `【${q.header}】` : "";
    elements.push({
      tag: "markdown",
      content: `**${headerPrefix}${q.question}**`,
    });
    if (q.options.some((o) => o.description)) {
      const descLines = q.options
        .map((o) => `• **${o.label}**${o.description ? `：${o.description}` : ""}`)
        .join("\n");
      elements.push({ tag: "markdown", content: descLines });
    }
    for (let oIndex = 0; oIndex < q.options.length; oIndex++) {
      const opt = q.options[oIndex];
      elements.push({
        tag: "button",
        text: { tag: "plain_text", content: opt.label },
        type: "default",
        value: {
          action: QUESTION_ANSWER_ACTION,
          question: q.question,
          label: opt.label,
          questionIndex: qIndex,
          optionIndex: oIndex,
          questionCount: questions.length,
          multiSelect: q.multiSelect === true,
        },
      });
    }
  }

  // A single question with one choice answers on the first tap. Anything that
  // needs several taps (more questions, or a multi-select) gets a confirm button.
  const needsConfirm = questions.length > 1 || questions.some((q) => q.multiSelect === true);
  if (needsConfirm) {
    elements.push({ tag: "hr" });
    elements.push({
      tag: "button",
      text: { tag: "plain_text", content: t("card.question.confirm") },
      type: "primary",
      value: { action: QUESTION_CONFIRM_ACTION },
    });
  } else if (elements.length > 0) {
    const firstOption = elements.find((el) => el.tag === "button");
    if (firstOption) firstOption.type = "primary";
  }

  const header: Record<string, unknown> = {
    template: "indigo",
    title: { tag: "plain_text", content: t("card.title.question") },
  };
  if (subtitle) {
    header.subtitle = { tag: "plain_text", content: subtitle };
  }

  return JSON.stringify({
    schema: "2.0",
    config: { width_mode: "fill", update_multi: true },
    header,
    body: { elements },
  });
}

export function buildQuestionAnsweredCard(
  t: Translate,
  question: string,
  selected: string,
  operator?: string,
  subtitle?: string,
): string {
  const elements: any[] = [
    {
      tag: "markdown",
      content: `**排查问题：** ${question}\n\n**已确认选项：** **${selected}**\n\n*确认人：${operator || "Operator"}*`,
    },
    { tag: "hr" },
    {
      tag: "div",
      text: {
        tag: "plain_text",
        content: t("question.tip"),
        text_size: "notation",
        text_color: "grey",
      },
    },
  ];

  const header: Record<string, unknown> = {
    template: "green",
    title: { tag: "plain_text", content: t("card.title.questionAnswered") },
  };
  if (subtitle) {
    header.subtitle = { tag: "plain_text", content: subtitle };
  }

  return JSON.stringify({
    schema: "2.0",
    config: { width_mode: "fill", update_multi: true },
    header,
    body: { elements },
  });
}

export function buildApprovalCard(t: Translate, toolName: string, args: unknown): string {
  const preview = typeof args === "string" ? args : JSON.stringify(args, null, 2);
  const clipped = preview.length > 1500 ? preview.slice(0, 1500) + "\n…" : preview;
  return JSON.stringify({
    schema: "2.0",
    config: { width_mode: "fill", update_multi: true },
    header: {
      template: "orange",
      title: { tag: "plain_text", content: t("card.title.approval") },
    },
    body: {
      elements: [
        { tag: "markdown", content: t("card.approval.body", { name: toolName }) },
        { tag: "markdown", content: "```\n" + clipped + "\n```" },
        {
          tag: "button",
          text: { tag: "plain_text", content: t("card.approve") },
          type: "primary",
          value: { action: APPROVE_ACTION },
        },
        {
          tag: "button",
          text: { tag: "plain_text", content: t("card.deny") },
          type: "danger",
          value: { action: DENY_ACTION },
        },
      ],
    },
  });
}

/**
 * Last-resort rewrite when Feishu still rejects a card with ErrCode 11310
 * ("card table number over limit"): fence every markdown table and turn each
 * `table` component into a fenced text block, so the retry carries zero table
 * components. Returns the input unchanged if it already has none.
 */
export function degradeCardTables(card: string): string {
  let parsed: any;
  try {
    parsed = JSON.parse(card);
  } catch {
    return card;
  }
  const els = parsed?.body?.elements;
  if (!Array.isArray(els)) return card;
  let touched = false;
  const out = els.map((el: any) => {
    if (el?.tag === "table") {
      touched = true;
      const head: string[] = (el.columns ?? []).map((c: any) => String(c?.display_name ?? c?.name ?? ""));
      const rows: string[][] = (el.rows ?? []).map((r: any) =>
        (el.columns ?? []).map((c: any) => {
          const v = r?.[c?.name];
          return v === null || v === undefined ? "" : String(v);
        }),
      );
      return { tag: "markdown", content: "```\n" + textTable(head, rows) + "\n```" };
    }
    if (el?.tag === "markdown" && typeof el.content === "string") {
      const fenced = clampMarkdownTables(el.content, 0);
      if (fenced !== el.content) {
        touched = true;
        return { ...el, content: fenced };
      }
    }
    return el;
  });
  if (!touched) return card;
  parsed.body.elements = out;
  return JSON.stringify(parsed);
}

/** Finish-step card: keep phase title/color, clear body/status/subtitle. */
export function buildClearedCard(t: Translate, phase: ReplyPhase): string {
  const title = t(`card.title.${phase}`);
  const template = phase === "done" ? "green" : phase === "error" ? "red" : "blue";
  return JSON.stringify({
    schema: "2.0",
    config: { width_mode: "fill", update_multi: true },
    header: { template, title: { tag: "plain_text", content: title } },
    body: { elements: [] },
  });
}

export { extractInbound, extractPostParts, flattenPost } from "./inbound.ts";
