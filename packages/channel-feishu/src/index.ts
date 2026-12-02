import { type ChannelPlugin } from "@circle/channel-core";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FeishuChannel } from "./channel.ts";
import { configApi, describeConfig, isConfigured } from "./config.ts";
import type { FeishuConfig } from "./types.ts";

const I18N_DIR = join(dirname(fileURLToPath(import.meta.url)), "i18n");

export function createFeishuPlugin(): ChannelPlugin<FeishuConfig> {
  return {
    name: "feishu",
    i18nDir: I18N_DIR,
    config: configApi,
    isConfigured,
    describeConfig,
    createChannel: (deps) => new FeishuChannel(deps),
  };
}

export { FeishuChannel } from "./channel.ts";
export { appReady, bindingChatIds, boundBinding, boundFallbackModels, boundModel, boundProfileDir, boundSystemPrompt, boundToolsPolicy, boundWorkspace, configApi, defaultFeishuBindingProfileDir, describeConfig, isConfigured, sanitizeBindingName } from "./config.ts";
export { migrateLegacySessionKeys } from "./sessions.ts";
export type { FeishuAppConfig, FeishuBinding, FeishuConfig, FeishuDomain } from "./types.ts";
export { FEISHU_APP_LOCAL_ID, FEISHU_DEFAULT_APP_ID } from "./types.ts";
export type { FeishuConnectionState, FeishuHealthStatus } from "./bridge.ts";
export type { FeishuChatSummary, FeishuEntityResolved } from "./channel.ts";
export { buildQuestionCard, buildQuestionAnsweredCard, QUESTION_ANSWER_ACTION } from "./card.ts";

export { extractInbound, extractPostParts, flattenPost } from "./inbound.ts";
