# 系统内置运维 Agent（不依赖 OpenClaw）

## 定位

微信 ClawBot 只是「老板 ↔ 系统内置运维 Agent」的沟通通道。Agent 运行在现有商城 Node 后端里，不额外起进程、不依赖 OpenClaw；它复用后台「AI 与比价」的 OpenAI 兼容模型，通过 function calling 调用系统内部工具。

## 对话

- 管理员在后台「Bot 助理 → 微信 ClawBot 扫码绑定」扫码后，微信单聊消息 → 内置 Agent。
- 固定关键词/指令（今日日报、库存预警、订单、活动、服务器状态、安全巡检等）仍走确定性逻辑。
- 未命中固定意图的自然语言进入 Agent（例如「有什么需要我处理的？」「最近哪里有问题？」「把今天情况和服务器一起说一下」）。
- 纯文字回答最长约 1800 字；支持 30 分钟内的短对话上下文（每管理员最多 8 条历史消息）。
- Agent 思考期间，微信 ClawBot 会显示“对方正在输入…”（iLink getconfig → sendtyping 1，每 5 秒续发，回复前 sendtyping 2）；输入状态失败不会影响正常回复。
- 工具调用记录写入 `audit_log`（action=`bot_agent_tool`）；最终回答写入 `bot_agent_chat`。

## 工具（只读，权限边界固定）

| 工具 | 作用 |
|---|---|
| `get_business_overview` | 今日/昨日经营概览、近 7 天销售趋势、低库存、经营洞察 |
| `get_daily_report` | 完整经营日报文本 |
| `get_orders` | 今日成交、待支付、最近 10 笔订单摘要（不含收件人隐私） |
| `get_inventory` | 库存概览、低库存/售罄清单，以及 `allPublished` 全部已上架商品库存清单（回答“所有商品库存”时用） |
| `get_activities` | 活动列表、状态与参与数据 |
| `get_server_status` | 看门狗状态、内存/RSS/磁盘/事件循环/数据库/5xx 与异常 |
| `get_security_report` | 最近一次安全巡检报告 |
| `run_security_audit` | 立即执行快速安全巡检（不含 npm audit 深度检查） |
| `list_alerts` | 当前未处理告警 |
| `resolve_alert` | 将指定编号告警标记为已处理（需老板明确要求） |
| `fix_security_issues` | 受控安全修复：为仍使用默认口令的管理员生成新强密码、收紧 `.env` 权限、重新快速巡检；仅在老板明确要求时调用，结果返回新密码 |

另外，老板在微信里直接发「**修复安全巡检**」会走确定性安全修复入口（不依赖模型判断），完成后把新密码和最新评分回复到微信；只对已绑定管理员生效。

Agent **没有**任意 shell、SQL 或文件系统通配权限；安全修复工具只执行预定义的有限操作（默认口令重置、`.env` ACL/0600、重新巡检）。上架、调价、开关活动仍需老板发送固定指令（`调价 商品名 到 99`、`暂停活动 名称` 等），由 `handleBotMessage` 做权限校验与审计。

## 主动通知（看门狗/安全告警）

`notifyOwner` 现在优先尝试 `wechat_clawbot`：

1. 读取已扫码绑定的账号 `wechat_clawbot_account` 的 `userId`；
2. 通过 iLink `POST ilink/bot/sendmessage` 主动发送 `【标题】\n内容`；
3. 发送成功记录到 `notifications`（channel=`wechat_clawbot`）；
4. 未连接 ClawBot 或发送失败才回退企业微信/Webhook（保持原有逻辑）。

看门狗原有的告警/升级/恢复通知、冷却去重全部沿用，无需用户先给机器人发消息（iLink 使用绑定的 `context_token` 规则：出站需要消息上下文；看门狗主动通知不带 `context_token`，iLink 是否接受由平台决定，失败会回退并记录）。

> 注：微信 ClawBot 是实时收发的即时通道，不存在「必须先发消息 / 24 小时」的限制。系统会把管理员最近一条消息的 `context_token` 持久化到账号，并在主动告警时沿用；主动 `sendmessage` 通知已实测返回 `sent`。

## 配置

- 后台 → 系统设置 → **AI 与比价**：`AI API Key`、`AI Base URL`、`文本模型`、`AI 超时`。
- 模型需要支持 OpenAI Chat Completions 的 `tools` / `tool_calls`。若模型不支持工具调用，Agent 会失败并回退旧的纯上下文问答（`askModelForChat`）；未配置 Key 时只保留固定指令。
- 为防止小模型不查工具就编造数字，首轮 `tool_choice=required` 强制至少调用一个系统工具，后续轮 `auto`；最多 4 轮，之后强制无工具收尾。远程文本模型已升级为硅基流动 `deepseek-ai/DeepSeek-V4.1-Flash`（`enable_thinking:false`，工具调用正常、3 秒内返回完整库存清单；可在后台「AI 与比价 → 文本模型」切换回其他模型）。`Qwen3.5/3.6/3.8` 与 `DeepSeek-V4` 系列的请求会自动带 `enable_thinking:false`（见 `server/src/utils/ai-request.js`），避免默认思考模式导致 30 秒工具调用超时。
- 不需要任何 OpenClaw 或 微信对话开放平台 的 APPID/Token/AESKey。

## 测试

`server/test/ops-agent.test.js`：
- 模型返回两个工具调用（`get_business_overview` + `resolve_alert`）→ 工具结果回传模型 → 最终回答；
- 告警在数据库中变为 resolved；
- `get_server_status` 工具可返回看门狗快照；
- 通过微信 ClawBot 已绑定管理员发送未命中固定意图的消息 → 进入 Agent（intent=agent）；
- 工具调用写审计日志；
- `notifyOwner` 经 ClawBot `sendmessage` 主动发送告警并记录 `notifications`。

## 拍照上架（微信图片）

微信 ClawBot 对包含图片的消息会下载并解密图片（AES-128-ECB），把 decrypted image 交给 `generateListingDraft({ imageFile })`（视觉模型）生成标题、卖点、标签、详情页设计和价格区间，然后由已绑定管理员确认上架；回复会告知商品编号、分类、售价、库存。没有图片只有「帮我上架这个商品」时会提示补发照片，不再凭空生成。

## 自然语言路由（2026-12-18）

- 开关式固定指令 / 安全修复 / 图片工作室等确定性流程保留优先。
- 查询类只匹配**极短明确短语**（如「库存预警」「今日日报」「服务器状态」「安全巡检」「帮助」），由 `classifyQuickQuery()` 判断；带长句或解释的自然语言（如「不对啊，你没有把所有产品查询…」「先修图…」）一律交 `askOpsAgent`，用 `get_inventory.allPublished` 等工具数据回答，避免「库存/经营」等关键词把真正的问题截胡。
- 已实测 `handleBotMessage` 收到「不对啊，你没有把所有产品查询，要查询所有上架的产品，并把它产品的库存量告诉我」→ `intent=agent`，逐项返回 12 款已上架库存；`库存预警` 仍走快路径。
- 如需调整文本模型：后台 → 系统设置 → AI 与比价 → 文本模型；当前为 `deepseek-ai/DeepSeek-V4.1-Flash`。
