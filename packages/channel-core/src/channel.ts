import type { IncomingMessage, ReplyPhase, ReplyState, ReplyTarget, RichBlock } from "./types.ts";

/** Optional finish extras. Channels ignore fields they do not use. */
export interface ReplyFinishMeta {
  /** Relative history archive path, e.g. `.circle/cases/issue-123.md`. */
  caseId?: string;
  /** Absolute workspace cwd. */
  workspacePath?: string;
  /** Subtitle to persist on the finished card (e.g. mode badge + clock). */
  subtitle?: string;
  /** One-line note when another app's final reply was used as background. */
  contextNote?: string;
}

export interface AskQuestionOption {
  label: string;
  description?: string;
}

export interface AskQuestionItem {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: AskQuestionOption[];
}

export interface AskQuestionParams {
  questions: AskQuestionItem[];
}

export interface AskQuestionResult {
  cancelled?: boolean;
  answers?: Array<{
    question: string;
    selected: string;
  }>;
  selectedOption?: string;
  reason?: string;
}

/** One outbound reply handle (Feishu card, Slack message edit, …). */
export interface Reply {
  render(state: ReplyState): Promise<void>;
  /** `blocks` is a one-shot finish payload (not streamed). Channels ignore unknown types. */
  finish(phase: ReplyPhase, markdown: string, blocks?: RichBlock[], meta?: ReplyFinishMeta): Promise<void>;
  /** Stable handle for resuming this delivery after a process restart. */
  deliveryHandle?(): string | undefined;
}

/**
 * IM channel boundary. Owns transport I/O; the runner never imports a vendor SDK.
 */
export interface Channel {
  readonly name: string;
  readonly isRunning: boolean;
  start(): Promise<void>;
  stop(): void;
  onMessage(cb: (msg: IncomingMessage, target: ReplyTarget) => void): void;
  /**
   * Open a reply handle. When `cancel` is provided the channel may expose a
   * user-facing "cancel" affordance (e.g. a card button) that invokes it to
   * abort the in-flight turn.
   */
  createReply(target: ReplyTarget, cancel?: () => void): Promise<Reply>;
  /**
   * Reattach to a delivery handle created before the process stopped.
   * Return null when the handle can no longer be updated.
   */
  resumeReply?(target: ReplyTarget, handle: string, cancel?: () => void): Promise<Reply | null>;
  /**
   * Ask the Operator to allow a mutating tool. Optional: missing means allow.
   * Used on Feishu DM. stdio Channel omits this.
   */
  requestApproval?(target: ReplyTarget, toolName: string, args: unknown, signal?: AbortSignal): Promise<boolean>;
  /**
   * Ask the Operator structured diagnostic questions via interactive cards.
   * Feishu renders interactive option buttons; resolves when clicked or timed out.
   */
  requestQuestion?(target: ReplyTarget, params: AskQuestionParams, signal?: AbortSignal): Promise<AskQuestionResult>;
}
