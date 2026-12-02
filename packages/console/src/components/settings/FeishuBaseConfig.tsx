import { MessageSquare, ShieldCheck, Smile } from "lucide-react";
import { FeishuEmojiPicker } from "@/components/FeishuEmojiPicker";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { FeishuWhitelistPicker } from "./FeishuWhitelistPicker";

interface FeishuBaseConfigProps {
  groupPolicy: string;
  replyStyle: string;
  reactEmoji: string;
  resumeEmoji: string;
  doneEmoji: string;
  whitelistP2p: string[];
  whitelistGroup: string[];
  onPatch: (key: string, value: any) => void;
}

export function FeishuBaseConfig({
  groupPolicy,
  replyStyle,
  reactEmoji,
  resumeEmoji,
  doneEmoji,
  whitelistP2p,
  whitelistGroup,
  onPatch,
}: FeishuBaseConfigProps) {
  return (
    <div className="space-y-6">
      {/* Top 2 Cards: Group Policy & Emoji in Responsive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Group Policy Card */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-3 shadow-xs">
          <div className="flex items-center gap-2 border-b border-border/50 pb-2.5">
            <MessageSquare className="size-4 text-emerald-400" />
            <h4 className="text-sm font-semibold text-foreground">群消息响应策略</h4>
          </div>
          <div className="space-y-2">
            <Label htmlFor="group-policy">群内触发模式</Label>
            <NativeSelect
              id="group-policy"
              value={groupPolicy}
              onChange={(e) => onPatch("groupPolicy", e.target.value)}
              className="h-8 text-xs w-full"
            >
              <option value="mention">仅当 @ 机器人时回复 (推荐 · 避免干扰群聊日常发言)</option>
              <option value="all">响应全部群消息 (全量监听模式)</option>
            </NativeSelect>
            <p className="text-[11px] text-muted">
              推荐选择「仅 @ 时回复」，确保机器人在群聊中只在被显式召唤时才触发推理任务。
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="reply-style">群回复方式</Label>
            <NativeSelect
              id="reply-style"
              value={replyStyle}
              onChange={(e) => onPatch("replyStyle", e.target.value)}
              className="h-8 text-xs w-full"
            >
              <option value="thread">话题回复 (推荐 · 回复收进话题，不刷屏群聊)</option>
              <option value="quote">引用回复 (回复直接出现在群聊时间线)</option>
            </NativeSelect>
            <p className="text-[11px] text-muted">
              话题回复会为每条触发消息开一个话题，后续追问都留在该话题里；已经在话题中的消息始终在原话题内回复。私聊不受影响。
            </p>
          </div>
        </div>

        {/* Emoji Feedback Card */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-3 shadow-xs">
          <div className="flex items-center gap-2 border-b border-border/50 pb-2.5">
            <Smile className="size-4 text-emerald-400" />
            <h4 className="text-sm font-semibold text-foreground">消息交互表情 (Reactions)</h4>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>收到消息时表情 (React emoji)</Label>
              <FeishuEmojiPicker
                value={reactEmoji}
                onChange={(v) => onPatch("reactEmoji", v)}
              />
              <p className="text-[11px] text-muted">
                机器人收到提问并开始处理时点在用户消息上的表情；留空表示不点表情。
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>恢复回复时表情 (Resume emoji)</Label>
              <FeishuEmojiPicker
                value={resumeEmoji}
                onChange={(v) => onPatch("resumeEmoji", v)}
              />
              <p className="text-[11px] text-muted">
                服务重启后继续未完成回复时点在原消息上的表情；默认 OnIt，留空表示不点。
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>任务完成时表情 (Done emoji)</Label>
              <FeishuEmojiPicker
                value={doneEmoji}
                onChange={(v) => onPatch("doneEmoji", v)}
              />
              <p className="text-[11px] text-muted">
                回复完全生成结束时点在用户消息上的表情；默认 DONE。
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Whitelist Security Card - Full Width */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex items-center gap-2 border-b border-border/50 pb-2.5">
          <ShieldCheck className="size-4 text-emerald-400" />
          <h4 className="text-sm font-semibold text-foreground">访问安全白名单 (Whitelist)</h4>
        </div>
        <p className="text-xs text-muted leading-relaxed">
          限制允许与机器人交互的飞书用户与群聊。白名单对所有配置的飞书机器人全局生效；留空则表示不设限。
        </p>

        <div className="grid gap-5 md:grid-cols-2">
          <FeishuWhitelistPicker
            kind="p2p"
            label="私聊白名单 (P2P Whitelist)"
            value={whitelistP2p}
            onChange={(next) => onPatch("whitelistP2p", next)}
            placeholder="选择已知联系人或输入 open_id (ou_...)"
            helpText="空 = 允许所有人发起私聊；填入后仅名单内用户可与机器人对话。"
            aria-label="私聊白名单"
          />

          <FeishuWhitelistPicker
            kind="group"
            label="群聊白名单 (Group Whitelist)"
            value={whitelistGroup}
            onChange={(next) => onPatch("whitelistGroup", next)}
            placeholder="选择机器人已加入群聊或输入 chat_id (oc_...)"
            helpText="空 = 允许加入的所有群交互；填入后仅名单内群聊响应。"
            aria-label="群聊白名单"
          />
        </div>
      </div>
    </div>
  );
}
