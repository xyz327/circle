import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { mkdirSync } from "node:fs";
import { circleStateRoot } from "@circle/channel-core";
import { configApi, FEISHU_DEFAULT_APP_ID } from "@circle/channel-feishu";
import { homeWorkspace } from "./paths.ts";

function prompt(rl: ReturnType<typeof createInterface>, label: string, fallback: string): Promise<string> {
  const suffix = fallback ? ` [${fallback}]` : "";
  return rl.question(`${label}${suffix}: `).then((v) => v.trim() || fallback);
}

export async function runSetup(): Promise<void> {
  mkdirSync(circleStateRoot(), { recursive: true });
  mkdirSync(homeWorkspace(), { recursive: true });

  const current = configApi.load(homeWorkspace());
  const rl = createInterface({ input, output });
  try {
    const existing = current.apps.find((app) => app.id === FEISHU_DEFAULT_APP_ID);
    const appId = await prompt(rl, "飞书 App ID", existing?.appId ?? "");
    const appSecret = await prompt(rl, "飞书 App Secret", existing?.appSecret ?? "");
    const domainRaw = await prompt(rl, "域名 feishu 或 lark", existing?.domain || "feishu");
    const domain = domainRaw === "lark" ? ("lark" as const) : ("feishu" as const);
    if (!appId || !appSecret) {
      throw new Error("appId 和 appSecret 都不能为空");
    }
    const nextApp = {
      id: FEISHU_DEFAULT_APP_ID,
      name: existing?.name || "Feishu",
      appId,
      appSecret,
      domain,
      enabled: true,
    };
    const clash = current.apps.find((app) => app.id !== nextApp.id && app.appId === appId);
    if (clash) throw new Error(`App ID 已被 ${clash.name} 使用`);
    const apps = [nextApp, ...current.apps.filter((app) => app.id !== FEISHU_DEFAULT_APP_ID)];
    configApi.save(configApi.globalPath, { ...current, apps });
    console.log(`已写入 ${configApi.globalPath}`);
    console.log(`Home workspace: ${homeWorkspace()}（把要改的仓放这里）`);
    console.log(`
飞书开放平台还需要（自建应用）：
  1. 开通机器人，权限：im:message、im:message:send_as_bot、im:message.reaction:write
  2. 事件订阅选「使用长连接接收事件」（不要填公网 webhook）
  3. 订阅 im.message.receive_v1
然后重新运行 circle gateway。
环境变量 FEISHU_APP_ID / FEISHU_APP_SECRET 也可以覆盖文件。`);
  } finally {
    rl.close();
  }
}
