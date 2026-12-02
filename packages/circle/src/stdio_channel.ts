import type { Channel, IncomingMessage, Reply, ReplyFinishMeta, ReplyPhase, ReplyState, ReplyTarget, RichBlock } from "@circle/channel-core";

export const STDIO_CHAT_ID = "stdio";

export type StreamEvent = {
  messageId: string;
  type: "delta" | "finish";
  markdown: string;
  phase?: ReplyPhase;
};

export type StreamListener = (event: StreamEvent) => void;

export class StdioChannel implements Channel {
  readonly name = "stdio";
  private running = false;
  private handler: ((msg: IncomingMessage, target: ReplyTarget) => void) | null = null;
  private waiters = new Map<string, (text: string) => void>();
  private streamListeners = new Set<StreamListener>();
  private lastText = "";
  /** messageId → abort for the in-flight turn (from Runner.createReply). */
  private cancels = new Map<string, () => void>();
  /** Cancel arrived before createReply; fire as soon as the turn opens. */
  private pendingCancel = new Set<string>();
  private lastPromptId: string | null = null;

  get isRunning(): boolean {
    return this.running;
  }

  onStream(listener: StreamListener): () => void {
    this.streamListeners.add(listener);
    return () => this.streamListeners.delete(listener);
  }

  private broadcastStream(event: StreamEvent): void {
    for (const listener of this.streamListeners) {
      try {
        listener(event);
      } catch {
        /* ignore listener error */
      }
    }
  }

  onMessage(cb: (msg: IncomingMessage, target: ReplyTarget) => void): void {
    this.handler = cb;
  }

  async start(): Promise<void> {
    this.running = true;
  }

  stop(): void {
    this.running = false;
    for (const cb of this.cancels.values()) {
      try {
        cb();
      } catch {
        /* ignore */
      }
    }
    this.cancels.clear();
    this.pendingCancel.clear();
    this.streamListeners.clear();
    for (const resolve of this.waiters.values()) resolve("");
    this.waiters.clear();
  }

  async createReply(target: ReplyTarget, cancel?: () => void): Promise<Reply> {
    const id = target.messageId;
    if (cancel) {
      if (this.pendingCancel.has(id)) {
        this.pendingCancel.delete(id);
        queueMicrotask(() => cancel());
      } else {
        this.cancels.set(id, cancel);
      }
    }
    const self = this;
    return {
      async render(state: ReplyState): Promise<void> {
        if (state.markdown) {
          self.lastText = state.markdown;
          self.broadcastStream({ messageId: id, type: "delta", markdown: state.markdown });
        }
      },
      async finish(phase: ReplyPhase, markdown: string, _blocks?: RichBlock[], _meta?: ReplyFinishMeta): Promise<void> {
        self.cancels.delete(id);
        self.pendingCancel.delete(id);
        self.lastText = markdown;
        self.broadcastStream({ messageId: id, type: "finish", markdown, phase });
        const resolve = self.waiters.get(id);
        self.waiters.delete(id);
        resolve?.(markdown);
      },
    };
  }

  /**
   * Abort the in-flight stdio turn (Console stop / CLI SIGINT).
   * `messageId` defaults to the latest `prompt()`.
   */
  cancel(messageId?: string): boolean {
    const id = messageId || this.lastPromptId;
    if (!id) return false;
    const cb = this.cancels.get(id);
    if (cb) {
      this.cancels.delete(id);
      try {
        cb();
      } catch {
        /* ignore */
      }
      return true;
    }
    if (this.waiters.has(id)) {
      this.pendingCancel.add(id);
      return true;
    }
    return false;
  }

  prompt(text: string): Promise<string> {
    if (!this.handler) {
      return Promise.reject(new Error("stdio has no runner; gateway is not ready"));
    }
    return new Promise((resolve) => {
      const msg: IncomingMessage = {
        messageId: `stdio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        chatId: STDIO_CHAT_ID,
        chatType: "p2p",
        senderOpenId: "operator",
        text,
        mentionedBot: true,
        from: { channel: "stdio", kind: "stdio", title: "Chat" },
      };
      this.waiters.set(msg.messageId, resolve);
      this.lastPromptId = msg.messageId;
      const target: ReplyTarget = { chatId: STDIO_CHAT_ID, messageId: msg.messageId };
      this.handler?.(msg, target);
    });
  }

  /**
   * Wait for a turn enqueued by another Client (Console prompting a Session
   * that is not the stdio endpoint). Register before enqueueing so the turn
   * cannot finish before the waiter exists.
   */
  awaitTurn(messageId: string): Promise<string> {
    this.lastPromptId = messageId;
    return new Promise((resolve) => {
      this.waiters.set(messageId, resolve);
    });
  }

  /** Drop a waiter whose turn was never enqueued. */
  releaseTurn(messageId: string): void {
    this.waiters.delete(messageId);
  }

  takeText(): string {
    return this.lastText;
  }
}
