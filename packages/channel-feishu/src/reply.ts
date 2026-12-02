import type { Reply, ReplyFinishMeta, ReplyPhase, ReplyState, ReplyTarget, RichBlock } from "@circle/channel-core";

export interface FeishuCardClient {
  /** Create the live card. When `cancel` is set, adds a Cancel button wired to it. */
  createCard(
    target: ReplyTarget,
    status: string,
    subtitle?: string,
    cancel?: () => void,
  ): Promise<string | null>;
  updateCard(
    cardId: string,
    phase: ReplyPhase,
    markdown: string,
    status: string,
    subtitle?: string,
    cancelable?: boolean,
    blocks?: RichBlock[],
  ): Promise<void>;
  /**
   * Patch the live card to terminal content (drops cancel) and react on the
   * user's original message when `doneEmoji` is configured.
   */
  finishCard(
    cardId: string,
    target: ReplyTarget,
    phase: ReplyPhase,
    markdown: string,
    blocks?: RichBlock[],
    meta?: ReplyFinishMeta,
  ): Promise<void>;
  sendCard(
    target: ReplyTarget,
    phase: ReplyPhase,
    markdown: string,
    blocks?: RichBlock[],
    meta?: ReplyFinishMeta,
  ): Promise<void>;
}

/**
 * Live interactive-card reply. First render/finish creates the card; later calls patch it.
 */
export class FeishuReply implements Reply {
  private cardId: string | null = null;
  private opened = false;
  private client: FeishuCardClient;
  private target: ReplyTarget;
  private cancel?: () => void;

  constructor(client: FeishuCardClient, target: ReplyTarget, cancel?: () => void, cardId?: string) {
    this.client = client;
    this.target = target;
    this.cancel = cancel;
    if (cardId) {
      this.cardId = cardId;
      this.opened = true;
    }
  }

  static resume(client: FeishuCardClient, target: ReplyTarget, cardId: string, cancel?: () => void): FeishuReply {
    return new FeishuReply(client, target, cancel, cardId);
  }

  deliveryHandle(): string | undefined {
    return this.cardId ?? undefined;
  }

  async render(state: ReplyState): Promise<void> {
    const cancelable = Boolean(this.cancel);
    if (!this.opened) {
      this.opened = true;
      this.cardId = await this.client.createCard(
        this.target,
        state.status,
        state.subtitle,
        this.cancel,
      );
      // createCard already paints processing+status; patch if body already has content
      if (this.cardId && state.markdown) {
        await this.client.updateCard(
          this.cardId,
          state.phase,
          state.markdown,
          state.status,
          state.subtitle,
          cancelable,
        );
      }
      return;
    }
    if (this.cardId) {
      await this.client.updateCard(
        this.cardId,
        state.phase,
        state.markdown,
        state.status,
        state.subtitle,
        cancelable,
      );
    }
  }

  async finish(phase: ReplyPhase, markdown: string, blocks?: RichBlock[], meta?: ReplyFinishMeta): Promise<void> {
    if (!this.opened) {
      this.opened = true;
      // No live card was shown — just send the final message.
      await this.client.sendCard(this.target, phase, markdown, blocks, meta);
      return;
    }
    if (this.cardId) {
      await this.client.finishCard(this.cardId, this.target, phase, markdown, blocks, meta);
      return;
    }
    await this.client.sendCard(this.target, phase, markdown, blocks, meta);
  }
}
