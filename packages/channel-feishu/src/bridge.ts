import * as lark from "@larksuiteoapi/node-sdk";
import {
  createT,
  loadChannelDicts,
  type AskQuestionParams,
  type AskQuestionResult,
  type DebugLogger,
  type IncomingImage,
  type IncomingMessage,
  type QuotedMessage,
  type ReplyFinishMeta,
  type ReplyPhase,
  type ReplyTarget,
  type RichBlock,
  type SessionOrigin,
  type Translate,
  buildDownloadUrl,
  buildFeishuOAuthAuthorizeUrl,
  encodeOAuthState,
  circleStateRoot,
} from "@circle/channel-core";
import { boundEnableDownload } from "./config.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCard,
  buildApprovalCard,
  buildQuestionCard,
  buildQuestionAnsweredCard,
  QUESTION_CONFIRM_ACTION,
  degradeCardTables,
  CANCEL_ACTION,
  APPROVE_ACTION,
  DENY_ACTION,
  QUESTION_ANSWER_ACTION,
} from "./card.ts";
import { extractInbound, formatQuoteBlock, type ExtractedImageKey } from "./inbound.ts";
import { feishuFallbackOrigin, feishuOriginKind } from "./origin.ts";
import type { FeishuCardClient } from "./reply.ts";
import type { FeishuAppConfig, FeishuConfig } from "./types.ts";
import { passesWhitelist, shouldExplainWhitelistDeny } from "./whitelist.ts";

const RECENT_LIMIT = 500;
const ORIGIN_TIMEOUT_MS = 2500;
const I18N_DIR = join(dirname(fileURLToPath(import.meta.url)), "i18n");

/** 230099 wrapping ErrCode 11310 "card table number over limit". */
function isTableLimitError(err: unknown): boolean {
  let s = String(err);
  try {
    const e = err as any;
    const data = e?.response?.data ?? e?.data;
    if (data) s += " " + JSON.stringify(data);
  } catch {
    /* non-serializable — the message alone decides */
  }
  return s.includes("11310") || s.includes("table number over limit");
}

export interface BridgeDeps {
  config: FeishuConfig;
  app: FeishuAppConfig;
  logger: DebugLogger;
  onMessage: (msg: IncomingMessage) => void;
}
function createLarkFileLogger(log: DebugLogger): lark.Logger {
  return {
    error: (...m) => log.error(...m),
    warn: (...m) => log.warn(...m),
    info: (...m) => log.info(...m),
    debug: (...m) => log.debug(...m),
    trace: (...m) => log.debug(...m),
  };
}
export type FeishuConnectionState = "disconnected" | "connecting" | "connected" | "error";

export interface FeishuHealthStatus {
  state: FeishuConnectionState;
  lastEventAt?: number;
  botOpenId?: string | null;
  error?: string;
}

/**
 * Owns Feishu I/O: WebSocket long connection + REST for cards/reactions.
 * Implements FeishuCardClient for FeishuReply.
 */
export class FeishuBridge implements FeishuCardClient {
  private client: lark.Client;
  private ws: lark.WSClient | null = null;
  private started = false;
  private connectionState: FeishuConnectionState = "disconnected";
  private lastEventAt?: number;
  private lastError?: string;
  private botOpenId: string | null = null;
  private recent = new Set<string>();
  private recentOrder: string[] = [];
  /** Message IDs sent by this bot, used to fast-identify replies to bot in groups. */
  private botSentMessages = new Set<string>();
  private botSentMessageOrder: string[] = [];
  /** Recent message cache for quote/reply and card existence lookups. */
  private messageCache = new Map<string, any>();
  private messageCacheOrder: string[] = [];
  /** open_id → resolved user name cache. */
  private userNames = new Map<string, string>();
  /**
   * Triggering message id → topic root opened for it. A group answer and its
   * later approval/question cards all reply to that root, so they share one topic.
   */
  private replyThreads = new Map<string, string>();
  private replyThreadOrder: string[] = [];
  /** chat_id → resolved origin. Misses (timeout/API) are not cached so the next message retries. */
  private origins = new Map<string, SessionOrigin>();
  /** cardId (message_id) → cancel callback for its in-flight turn. */
  private cancels = new Map<string, () => void>();
  /** cardId → pending Approval resolvers. */
  private approvals = new Map<string, (ok: boolean) => void>();
  /** cardId → pending Question resolvers. */
  private questions = new Map<string, (res: AskQuestionResult) => void>();
  /** cardId → answers collected so far, one entry per question. */
  private questionAnswers = new Map<string, Map<number, { question: string; selected: string[] }>>();
  private t: Translate;
  private deps: BridgeDeps;

  constructor(deps: BridgeDeps) {
    this.deps = deps;
    this.t = createT(deps.config.language, loadChannelDicts(I18N_DIR));
    const domain = deps.app.domain === "lark" ? lark.Domain.Lark : lark.Domain.Feishu;
    const base = { appId: deps.app.appId, appSecret: deps.app.appSecret, domain };
    const logger = createLarkFileLogger(deps.logger);
    const loggerLevel = deps.config.debug ? lark.LoggerLevel.debug : lark.LoggerLevel.info;
    this.client = new lark.Client({ ...base, logger, loggerLevel });
    this.ws = new lark.WSClient({ ...base, logger, loggerLevel });
  }

  get isRunning(): boolean {
    return this.started;
  }

  getHealth(): FeishuHealthStatus {
    return {
      state: this.connectionState,
      lastEventAt: this.lastEventAt,
      botOpenId: this.botOpenId,
      error: this.lastError,
    };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.connectionState = "connecting";
    try {
      await this.resolveBotOpenId();

      const dispatcher = new lark.EventDispatcher({}).register({
        "im.message.receive_v1": async (data: any) => {
          this.lastEventAt = Date.now();
          await this.handleReceive(data);
          return;
        },
        "card.action.trigger": async (data: any) => {
          this.lastEventAt = Date.now();
          return this.handleCardAction(data);
        },
      } as any);

      await this.ws!.start({ eventDispatcher: dispatcher });
      this.started = true;
      this.connectionState = "connected";
      this.lastError = undefined;
      this.deps.logger.log("bridge started", { app: this.deps.app.id, botOpenId: this.botOpenId });
    } catch (err) {
      this.connectionState = "error";
      this.lastError = String(err);
      try {
        this.ws?.close({ force: true });
      } catch {
        /* already closed */
      }
      throw err;
    }
  }

  stop(): void {
    if (!this.started) return;
    try {
      this.ws?.close({ force: true });
    } catch (err) {
      this.deps.logger.log("bridge stop error", String(err));
    }
    this.started = false;
    this.connectionState = "disconnected";
    this.cancels.clear();
    for (const resolve of this.approvals.values()) resolve(false);
    this.approvals.clear();
    for (const resolve of this.questions.values()) resolve({ cancelled: true, reason: "bridge stopped" });
    this.questions.clear();
    this.questionAnswers.clear();
    this.replyThreads.clear();
    this.replyThreadOrder = [];
    this.deps.logger.log("bridge stopped");
  }

  private async handleReceive(data: any): Promise<void> {
    try {
      this.lastEventAt = Date.now();
      this.deps.logger.log("receive", data);
      const message = data?.message;
      const sender = data?.sender;
      if (!message) return;

      const messageId: string = message.message_id;
      if (this.seen(messageId)) return;

      const chatType: "p2p" | "group" = message.chat_type === "group" ? "group" : "p2p";
      const senderOpenId: string = sender?.sender_id?.open_id ?? "";
      const mentions: any[] = Array.isArray(message.mentions) ? message.mentions : [];
      let mentionedBot = this.botOpenId
        ? mentions.some((m) => m?.id?.open_id === this.botOpenId)
        : mentions.length > 0;

      const parentId: string | undefined =
        typeof message.parent_id === "string" && message.parent_id.trim()
          ? message.parent_id.trim()
          : undefined;

      let parentMessage: any | undefined;
      let isReplyingToBot = false;
      let isReplyingToSelf = false;
      if (parentId) {
        parentMessage = await raceTimeout(this.fetchMessage(parentId), ORIGIN_TIMEOUT_MS);
        const parentSenderId = parentMessage?.sender?.id;
        isReplyingToSelf = Boolean(
          (parentSenderId &&
            ((this.botOpenId && parentSenderId === this.botOpenId) ||
              (this.deps.app.appId && parentSenderId === this.deps.app.appId))) ||
          this.botSentMessages.has(parentId)
        );
        // Any app message counts as addressing the bot, so a quote of another
        // bot's card is not dropped by the group mention policy.
        isReplyingToBot = Boolean(isReplyingToSelf || parentMessage?.sender?.sender_type === "app");
        if (isReplyingToBot) {
          mentionedBot = true;
        }
      }

      if (!this.deps.config.allowedMsgTypes.includes(message.message_type)) {
        this.deps.logger.log("drop: msg_type", message.message_type);
        return;
      }
      if (!this.passesWhitelist(chatType, senderOpenId, message.chat_id)) {
        this.deps.logger.log("drop: whitelist", { chatType, senderOpenId, chatId: message.chat_id });
        if (shouldExplainWhitelistDeny(chatType, mentionedBot)) {
          void this.replyWhitelistDenied(messageId, chatType, senderOpenId, message.chat_id);
        }
        return;
      }
      if (chatType === "group" && this.deps.config.groupPolicy === "mention" && !mentionedBot) {
        this.deps.logger.log("drop: group needs mention", message.chat_id);
        return;
      }

      const extracted = extractInbound(message, mentions);
      const { images, failures } = await this.downloadImages(messageId, extracted.imageKeys);
      let text = extracted.text.trim();

      let quote: QuotedMessage | undefined;
      if (parentMessage) {
        const parentExtracted = extractInbound(parentMessage);
        let parentText = parentExtracted.text.trim();
        if (!parentText && parentExtracted.imageKeys.length > 0) {
          parentText = "[图片]";
        }
        const ptype = parentMessage.msg_type ?? parentMessage.message_type ?? "";
        if (!parentText) {
          const typeMap: Record<string, string> = {
            image: "[图片]",
            audio: "[语音]",
            file: "[文件]",
            video: "[视频]",
            media: "[视频]",
            sticker: "[表情]",
            interactive: "[卡片消息]",
            system: "[系统消息]",
            share_chat: "[群名片]",
            share_user: "[个人名片]",
            merge_forward: "[合并转发消息]",
          };
          parentText = typeMap[ptype] || "[消息]";
          if (!typeMap[ptype]) {
            const raw = parentMessage.body?.content ?? parentMessage.content;
            this.deps.logger.log("quote text unresolved", {
              parentId,
              msgType: ptype,
              contentPreview: typeof raw === "string" ? raw.slice(0, 200) : raw,
            });
          }
        }

        const maxImages = this.deps.config.maxImagesPerMessage ?? 4;
        if (images.length < maxImages && parentExtracted.imageKeys.length > 0) {
          const allowed = new Set(this.deps.config.allowedImageMimeTypes ?? []);
          const maxBytes = this.deps.config.maxImageBytes ?? 8 * 1024 * 1024;
          for (const item of parentExtracted.imageKeys) {
            if (images.length >= maxImages) break;
            try {
              const img = await this.downloadOneImage(parentId!, item.key, item.source, maxBytes, allowed);
              if (img) images.push(img);
            } catch (err) {
              this.deps.logger.log("download parent image failed", { parentId, key: item.key, err: String(err) });
            }
          }
        }

        let senderName: string | undefined;
        const parentSender = parentMessage.sender;
        if (typeof parentSender?.sender_name === "string" && parentSender.sender_name.trim()) {
          // `with_sender_name` gives the sender's display name for apps too.
          senderName = parentSender.sender_name.trim();
        } else if (isReplyingToSelf) {
          senderName = this.deps.app.name || "机器人";
        } else if (parentSender?.sender_type !== "app" && parentSender?.id) {
          senderName = await this.resolveUserName(parentSender.id);
        }

        quote = {
          messageId: parentId!,
          senderId: parentMessage.sender?.id,
          senderName,
          text: parentText,
        };

        const quoteBlock = formatQuoteBlock(senderName, parentText);
        text = text ? `${quoteBlock}\n\n${text}` : quoteBlock;
      }

      if (!text && images.length > 0) text = "[用户发送了图片]";
      if (failures > 0) {
        const note = images.length > 0
          ? `[有 ${failures} 张图片下载失败]`
          : `[用户发送了图片，但有 ${failures} 张下载失败]`;
        text = text ? `${text}

${note}` : note;
      }
      if (!text.trim() && images.length === 0) return;

      const threadId: string | undefined = message.thread_id || undefined;
      const from = await this.resolveOrigin(chatType, message.chat_id, senderOpenId, threadId);
      const msg: IncomingMessage = {
        messageId,
        chatId: message.chat_id,
        chatType,
        senderOpenId,
        text,
        ...(images.length ? { images } : {}),
        threadId,
        parentId,
        ...(quote ? { quote } : {}),
        mentionedBot,
        from,
      };
      this.deps.logger.log("recv", {
        ...msg,
        images: msg.images?.map((img) => ({
          id: img.id,
          mimeType: img.mimeType,
          bytes: img.bytes.byteLength,
          source: img.source,
        })),
      });

      if (this.deps.config.reactEmoji) void this.react(messageId, this.deps.config.reactEmoji);
      this.deps.onMessage(msg);
    } catch (err) {
      this.deps.logger.log("handleReceive error", String(err));
    }
  }

  private async resolveOrigin(
    chatType: "p2p" | "group",
    chatId: string,
    senderOpenId: string,
    threadId?: string,
  ): Promise<SessionOrigin> {
    const cached = this.origins.get(chatId);
    if (cached) {
      return threadId ? { ...cached, kind: "topic", threadId } : cached;
    }
    const fetched = await raceTimeout(this.fetchOrigin(chatType, chatId, senderOpenId), ORIGIN_TIMEOUT_MS);
    if (fetched?.title) {
      this.origins.set(chatId, fetched);
      return threadId ? { ...fetched, kind: "topic", threadId } : fetched;
    }
    return feishuFallbackOrigin(chatType, chatId, senderOpenId, threadId);
  }

  private async fetchOrigin(
    chatType: "p2p" | "group",
    chatId: string,
    senderOpenId: string,
  ): Promise<SessionOrigin | undefined> {
    const kind = feishuOriginKind(chatType);
    if (chatType === "p2p") {
      const userName = senderOpenId ? await this.fetchUserName(senderOpenId) : undefined;
      const title = userName ?? (await this.fetchChatName(chatId));
      if (title) return { channel: "feishu", kind: "dm", title, id: senderOpenId || chatId, chatId };
      return undefined;
    }
    const chatName = await this.fetchChatName(chatId);
    if (chatName) return { channel: "feishu", kind, title: chatName, id: chatId, chatId };
    return undefined;
  }

  private async fetchChatName(chatId: string): Promise<string | undefined> {
    try {
      const res: any = await this.client.request({
        method: "GET",
        url: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
      });
      const name = res?.data?.name ?? res?.name;
      return typeof name === "string" && name.trim() ? name.trim() : undefined;
    } catch (err) {
      this.deps.logger.log("chat.get origin failed", String(err));
      return undefined;
    }
  }

  private async fetchUserName(openId: string): Promise<string | undefined> {
    try {
      const res: any = await this.client.request({
        method: "GET",
        url: `/open-apis/contact/v3/users/${encodeURIComponent(openId)}`,
        params: { user_id_type: "open_id" },
      });
      const name = res?.data?.user?.name ?? res?.data?.name ?? res?.name;
      return typeof name === "string" && name.trim() ? name.trim() : undefined;
    } catch (err) {
      this.deps.logger.log("user.get origin failed", String(err));
      return undefined;
    }
  }

  private passesWhitelist(chatType: "p2p" | "group", openId: string, chatId: string): boolean {
    return passesWhitelist(chatType, openId, chatId, this.deps.config.whitelist);
  }

  async listChats(): Promise<Array<{ id: string; name: string; avatar?: string; description?: string }>> {
    try {
      const res: any = await this.client.request({
        method: "GET",
        url: "/open-apis/im/v1/chats",
        params: { page_size: 100 },
      });
      const items: any[] = res?.data?.items ?? [];
      const list = items
        .filter((c) => c && typeof c.chat_id === "string")
        .map((c) => ({
          id: c.chat_id,
          name: typeof c.name === "string" && c.name.trim() ? c.name.trim() : c.chat_id,
          avatar: typeof c.avatar === "string" ? c.avatar : undefined,
          description: typeof c.description === "string" ? c.description : undefined,
        }));
      for (const item of list) {
        if (!this.origins.has(item.id)) {
          this.origins.set(item.id, {
            channel: "feishu",
            kind: "group",
            title: item.name,
            id: item.id,
          });
        }
      }
      return list;
    } catch (err) {
      this.deps.logger.log("listChats failed", String(err));
      return [];
    }
  }

  async resolveEntity(id: string): Promise<{ name?: string; kind: "dm" | "group" } | undefined> {
    const trimmed = id.trim();
    if (!trimmed) return undefined;
    const cached = this.origins.get(trimmed);
    if (cached?.title) {
      return {
        name: cached.title,
        kind: cached.kind === "group" || cached.kind === "topic" ? "group" : "dm",
      };
    }
    if (trimmed.startsWith("oc_")) {
      const name = await this.fetchChatName(trimmed);
      if (name) {
        this.origins.set(trimmed, { channel: "feishu", kind: "group", title: name, id: trimmed });
        return { name, kind: "group" };
      }
      return { kind: "group" };
    }
    if (trimmed.startsWith("ou_")) {
      const name = await this.fetchUserName(trimmed);
      if (name) {
        this.origins.set(trimmed, { channel: "feishu", kind: "dm", title: name, id: trimmed });
        return { name, kind: "dm" };
      }
      return { kind: "dm" };
    }
    const chatName = await this.fetchChatName(trimmed);
    if (chatName) {
      this.origins.set(trimmed, { channel: "feishu", kind: "group", title: chatName, id: trimmed });
      return { name: chatName, kind: "group" };
    }
    const userName = await this.fetchUserName(trimmed);
    if (userName) {
      this.origins.set(trimmed, { channel: "feishu", kind: "dm", title: userName, id: trimmed });
      return { name: userName, kind: "dm" };
    }
    return undefined;
  }

  private recordBotSentMessage(messageId: string): void {
    if (!messageId || this.botSentMessages.has(messageId)) return;
    this.botSentMessages.add(messageId);
    this.botSentMessageOrder.push(messageId);
    if (this.botSentMessageOrder.length > RECENT_LIMIT) {
      const oldest = this.botSentMessageOrder.shift();
      if (oldest) this.botSentMessages.delete(oldest);
    }
  }

  private cacheMessage(messageId: string, item: any): void {
    if (!messageId || !item) return;
    if (!this.messageCache.has(messageId)) {
      this.messageCacheOrder.push(messageId);
      if (this.messageCacheOrder.length > RECENT_LIMIT) {
        const oldest = this.messageCacheOrder.shift();
        if (oldest) this.messageCache.delete(oldest);
      }
    }
    this.messageCache.set(messageId, item);
  }

  async fetchMessage(messageId: string): Promise<any | undefined> {
    const cached = this.messageCache.get(messageId);
    if (cached) return cached;
    // Cards default to a degraded summary the API may leave empty; ask for the
    // card JSON that was actually sent so quote/reply can show its text.
    let item = await this.requestMessage(messageId, {
      card_msg_content_type: "user_card_content",
      with_sender_name: true,
    });
    if (!item) item = await this.requestMessage(messageId);
    if (!item || item.deleted === true) return undefined;
    this.cacheMessage(messageId, item);
    return item;
  }

  private async requestMessage(
    messageId: string,
    params?: Record<string, string | boolean>,
  ): Promise<any | undefined> {
    try {
      const res: any = await this.client.im.v1.message.get({
        path: { message_id: messageId },
        ...(params ? { params } : {}),
      });
      return res?.data?.items?.[0];
    } catch (err) {
      this.deps.logger.log("fetchMessage failed", { messageId, params, err: String(err) });
      return undefined;
    }
  }

  private async resolveUserName(openId: string): Promise<string | undefined> {
    const cached = this.userNames.get(openId);
    if (cached) return cached;
    const name = await raceTimeout(this.fetchUserName(openId), ORIGIN_TIMEOUT_MS);
    if (name) this.userNames.set(openId, name);
    return name;
  }

  private async replyWhitelistDenied(
    messageId: string,
    chatType: "p2p" | "group",
    openId: string,
    chatId: string,
  ): Promise<void> {
    const id = chatType === "p2p" ? openId : chatId;
    let name: string | undefined;
    try {
      if (chatType === "p2p" && openId) {
        name = await raceTimeout(this.fetchUserName(openId), 1500);
      } else if (chatType === "group" && chatId) {
        name = await raceTimeout(this.fetchChatName(chatId), 1500);
      }
    } catch {
      /* ignore lookup failure */
    }
    const key = name
      ? (chatType === "p2p" ? "whitelist.denied.p2p.named" : "whitelist.denied.group.named")
      : (chatType === "p2p" ? "whitelist.denied.p2p" : "whitelist.denied.group");
    const text = this.t(key, { id, name: name ?? "" });
    try {
      const res: any = await this.replyMessage(messageId, "text", JSON.stringify({ text }), chatType === "group");
      const idStr: string | null = res?.data?.message_id ?? res?.message_id ?? null;
      if (idStr) this.recordBotSentMessage(idStr);
    } catch (err) {
      this.deps.logger.log("whitelist deny reply error", String(err));
    }
  }

  private async downloadImages(
    messageId: string,
    keys: ExtractedImageKey[],
  ): Promise<{ images: IncomingImage[]; failures: number }> {
    const images: IncomingImage[] = [];
    let failures = 0;
    if (!keys.length) return { images, failures };

    const maxImages = this.deps.config.maxImagesPerMessage ?? 4;
    const maxBytes = this.deps.config.maxImageBytes ?? 8 * 1024 * 1024;
    const allowed = new Set(this.deps.config.allowedImageMimeTypes ?? []);
    const seen = new Set<string>();

    for (const item of keys) {
      if (images.length >= maxImages) break;
      const key = item.key?.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      try {
        const image = await this.downloadOneImage(messageId, key, item.source, maxBytes, allowed);
        if (image) images.push(image);
        else failures += 1;
      } catch (err) {
        failures += 1;
        this.deps.logger.log("download image failed", { messageId, key, error: String(err) });
      }
    }
    return { images, failures };
  }

  private async downloadOneImage(
    messageId: string,
    fileKey: string,
    source: ExtractedImageKey["source"],
    maxBytes: number,
    allowed: Set<string>,
  ): Promise<IncomingImage | null> {
    const res: any = await this.client.im.v1.messageResource.get({
      path: { message_id: messageId, file_key: fileKey },
      params: { type: "image" },
    });
    const bytes = await readBinaryResponse(res, maxBytes);
    if (!bytes) return null;
    const mimeType = normalizeMime(res?.headers?.["content-type"] ?? res?.headers?.["Content-Type"]);
    if (!mimeType || (allowed.size > 0 && !allowed.has(mimeType))) return null;
    return {
      id: `${messageId}:${fileKey}`,
      mimeType,
      bytes,
      source,
    };
  }

  private seen(id: string): boolean {
    if (!id) return false;
    if (this.recent.has(id)) return true;
    this.recent.add(id);
    this.recentOrder.push(id);
    if (this.recentOrder.length > RECENT_LIMIT) {
      const old = this.recentOrder.shift()!;
      this.recent.delete(old);
    }
    return false;
  }

  private async handleCardAction(data: any): Promise<any> {
    this.deps.logger.log("card.action", data?.action);
    const value = data?.action?.value;
    const action = typeof value === "string" ? value : value?.action;
    const cardId: string | undefined =
      data?.context?.open_message_id ?? data?.open_message_id ?? undefined;
    if (action === CANCEL_ACTION && cardId) {
      const cb = this.cancels.get(cardId);
      if (cb) {
        this.cancels.delete(cardId);
        try {
          cb();
        } catch (err) {
          this.deps.logger.log("cancel callback error", String(err));
        }
        return { toast: { type: "info", content: this.t("cardAction.cancelled") } };
      }
    }
    if ((action === APPROVE_ACTION || action === DENY_ACTION) && cardId) {
      const resolve = this.approvals.get(cardId);
      if (resolve) {
        this.approvals.delete(cardId);
        resolve(action === APPROVE_ACTION);
        return {
          toast: {
            type: "info",
            content: this.t(action === APPROVE_ACTION ? "cardAction.approved" : "cardAction.denied"),
          },
        };
      }
    }
    if (action === QUESTION_ANSWER_ACTION && cardId) {
      const resolve = this.questions.get(cardId);
      if (resolve) {
        const question = typeof value?.question === "string" ? value.question : "";
        const label = typeof value?.label === "string" && value.label ? value.label : "已确认";
        const questionIndex = Number.isInteger(value?.questionIndex) ? Number(value.questionIndex) : 0;
        const questionCount = Number.isInteger(value?.questionCount) && value.questionCount > 0
          ? Number(value.questionCount)
          : 1;
        const multiSelect = value?.multiSelect === true;

        let collected = this.questionAnswers.get(cardId);
        if (!collected) {
          collected = new Map();
          this.questionAnswers.set(cardId, collected);
        }
        const entry: { question: string; selected: string[] } =
          collected.get(questionIndex) ?? { question, selected: [] };
        if (multiSelect) {
          const at = entry.selected.indexOf(label);
          if (at >= 0) entry.selected.splice(at, 1);
          else entry.selected.push(label);
        } else {
          entry.selected = [label];
        }
        collected.set(questionIndex, entry);

        const answeredCount = [...collected.values()].filter((row) => row.selected.length > 0).length;
        const operator = data?.operator?.name || data?.user_name || "Operator";

        // One question, one choice: the first tap is the answer. A card with
        // several questions or a multi-select only submits from its confirm button.
        if (!multiSelect && questionCount === 1) {
          const answers = [...collected.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, row]) => ({ question: row.question, selected: row.selected.join(", ") }));
          this.questions.delete(cardId);
          this.questionAnswers.delete(cardId);
          resolve({ selectedOption: answers[0]?.selected, answers });
          const summary = answers.map((row) => row.selected).join(", ");
          const answeredCard = buildQuestionAnsweredCard(
            this.t,
            answers.map((row) => row.question).filter(Boolean).join("\n") || question,
            summary,
            operator,
          );
          return {
            toast: { type: "info", content: this.t("cardAction.questionAnswered", { option: summary }) },
            card: JSON.parse(answeredCard),
          };
        }

        const picked = entry.selected.join(", ") || "—";
        return {
          toast: {
            type: "info",
            content: this.t("cardAction.questionPartial", { n: answeredCount, total: questionCount, option: picked }),
          },
        };
      }
    }
    if (action === QUESTION_CONFIRM_ACTION && cardId) {
      const resolve = this.questions.get(cardId);
      const collected = this.questionAnswers.get(cardId);
      if (resolve && collected && collected.size > 0) {
        const answers = [...collected.entries()]
          .sort((a, b) => a[0] - b[0])
          .filter(([, row]) => row.selected.length > 0)
          .map(([, row]) => ({ question: row.question, selected: row.selected.join(", ") }));
        if (answers.length > 0) {
          this.questions.delete(cardId);
          this.questionAnswers.delete(cardId);
          resolve({ selectedOption: answers[0]?.selected, answers });
          const operator = data?.operator?.name || data?.user_name || "Operator";
          const summary = answers.map((row) => row.selected).join(", ");
          const answeredCard = buildQuestionAnsweredCard(
            this.t,
            answers.map((row) => row.question).filter(Boolean).join("\n"),
            summary,
            operator,
          );
          return {
            toast: { type: "info", content: this.t("cardAction.questionAnswered", { option: summary }) },
            card: JSON.parse(answeredCard),
          };
        }
      }
      if (resolve) {
        return { toast: { type: "info", content: this.t("cardAction.questionEmpty") } };
      }
    }
    return { toast: { type: "info", content: this.t("cardAction.toast") } };
  }

  async createCard(
    target: ReplyTarget,
    status: string,
    subtitle?: string,
    cancel?: () => void,
  ): Promise<string | null> {
    const content = buildCard(this.t, "processing", "", status, subtitle, Boolean(cancel));
    try {
      const res: any = await this.replyMessage(target.messageId, "interactive", content, !target.threadId);
      const cardId: string | null = res?.data?.message_id ?? res?.message_id ?? null;
      if (cardId) {
        this.recordBotSentMessage(cardId);
        if (cancel) this.cancels.set(cardId, cancel);
      }
      return cardId;
    } catch (err) {
      this.deps.logger.log("createCard error", String(err));
      return null;
    }
  }

  async updateCard(
    cardId: string,
    phase: ReplyPhase,
    markdown: string,
    status: string,
    subtitle?: string,
    cancelable?: boolean,
    blocks?: RichBlock[],
  ): Promise<void> {
    const content = buildCard(this.t, phase, markdown, status, subtitle, cancelable, blocks);
    await this.patchCard(cardId, content, "updateCard error");
  }

  /**
   * Patch a card; when Feishu rejects it for too many tables (230099/11310),
   * retry once with every table degraded to fenced text so the reply still lands.
   */
  private async patchCard(cardId: string, content: string, label: string): Promise<void> {
    try {
      await this.client.im.v1.message.patch({
        path: { message_id: cardId },
        data: { content },
      });
    } catch (err) {
      const degraded = degradeCardTables(content);
      if (degraded !== content && isTableLimitError(err)) {
        try {
          await this.client.im.v1.message.patch({
            path: { message_id: cardId },
            data: { content: degraded },
          });
          this.deps.logger.log(label, "tables degraded to text after 11310", String(err));
          return;
        } catch (err2) {
          this.deps.logger.log(label, String(err2));
          return;
        }
      }
      this.deps.logger.log(label, String(err));
    }
  }

  /** Patch the live card in place, then react on the user's original message. */
  async finishCard(
    cardId: string,
    target: ReplyTarget,
    phase: ReplyPhase,
    markdown: string,
    blocks?: RichBlock[],
    meta?: ReplyFinishMeta,
  ): Promise<void> {
    this.cancels.delete(cardId);
    const { content } = this.finishContent(phase, markdown, blocks, meta, target);
    await this.patchCard(cardId, content, "finishCard error");
    await this.reactDone(target.messageId);
  }

  async sendCard(
    target: ReplyTarget,
    phase: ReplyPhase,
    markdown: string,
    blocks?: RichBlock[],
    meta?: ReplyFinishMeta,
  ): Promise<void> {
    const { content } = this.finishContent(phase, markdown, blocks, meta, target);
    try {
      const res: any = await this.replyMessage(target.messageId, "interactive", content, !target.threadId);
      const cardId: string | null = res?.data?.message_id ?? res?.message_id ?? null;
      if (cardId) {
        this.recordBotSentMessage(cardId);
      }
      await this.reactDone(target.messageId);
    } catch (err) {
      const degraded = degradeCardTables(content);
      if (degraded !== content && isTableLimitError(err)) {
        try {
          const res: any = await this.replyMessage(target.messageId, "interactive", degraded, !target.threadId);
          const cardId: string | null = res?.data?.message_id ?? res?.message_id ?? null;
          if (cardId) {
            this.recordBotSentMessage(cardId);
          }
          await this.reactDone(target.messageId);
          this.deps.logger.log("sendCard error", "tables degraded to text after 11310", String(err));
          return;
        } catch (err2) {
          this.deps.logger.log("sendCard error", String(err2));
          return;
        }
      }
      this.deps.logger.log("sendCard error", String(err));
    }
  }

  private finishContent(
    phase: ReplyPhase,
    markdown: string,
    blocks?: RichBlock[],
    meta?: ReplyFinishMeta,
    target?: ReplyTarget,
  ): { content: string; downloadUrl?: string } {
    let downloadUrl: string | undefined;
    const appId = target?.app || this.deps?.app?.id || "";
    const enableDownload = target?.chatId && appId ? boundEnableDownload(this.deps.config, appId, target.chatId) : false;
    if (enableDownload && phase === "done") {
      const baseUrl = this.deps.config.publicBaseUrl?.trim() || "http://127.0.0.1:8789";
      const ttlHours =
        typeof this.deps.config.downloadTokenTtlHours === "number" && this.deps.config.downloadTokenTtlHours > 0
          ? this.deps.config.downloadTokenTtlHours
          : 24;
      const expires = Date.now() + ttlHours * 3600 * 1000;
      const threshold = this.deps.config.downloadMinChars ?? 200;
      if (markdown.trim().length >= threshold && target?.messageId) {
        const safeId = target.messageId.replace(/[^a-zA-Z0-9_-]/g, "_");
        try {
          const dir = join(circleStateRoot(), "downloads");
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, `${safeId}.md`), markdown, "utf8");
          downloadUrl = buildDownloadUrl(baseUrl, {
            type: "reply",
            id: safeId,
            expires,
            chatId: target?.chatId,
            messageId: target?.messageId,
            appId,
          });
        } catch (err) {
          this.deps.logger.log("failed to save reply download", String(err));
        }
      }

      const oauthAppId = this.deps.config.downloadOauthAppId?.trim() || this.deps.app.appId;
      if (this.deps.config.downloadAuthMode === "feishu_oauth" && oauthAppId && downloadUrl) {
        try {
          const u = new URL(downloadUrl);
          const stateParams: Record<string, string> = {};
          for (const [k, v] of u.searchParams.entries()) {
            stateParams[k] = v;
          }
          const state = encodeOAuthState(stateParams);
          const redirectUri = `${baseUrl.replace(/\/+$/, "")}/api/download`;
          const domain = this.deps.app.domain === "lark" ? "lark" : "feishu";
          downloadUrl = buildFeishuOAuthAuthorizeUrl({
            domain,
            appId: oauthAppId,
            redirectUri,
            state,
          });
        } catch {
          // fallback to direct downloadUrl
        }
      }
    }

    return {
      content: buildCard(this.t, phase, markdown, "", meta?.subtitle, false, blocks, meta?.contextNote, downloadUrl),
      downloadUrl,
    };
  }

  async requestQuestion(target: ReplyTarget, params: AskQuestionParams, signal?: AbortSignal): Promise<AskQuestionResult> {
    const content = buildQuestionCard(this.t, params.questions);
    try {
      const res: any = await this.replyMessage(target.messageId, "interactive", content, !target.threadId);
      const cardId: string | null = res?.data?.message_id ?? res?.message_id ?? null;
      if (!cardId) return { cancelled: true, reason: "Failed to create question card" };
      this.recordBotSentMessage(cardId);
      const pending = new Promise<AskQuestionResult>((resolve) => {
        this.questions.set(cardId, resolve);
      });
      const onAbort = () => {
        const resolve = this.questions.get(cardId);
        if (!resolve) return;
        this.questions.delete(cardId);
        this.questionAnswers.delete(cardId);
        resolve({ cancelled: true, reason: "Question timeout" });
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        return await pending;
      } finally {
        signal?.removeEventListener("abort", onAbort);
        // The runner races this against its own timeout. Once it stops
        // waiting, a late tap must not resolve into a turn that moved on.
        this.questions.delete(cardId);
        this.questionAnswers.delete(cardId);
      }
    } catch (err) {
      this.deps.logger.log("requestQuestion error", String(err));
      return { cancelled: true, reason: String(err) };
    }
  }

  async requestApproval(target: ReplyTarget, toolName: string, args: unknown, signal?: AbortSignal): Promise<boolean> {
    const content = buildApprovalCard(this.t, toolName, args);
    try {
      const res: any = await this.replyMessage(target.messageId, "interactive", content, !target.threadId);
      const cardId: string | null = res?.data?.message_id ?? res?.message_id ?? null;
      if (!cardId) return false;
      this.recordBotSentMessage(cardId);
      const pending = new Promise<boolean>((resolve) => {
        this.approvals.set(cardId, resolve);
      });
      const onAbort = () => {
        const resolve = this.approvals.get(cardId);
        if (!resolve) return;
        this.approvals.delete(cardId);
        resolve(false);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        return await pending;
      } finally {
        signal?.removeEventListener("abort", onAbort);
        this.approvals.delete(cardId);
      }
    } catch (err) {
      this.deps.logger.log("requestApproval error", String(err));
      return false;
    }
  }

  /**
   * Reply to a message, opening a topic when `thread` is set and the chat is a
   * plain group. A message already inside a topic stays there either way, so the
   * flag is omitted for those and for private chats.
   *
   * The first reply to a message records the topic root it created; later replies
   * to that same message (the live card, then an approval or question card) target
   * that root, so they join the topic instead of each opening another one.
   */
  private async replyMessage(
    messageId: string,
    msgType: string,
    content: string,
    thread: boolean,
  ): Promise<any> {
    const root = thread ? this.replyThreads.get(messageId) : undefined;
    const inThread = thread && this.deps.config.replyStyle === "thread";
    const res: any = await this.client.im.v1.message.reply({
      path: { message_id: root ?? messageId },
      data: {
        content,
        msg_type: msgType,
        ...(inThread && !root ? { reply_in_thread: true } : {}),
      },
    });
    if (inThread && !root) {
      // The reply's own message id is the topic root; later cards reply to it.
      // thread_id (omt_…) only addresses the thread container, not a message.
      const created = res?.data?.message_id;
      if (typeof created === "string" && created.trim()) this.rememberReplyThread(messageId, created.trim());
    }
    return res;
  }

  private rememberReplyThread(messageId: string, root: string): void {
    if (this.replyThreads.has(messageId)) return;
    this.replyThreads.set(messageId, root);
    this.replyThreadOrder.push(messageId);
    if (this.replyThreadOrder.length > RECENT_LIMIT) {
      const oldest = this.replyThreadOrder.shift();
      if (oldest) this.replyThreads.delete(oldest);
    }
  }

  private async reactDone(messageId: string): Promise<void> {
    const emoji = this.deps.config.doneEmoji;
    if (emoji) await this.react(messageId, emoji);
  }

  /** Mark the original user message before a stopped turn resumes. */
  async reactResume(messageId: string): Promise<void> {
    const emoji = this.deps.config.resumeEmoji;
    if (emoji) await this.react(messageId, emoji);
  }

  /** Confirm a card created earlier can still be patched. */
  async cardExists(cardId: string): Promise<boolean> {
    const item = await this.fetchMessage(cardId);
    return Boolean(item);
  }

  private async react(messageId: string, emoji: string): Promise<void> {
    try {
      await this.client.im.v1.messageReaction.create({
        path: { message_id: messageId },
        data: { reaction_type: { emoji_type: emoji } },
      });
    } catch (err) {
      this.deps.logger.log("react error", String(err));
    }
  }

  private async resolveBotOpenId(): Promise<void> {
    try {
      const res: any = await this.client.request({ method: "GET", url: "/open-apis/bot/v3/info" });
      this.botOpenId = res?.bot?.open_id ?? res?.data?.bot?.open_id ?? null;
    } catch (err) {
      this.deps.logger.log("resolveBotOpenId failed", String(err));
      this.botOpenId = null;
    }
  }
}

function raceTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

async function readBinaryResponse(res: any, maxBytes: number): Promise<Uint8Array | null> {
  if (!res) return null;
  if (typeof res.getReadableStream === "function") {
    const stream = res.getReadableStream();
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === "string"
          ? Buffer.from(chunk)
          : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) return null;
      chunks.push(buf);
    }
    if (!chunks.length) return null;
    return new Uint8Array(Buffer.concat(chunks));
  }
  if (res instanceof Uint8Array) {
    if (res.byteLength === 0 || res.byteLength > maxBytes) return null;
    return res;
  }
  if (Buffer.isBuffer(res)) {
    if (res.byteLength === 0 || res.byteLength > maxBytes) return null;
    return new Uint8Array(res);
  }
  return null;
}

function normalizeMime(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const mime = raw.split(";")[0]!.trim().toLowerCase();
  if (!mime) return undefined;
  if (mime === "image/jpg") return "image/jpeg";
  return mime;
}
