# 架构与实现说明

> **文档时效说明（v0.1.0 抽离时补注）**：本文是随完整底座保留的原星集优选 AI 商城工程文档，正文未逐句改写。个别历史章节描述的是早期阶段的行为（如「模拟支付」「本地模板回退」等），与当前实现不一致的地方，请以 `README.md` 与自动化测试为准。当前实现：生产环境 AI 上架未配置模型 / 调用失败直接报错，不回退本地模板；支付为真实微信支付 APIv3，仅 `NODE_ENV=test` 保留测试夹具。

## 1. 总体架构

```
                    ┌──────────────────────── 微信生态 ────────────────────────┐
                    │  微信小程序（原生）         企业微信 Bot / 通用中继 / H5 分享 │
                    └───────────────┬─────────────────────────────┬────────────┘
                                    │ HTTPS / JSON                │ 加密回调 / Webhook
┌───────────────────────────────────▼─────────────────────────────▼──────────────┐
│                          Nginx（TLS 终止 / 反向代理）                            │
└───────────────────────────────────┬──────────────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼──────────────────────────────────────────────┐
│                      Node.js 20 · Express · better-sqlite3（单进程）              │
│                                                                                  │
│  routes/public  ── 商城公开 API / 登录 / 订单 / 活动 / 发布确认                   │
│  routes/admin   ── 仪表盘 / AI 上架 / 商品 / 活动 / 订单 / Bot / 运维 / 发布      │
│  routes/bot     ── 智能机器人回调（JSON） / 企微应用回调（XML） / 通用中继          │
│                                                                                  │
│  services/                                                                       │
│   ai-listing ── 本地模板引擎 / OpenAI 兼容视觉大模型（可切换）                    │
│   price-compare ── authorized_http 授权 API（生产）／simulated 仅测试               │
│   orders / coupons ── 下单、满减/折扣/免邮券、微信支付结算、支付后钩子              │
│   release ── 发布任务、二维码令牌、miniprogram-ci 上传（mock 仅测试）               │
│   bot ── 意图识别、指令解析、官方身份确认绑定、AI 自由问答                         │
│   wecom-bot ── 企业微信智能机器人长连接（官方 SDK）与主动推送                        │
│   ops / watchdog / scheduler / reports / notifier ── 巡检、实时监控、定时任务      │
│   wheel-art / product-art ── sharp 动态生成转盘 PNG、商品主视觉                   │
│                                                                                  │
│  activities/（插件化活动引擎）                                                    │
│   helpers ── 奖池抽取、次数/加奖、发奖、排队、邀请进度、推三返一结算               │
│   plugins/wheel · lottery · queue · referral                                     │
│                                                                                  │
│  SQLite：data/xingji.db（WAL） · 上传：data/uploads/ · 备份：data/backups/          │
└───────────────────────────────────┬──────────────────────────────────────────────┘
                                    │
        ┌───────────────────────────┼────────────────────────────┬─────────────────┐
        ▼                           ▼                            ▼                 ▼
   H5 商城/后台（React SPA）   企业微信应用消息 API          微信 CI 上传         AI 大模型
   web/dist 由后端静态托管     （日报/预警/回复）          （miniprogram-ci）    （可选）
```

- **同源同端口**：生产模式下 Express 托管 `web/dist`、`/static`、`/uploads` 与 `/api`，H5 使用 `HashRouter`，无需服务端路由回退。
- **单进程 + SQLite**：适合中小商城和单机部署；所有关键写操作使用 SQLite 事务（如支付、抽奖、邀请结算、发布确认）。如未来需要水平扩展，应将 SQLite 替换为 PostgreSQL、将定时任务/看门狗独立为单实例服务。
- **前端与小程序共享同一套 API 与业务规则**，不复制业务逻辑。

## 2. 代码目录

| 目录 | 说明 |
|---|---|
| `server/src/app.js` | Express 组装：helmet、compression、JSON 限制、静态资源、路由、错误处理 |
| `server/src/index.js` | 启动：建库 → 种子 → 启动 HTTP → 启动调度器 → 优雅退出 |
| `server/src/config.js` | 所有环境变量集中解析（含阈值、定时任务、AI、微信、发布） |
| `server/src/db.js` | Schema、WAL、事务、在线备份（14 份轮转）、设置表 |
| `server/src/routes/public.js` | 健康检查、meta、游客/管理员登录、商品、活动、订单、优惠券、发布确认 |
| `server/src/routes/admin.js` | 受 `authRequired + adminRequired` 保护的后台 API |
| `server/src/routes/ai-dev.js` | AI 定制开发助手 API（挂在 `/api/admin/ai-dev`，管理员鉴权）：任务、计划批准、沙箱实施结果、发布与回滚 |
| `server/src/routes/mcp.js` | 远程 Streamable HTTP MCP 端点 `/mcp`（`MCP_TOKEN` 鉴权）：只读经营数据 + AI 定制开发闭环 |
| `server/src/routes/bot.js` | 智能机器人 URL 回调 `GET/POST /api/bot/wecom-bot`、企业微信自建应用回调 `/api/bot/wecom`、通用中继 `POST /api/bot/relay` |
| `server/src/activities/` | 活动引擎与插件 |
| `server/src/services/` | 各领域服务（见下）；`wecom-bot.js` 负责智能机器人长连接与主动推送；`wechat-clawbot.js` 负责微信 ClawBot iLink 扫码/长轮询/回复；`ops-agent.js` 是系统内置运维 Agent（模型工具调用）；`app-settings.js` 负责后台系统设置的字段定义、校验、密钥脱敏与热应用 |
| `server/test/` | `node:test` 自动化测试，共 65 项：`api.test.js`（23 项集成，含系统设置中心）、`ai-dev.test.js`（11 项，AI 定制开发助手沙箱/发布/回滚）、`wechat-clawbot.test.js`（1 项，微信 ClawBot iLink 扫码绑定/长轮询/回复）、`wechat-clawbot-image.test.js`（1 项，微信拍照→图片解密→AI 上架→发布）、`ops-agent.test.js`（1 项，内置运维 Agent 工具调用/审计/主动通知）、`ops-watchdog.test.js`（3 项）、`wecom.test.js`（6 项）、`wecom-bot-longconnection.test.js`（1 项，本地模拟长连接）等 |
| `web/src/` | H5 商城与管理后台（详见 §7） |
| `miniprogram/` | 原生小程序（详见 §8） |
| `deploy/` | systemd、PM2、Nginx、进程外看门狗 |

## 3. 数据模型（SQLite）

| 表 | 关键字段 | 用途 |
|---|---|---|
| `users` | role(`owner/admin/member`), username, password_hash, openid, invite_code, referred_by, points, wallet_cents, first_paid_at | 管理员、会员、邀请关系、积分/余额 |
| `products` | sku, title, category, price_cents, market_price_cents, stock, status, tags, detail_design, ai_meta, comparison, barcode | 商品、详情页设计、AI 元数据、比价快照 |
| `orders` | order_no, user_id, items(JSON), subtotal/discount/shipping/total, status, coupon_id, receiver_*, paid_at | 订单（价格以下单时服务端重算为准） |
| `coupons` | user_id, kind(`amount/percent/free_shipping`), amount_cents, discount_percent, status | 优惠券 |
| `activities` | type, name, config(JSON), theme(JSON), status, sort, starts_at, ends_at | 活动配置（各插件结构不同） |
| `activity_events` | activity_id, user_id, kind(`draw/queue`), result(JSON) | 抽奖/取号记录，也是每日次数依据 |
| `queue_entries` | activity_id, user_id, queue_date, number, status, reward_json | 排队取号（每人每天一个号） |
| `user_spins` | user_id, activity_id, balance | 其他活动的额外抽奖机会余额（推三返一已不使用赠送次数） |
| `referral_rewards` | user_id, activity_id, cycle(=第N档), amount_cents…（唯一键 user+activity+cycle） | 推三返一阶梯奖励逐档到账记录 |
| `referral_qualifications` | activity_id, user_id, qualifying_order_id, qualifying_amount_cents, qualified_at, reward_cents, rewarded_at, lottery_eligible_at, lottery_round | 指定商品购买资格、返还、抽奖资格与所属排队轮次（唯一键 activity+user） |
| `referral_lottery_draws` | activity_id, user_id, prize_json, created_at（唯一键 activity+user） | 满额抽奖每位资格用户仅一次的中奖记录 |
| `referral_lottery_rounds` | activity_id, round_no, threshold_reached_at, draw_at | 抽奖排队轮次：人数达到阈值的时间、24 小时倒计时结束/可抽奖时间 |
| `notifications` | channel, kind, title, content, status | 通知/站内消息中心记录（含实物奖品待寄出） |
| `security_reports` | score, severity, checks_json, findings_json, metrics_json, trigger_source | 安全巡检报告 |
| `alerts` | severity, rule_key, title, detail, status | 看门狗与巡检告警（rule_key 去重） |
| `audit_log` | actor_id, action, detail, ip | 登录、上架、调价、活动、发布、改密等审计 |
| `analytics_events` | name, user_id, path | 访客统计（`page_view`） |
| `release_jobs` | version, status, stage, token_hash, expires_at, logs, result | 小程序发布任务与日志 |
| `bot_bindings` | channel, external_id, user_id | 经管理员确认的微信/企微/中继身份绑定 |
| `bot_pending_identities` | channel, external_id, userid, chat_type, last_text, message_count, first/last_seen | 官方回调给出、等待管理员确认的发送者身份 |
| `settings` | key, value | 键值设置；`app_settings` 保存后台「系统设置」的数据库覆盖值（优先于环境变量）；旧版 bind-code 已不使用 |

> 活动配置、订单商品、详情页设计等采用 JSON 列，便于插件扩展与详情页结构演进；涉及金额/库存/结算的关键字段均为结构化列，并做服务端校验。

## 4. 关键流程

### 4.1 AI 上架
1. 管理端提交 `barcode / hintName / note / image`。
2. `ai-listing.generateListingDraft`：
   - 图片转 JPEG（sharp，≤1600px、≤8MB），保存到 `data/uploads`。
   - 条码命中现有商品 → 载入原资料并提示；命中演示条码目录 → 使用目录资料；否则解析名称/品类/规格、生成定价（演示条码目录仅 NODE_ENV=test 可用）。
   - 若配置外部大模型：把线索与图片（base64）发送到 OpenAI 兼容 Chat Completions，提示模型只输出 JSON；并对返回内容进行严格字段清洗（品类白名单、价格范围、主题色 hex、section 类型白名单等），失败自动回退本地引擎。
   - 本地引擎按品类模板生成标题、卖点、品牌故事、亮点、参数、FAQ、保障，并生成占位主图（无上传图时）。
   - 按需调用比价服务（`withComparison`）。
3. 管理端核对后调用 `POST /api/admin/products` 发布/存草稿。`detailDesign` 与 `comparison` 随商品存储。
4. 前端 `DetailDesignView` 与服务端模板共享同一套结构约定，H5 与小程序商品页均可渲染。

### 4.2 多平台比价
- `price-compare.comparePlatformPrices` 返回：平台报价（京东/天猫/拼多多/抖音商城）、URL、评分、月销、运费、最低价标记；汇总最低/最高/均价/中位数/建议价/价差。
- 生产/开发环境固定使用 `authorized_http`：POST 管理员在系统设置配置的授权比价 API（Bearer Key、超时、来源标签；请求带 title/brand/model/spec/barcode）。**仅接受同品牌同款报价**：品牌必须一致，型号/条码/非通用规格冲突剔除，标题相似度不足或非同一商品剔除；过滤后无同款时抛 `PRICE_NO_SAME_PRODUCT`，不出行情。未配置时抛 `PRICE_PROVIDER_UNAVAILABLE`，上游失败/无有效报价抛 `PRICE_PROVIDER_FAILED`，均不返回伪造行情；AI 上架会继续生成草稿但跳过比价并写入警告。`simulated` provider 仅在 `NODE_ENV=test` 可用。接口契约见 `docs/PRICE_COMPARE_API.md`。
- 生产替换：实现 `PRICE_PROVIDERS` 中新的 provider（异步返回 Quote 数组），修改默认 provider 调用即可；API 响应结构与前端无需改动。真实接入须遵守各平台数据授权与反爬规则。

### 4.3 活动引擎与插件
- 契约：`type, name, emoji, description, defaultTheme, defaultConfig, validateConfig(config), join(ctx)`。
- 引擎统一处理：活动窗口/状态校验、每日次数统计、事务包装、事件落库、返回最新活动视图（`state`）、我的参与记录。
- 共享能力（`activities/helpers.js`）：`sanitizePrizePool` 奖池校验、`drawFromPool` 加密随机抽奖 + 库存扣减 + 次数消费 + 发奖、`availableSpins`、`awardPrize`、`addBonusSpins`、`queueOverview`、`advanceQueue`、`getReferralProgress`、`settleReferralRewardsForUser`。
- 抽奖次数模型：`可用次数 = max(0, 每日免费次数 - 今日已抽) + 额外抽奖余额`；免费次数优先消耗，超出免费次数才扣额外余额。
- 推三返一（新规则）：参与条件可独立配置：`requireDesignatedProduct`（默认 true，必须购买指定商品）和 `minCumulativePaidCents`（默认 50000 = ¥500；0 为不限制），两者至少启用一项，同时启用时必须同时满足；累计金额按用户在本商城全部已支付订单实付合计（退款/取消不计）。满足条件后生成 `referral_qualifications` 并取得推荐资格（推荐过程中不退款、不退货）；仅启用金额门槛时返还基数按达到门槛时的累计已支付金额计算，其余情况仍按指定商品订单小计。好友必须通过邀请链接购买指定商品并完成支付，且其 `qualified_at` 不早于邀请人获得资格的时间，才计入 `qualifiedInvites`。每成功推荐 1 位好友：按 `rewardTiers` 对应档位写入 `referral_rewards`（cycle=第N档；比例按指定商品订单小计，或固定金额）并入余额；全部档位到账后才写入 `rewarded_at` 与 `lottery_eligible_at`。默认 3 档为 20%+30%+50%=100%，每档可单独为比例或固定金额。抽奖排队：获得资格时按 `lottery_round` 自动进入当前轮；本轮人数达到 `drawThreshold`（默认 500）时写入 `threshold_reached_at` 并设置 `draw_at = 当前 + 24h`；倒计时期间新资格用户仍进入本轮。`join` 只在 `now >= draw_at` 时允许本轮用户抽奖一次（`referral_lottery_draws` 唯一键防重复），`draw_at` 后新获得资格的用户自动进入下一轮并重新累计。`getReferralProgress` 返回 `myQueue`/`queue`（轮次、人数、倒计时、每日累加 `timeline`、公开奖金池）、中奖状态并做幂等自愈；公开模式奖金池 = `min(poolCapCents, 人数 × poolIncrementCents)`（默认 100 元/人、封顶 50000 元）；`prizePublic=false` 时公开活动接口会移除 `drawPool` 与奖金池配置，但仍展示人数动态和倒计时。
- 新增玩法见 `docs/ACTIVITY_PLUGINS.md`。

### 4.4 下单与支付（模拟）
- `POST /api/orders`：服务端合并商品、校验上架/库存、重算小计；校验优惠券归属/状态/门槛；计算运费（默认满 ¥99 包邮，否则 ¥8）与优惠；写入待支付订单。
- `POST /api/orders/:id/pay`：事务内重校验库存、扣库存/加销量、核销优惠券、置已支付、发积分（实付每满 1 元 1 积分，向下取整）、记录首单时间、触发推三返一结算（买家自己的进度 + 买家作为好友给邀请人加进度）；幂等（已支付订单重复调用直接返回）。
- 未支付订单不锁库存；支付失败/缺货保持待支付，可在订单页重试。
- 真实微信支付接入点：将 `createOrder` 后的 `payOrder` 替换为微信支付统一下单 + 回调验签 + `payOrder` 内部逻辑；订单表已预留 `pay_mode`，地址/金额/状态可直接复用。

### 4.5 Bot 智能体
1. **通道**：
   - `wecom_bot`：企业微信**智能机器人**（官方 Bot API）。两种 API 模式二选一：
     - 长连接（`wecom-bot.js`）：使用官方 `@wecom/aibot-node-sdk` 连接 `wss://openws.work.weixin.qq.com`，BotID + Secret 自动订阅；无公网要求；通过 `aibot_respond_msg` 的 stream 消息回复；`sendMessage` 可主动推送（需老板先给机器人发过消息）。
     - URL 回调（`routes/bot.js` 的 `/api/bot/wecom-bot`）：`GET` 验签并解密 echostr（receiveid 传空字符串）；`POST` 请求体为 JSON `{"encrypt":"..."}`，解密后是 JSON 入站消息；被动回复是加密 JSON，且必须为 stream 消息；5 秒内响应，按 `msgid` 去重（10 分钟内存缓存）。
   - `wecom`：企业微信自建应用（可选兼容/主动应用消息）：XML 加密回调 `/api/bot/wecom`，receiveid=CorpID，异步回执 + 应用消息推送。
   - `relay`：通用微信 Bot 中继（Bearer Token，`from` 由桥接服务提供）。
   - `simulator`：后台模拟器，直接以当前登录管理员执行。
2. **身份与绑定（按官方接口修正，不再使用对话内绑定码）**：
   - 官方智能机器人没有「绑定码」接口；发送者身份是平台在签名回调/长连接帧中提供的 `from.userid`。超管创建的机器人返回明文 userid；成员创建的返回企业主体下的加密 open_userid（以 `wo` 开头）。
   - 非模拟器消息先查 `bot_bindings`；未绑定则尝试环境变量预授权（`WECOM_OWNER_USERID` / `WECOM_OWNER_OPEN_USERID` / `BOT_RELAY_OWNER_ID`）。若 need，`wecom_bot` 渠道可用自建应用 access_token 调用官方 `batch/openuserid_to_userid` 将 open_userid 转为明文 userid（成员需在自建应用可见范围内）；转换失败不阻断。
   - 仍未授权的官方身份写入 `bot_pending_identities`（通道、external_id、最近消息摘要、消息数、时间），并只回复「等待管理员在后台确认」；不执行任何业务。
   - 管理员在 `Bot 助理 → 微信身份绑定 → 待确认身份` 中点击「确认绑定」，才写入 `bot_bindings` 并删除待确认记录；解绑即刻生效。所有确认/解绑/自动授权写审计日志。
   - 自动化测试使用管理员接口 `/api/admin/bot/simulate-inbound`（不调用微信）生成待确认身份；该接口仅在 `NODE_ENV=test` 可用，生产后台不显示模拟器。
   - 群聊指令出于数据安全被拒绝（`chattype=group` 时仅回复请单聊），即使发送者已绑定。
3. 意图优先级：明确写操作（上架/调价/启停活动/处理告警）→ 查询意图（日报/服务器/安全巡检/告警/库存/订单/会员/活动效果）→ 未匹配时若配置大模型则带经营上下文自由问答 → 帮助。
4. 写操作均校验管理员角色并写 `audit_log`；上架复用 AI 上架服务并生成详情页；调价/活动启停直接更新数据库。
5. 长连接/回调安全与限制：长连接底层 TLS + BotID/Secret 认证，同一 BotID 单实例单连接（新订阅踢旧连接）；按 `msgid` 去重；流式回复截断至 5500 字符；非文字消息会记录待确认身份，已绑定用户发送非文字消息返回帮助。URL 回调需验签、解密、receiveid 为空；XML 自建应用回调仍需 AES 解密与 ReceiveId=CorpID 校验。
6. 主动通知：`notifier.notifyOwner` 依次尝试企业微信自建应用消息（可选）→ 智能机器人长连接主动推送（仅长连接已认证且老板已先发过消息；目标为已绑定 `wecom_bot` 身份或 env 老板 ID）→ 通用 Webhook；生产都未配置/失败时记录为 `failed`（`simulated` 仅 NODE_ENV=test 测试夹具）落入消息中心。URL 回调模式不具备主动推送能力。

### 4.6 安全巡检、看门狗与调度
- `runSecurityAudit({deep})`：生成 checks → 评分（严重 -25 / 高 -15 / 中 -7 / 低 -2）→ 落库 → 同步生成/关闭 `audit:*` 告警。深度模式执行 `npm audit --json --omit=dev`；生产依赖审计在交付时已清理为 0 漏洞。
- `Watchdog`：固定间隔取指标 → 纯函数 `evaluateWatchdogMetrics` → 连续超阈值才告警；告警写入 `alerts`；首次/升级/冷却期满通知老板；恢复后自动 resolve 并发送恢复通知；阈值与冷却全部可配。
- 内存口径：`heapUsedPct` 使用「已用堆 / V8 堆上限」（避免 `heapUsed/heapTotal` 在空闲进程误报）；`rssPct` 为 RSS / 系统物理内存；磁盘使用率按数据目录所在分区计算。
- 调度器（`scheduler.js`）：进程内定时任务（Asia/Shanghai），启动后自动确保至少有一份备份，并在启动时补一份安全检查报告；任务执行状态与下次执行时间通过管理 API 暴露。
- 外部看门狗 `deploy/scripts/external-watchdog.sh` 独立于 Node 进程，由 systemd timer 周期调用，负责极端情况下的告警与重启。

### 4.7 小程序发布
- `POST /api/admin/releases`：校验版本号、生成随机令牌（仅返回一次，库中只存 SHA-256）、设置过期时间（默认 15 分钟）→ 生成确认链接 `{PUBLIC_BASE_URL}/#/release-confirm?token=...`。
- 管理员扫码/打开确认页 → 登录（JWT）→ `POST /api/releases/confirm`（`authRequired + adminRequired`）→ 校验令牌、过期、状态 → 事务性置为 queued → 后台执行上传管线。
- 生产固定为 `wechat-ci`；上传前校验 HTTPS 小程序 API 地址并注入 `config.runtime.js`，上传后恢复；原 `mock` 仅 NODE_ENV=test 自动化测试保留（不再有后台发布模式开关）。
- `wechat-ci`：动态加载 `miniprogram-ci`，使用后台系统设置中的小程序 AppID、CI 上传密钥路径与项目目录（环境变量仅作默认值）上传为开发版本 → 状态 `awaiting_manual_review`，返回下一步指引 → 管理员在微信公众平台提交审核，通过后回到本页「标记为已上线」。
- 所有步骤写发布日志、写入审计日志；仪表盘/发布页实时轮询任务状态。

### 4.8 系统设置中心（所有参数后台配置）
- 存储：`settings` 表 key=`app_settings` 保存 JSON 覆盖值；`server/src/services/app-settings.js` 以字段定义（`SETTING_FIELDS`）统一管理默认值、类型/范围/URL 校验、分组、密钥标记与跨字段校验（如看门狗预警阈值 < 严重阈值）。环境变量仅作为首次启动 baseline；每次应用都用 `baseline + 数据库覆盖值` 重建可热改的 `config` 字段，并重算派生标记（`aiConfigured`、`wecomBot.longConnectionConfigured` 等）。
- 覆盖范围：运费/包邮门槛/消费积分/对外访问地址；AI Key/模型/超时、授权比价 API 地址/Key/超时/来源标识；小程序 API 地址/AppID/Secret、CI 密钥路径/项目目录/二维码有效期；公众号 AppID/Secret、商户号/APIv3 密钥/商户证书序列号/商户私钥/微信支付公钥/回调地址；微信 Bot 智能机器人（模式/BotID/Secret/长连接地址/回调 Token/AESKey/自动授权 ID）、自建应用、中继、通知 Webhook；JWT 密钥/有效期、CORS 白名单；巡检/日报/备份时间、看门狗开关/间隔/连续次数/冷却与全部阈值、依赖审计开关、证书检查域名。
- 密钥：只写不读；GET 只返回是否已配置及来源（后台/环境变量/无），保存时通过 `secrets` 单独提交，留空保持不变，显式清除（传空字符串）回退到环境变量。未知字段、非法类型/范围、密钥经 `values` 提交等直接 400。
- 热应用：保存后写库 → 应用 config → 如 Bot 长连接指纹变化则停止并按新配置重连 → `reloadSchedulerSettings()` 重载定时任务时间与看门狗（阈值、间隔、启停）→ 写审计（仅字段名，不含密钥值）。修改 JWT 密钥会使现有会话失效；`corsOrigins` 需重启 Node 后生效，保存响应返回 `restartRequired`；凭据不完整等返回 `warnings` 由后台提示。
- 前端：`/admin/settings`（`AdminSettings.tsx`）按六组（基础与运营、AI 与比价、小程序与发布、微信 Bot、安全与访问、运维/定时/看门狗）动态渲染字段；仅提交有变化的非密钥字段（避免把所有环境变量值固化进库），密钥输入独立提交并支持清除/撤销；显示来源/需重启/密钥徽标与分组说明。
- 启动级参数仍由环境变量决定（不热改）：`NODE_ENV`、`PORT`、`HOST`、`DATA_DIR`、`DB_PATH`、初始管理员账号/密码、Web 静态目录等；小程序真实 CI 发布前把后台配置的 API 地址写入 `miniprogram/config.runtime.js` 并在上传后恢复（`withMiniRuntimeConfig`）；`JWT_SECRET` 可作初始兜底并在后台修改。`/api/meta` 动态返回最新运费、消费积分、登录/支付/功能配置状态，商城与小程序据此展示；不再返回演示账号/演示模式。

## 5. API 速览

### 公开/会员
| 方法 & 路径 | 说明 |
|---|---|
| GET `/api/health` | 健康检查（外部看门狗使用） |
| GET `/api/meta` | 品牌、运费、消费积分、登录/支付/功能配置状态（不返回任何凭据或演示账号） |
| POST `/api/auth/guest` | 游客/小程序会话（可选 refCode、wx code） |
| POST `/api/auth/login` | 管理员登录（失败限流 + 审计） |
| GET/PATCH `/api/auth/me` | 当前用户信息 / 改昵称 |
| POST `/api/auth/bind-referral` | 绑定邀请人（首单前、仅一次、不可自邀） |
| POST `/api/track/view` | 访客统计 |
| GET `/api/products` `?category&q&sort&limit` | 在售商品 |
| GET `/api/products/:id` | 商品详情（含 detailDesign、comparison、related） |
| GET `/api/coupons` | 我的优惠券 |
| GET `/api/activities` | 进行中的活动 |
| GET `/api/activities/:id` | 活动详情 + 个人状态 + 参与记录 |
| GET `/api/activities/:id/wheel.png` | 动态生成转盘图片 |
| POST `/api/activities/:id/join` | 参与活动（抽奖/取号/使用额外机会） |
| POST `/api/activities/:id/referral/simulate` | 仅 NODE_ENV=test 测试夹具：模拟好友首单 |
| POST `/api/orders`、GET `/api/orders`、GET `/api/orders/:id` | 下单、我的订单（模拟支付 `/orders/:id/pay` 仅 NODE_ENV=test） |
| POST `/api/payments/wechat/prepay`、POST `/api/payments/wechat/notify`、POST `/api/payments/wechat/sync` | 微信支付预下单、支付回调验签解密与结算、主动查单兜底 |
| POST `/api/auth/wechat/mini`、GET `/api/auth/wechat/oauth/start`、`/callback`、POST `/api/auth/wechat/exchange` | 小程序登录、H5 公众号 OAuth 与 ticket 换取登录态 |
| GET `/api/releases/preview?token=` | 扫码确认页公开预览（最小信息） |
| POST `/api/releases/confirm` | 管理员确认发布（需管理员 JWT） |

### 管理端（需 `Authorization: Bearer <admin JWT>`）
| 方法 & 路径 | 说明 |
|---|---|
| GET `/api/admin/dashboard` | 经营指标、7 日趋势、AI 洞察、最近订单、库存预警、顶部活动、安全摘要、看门狗与调度 |
| GET/POST `/api/admin/settings` | 系统设置字段/分组/当前值（密钥不回显）/保存（`values` 非密钥 + `secrets` 密钥），保存即热应用 |
| POST `/api/admin/ai/listing/draft` | AI 上架草稿（multipart 可带 image；JSON 或 form 字段） |
| POST `/api/admin/ai/listing/compare` | 重新比价 |
| GET/POST `/api/admin/products`、PUT/DELETE `/api/admin/products/:id` | 商品管理（删除为归档） |
| GET `/api/admin/activity-types`、GET/POST/PUT `/api/admin/activities(/:id)` | 活动类型、列表、创建、更新 |
| POST `/api/admin/activities/:id/queue/advance` | 排队叫号 |
| GET `/api/admin/orders` | 订单列表 |
| POST `/api/admin/bot/simulate`、POST `/api/admin/bot/simulate-inbound`、GET `/api/admin/bot/status` | 前两者仅 NODE_ENV=test 测试夹具；status 返回通道/待确认身份/绑定状态 |
| POST `/api/admin/bot/bind`、`/bot/unbind`、`/bot/pending/dismiss` | 确认绑定官方身份（只接受待确认列表中的身份）、解绑、忽略待确认身份 |
| GET `/api/admin/ops/status` | 安全最新报告/历史、看门狗快照、告警、备份、通知、调度、发布配置 |
| POST `/api/admin/ops/audit`、`/ops/report/send`、`/ops/backup`、`/ops/notifications/test` | 手动巡检、发送日报、备份、测试通知 |
| POST `/api/admin/alerts/:id/resolve` | 标记告警已处理 |
| GET/POST `/api/admin/releases`、GET `/api/admin/releases/:id` | 发布任务 |
| POST `/api/admin/releases/:id/mark-live`（mock-decision 仅测试） | 标记上线 |
| POST `/api/admin/account/password` | 修改管理员密码（当前密码校验 + 新密码 10-72 位含字母数字） |

### Bot 回调
| 方法 & 路径 | 说明 |
|---|---|
| GET `/api/bot/wecom-bot` | 智能机器人 URL 回调校验（Token/EncodingAESKey，receiveid 为空，返回解密 echostr） |
| POST `/api/bot/wecom-bot` | 智能机器人 JSON 加密消息接收 + 加密 JSON stream 被动回复（5 秒内） |
| GET `/api/bot/wecom` | 企业微信自建应用回调 URL 校验（可选，receiveid=CorpID） |
| POST `/api/bot/wecom` | 企业微信自建应用加密消息接收（可选；验证签名、解密、回执+应用消息） |
| POST `/api/bot/relay` | 通用微信 Bot 中继（Bearer `BOT_RELAY_TOKEN`），请求 `{from,text}`，响应 `{reply,intent,bound}` |

> 统一错误格式：`{ "error": "..." }`。状态码：400 参数/业务规则、401 未登录、403 无权限、404 不存在、409 库存/状态冲突、410 令牌过期、413 文件过大、429 限流、500 服务端错误。

## 6. 鉴权与安全控制
- JWT（HS256，30 天默认，可通过环境变量配置）；管理员与会员均使用同一签发逻辑，但管理路由额外校验角色；JWT 载荷仅 `sub/role/kind`，每次请求回查数据库用户，改密/删号立即影响权限判定（JWT 本身仍有效，除非轮换密钥）。
- 密码：bcrypt（cost 10）；登录接口 15 分钟 20 次失败限流；失败/成功均写审计日志（含 IP）。
- 请求校验：金额/数量取整与范围限制；标题/文本长度限制；活动配置白名单清洗；上传仅图片且经 sharp 重新编码为 JPEG；上传图片目录不可执行且文件名随机；静态目录禁止 dotfiles。
- 文件与数据：SQLite 参数化查询；WAL + busy_timeout；每日在线备份；备份保留 14 份；上传与数据目录不进版本库。
- 响应头：helmet（CSP 关闭以兼容内联样式与上传图片；其余常用安全头开启）、压缩；可选 CORS 白名单。
- 管理端提示：默认口令/运行环境/JWT 密钥/备份/证书/依赖等风险由巡检真实评估并通过告警与 Bot 推送。
- 未做/边界：未做多因素认证、验证码、IP 白名单（建议在 Nginx/安全组层实现）、WAF、审计日志远端归档、真正的支付风控。生产上线请结合 `docs/SECURITY.md` 清单加固。

## 7. H5 前端结构
- 路由（HashRouter）：商城 `/shop`、`/product/:id`、`/activities`、`/activity/:id`、`/cart`、`/checkout`、`/orders`、`/profile`；管理 `/admin/login`、`/admin/{dashboard,listing,products,activities,orders,bot,ops,releases}`；独立 `/release-confirm`。
- 状态：`AuthProvider`（游客会话 + 管理员令牌、元数据、启动/重试）、`CartProvider`（localStorage 购物车）、`ToastHost`、`useFetch`、`usePolling`。
- 视觉：`styles/base.css`（设计变量/按钮/表单/模态/详情页渲染器）、`styles/shop.css`（480px 画布移动端 H5）、`styles/admin.css`（桌面后台 + 登录/发布确认页）。
- 组件：`DetailDesignView`（详情页设计渲染，H5 商城/管理预览共用）、`PrizeResultModal`、`ScoreRing`、`Modal`、`RichText`、`AdminLayout` 等。
- 工具：`lib/api.ts`（自动补 `/api` 前缀、统一错误、401 管理端事件）、`lib/format.ts`、`lib/auth.tsx`、`lib/cart.tsx`、`lib/hooks.ts`、`lib/toast.tsx`、`lib/types.ts`。
- 浏览器扫码与图片条码识别：`@zxing/browser`；发布二维码：`qrcode`。

## 8. 微信小程序
- 原生 WXML/WXSS/JS，无构建步骤；页面见 `miniprogram/app.json`。
- 基础库要求：建议 ≥ 2.17（`wx.showModal editable`、`wx.chooseMedia`、`wx.scanCode`）。`project.config.json` 中 `urlCheck=false` 仅用于本地调试；生产请移除或改为 true 并正确配置合法域名。
- 商城端：首页、商品详情、购物车、结算、订单、活动列表、活动详情（按类型渲染，含转盘动画、抽奖高亮、排队、推三返一进度/好友/奖励/分享）、我的。
- 管理端：登录、管理首页、AI 上架核对/发布。管理首页的扫码上架、拍照上架、扫码确认发布均调用同一后端 API。
- 会话：`utils/api.js` 自动创建/维护游客会话，捕获分享链接中的 `ref` 并在首单前绑定邀请关系；管理端令牌单独存储。
- 分享裂变：活动页 `onShareAppMessage` 携带 `ref=<邀请码>`，好友打开小程序后自动绑定；H5 分享链接为 `/#/shop?ref=<邀请码>`。
- 已知限制：未在本环境的微信开发者工具中编译/真机测试；导入后请在 DevTools 中检查基础库 API 兼容性与真机样式；本地 `127.0.0.1` 仅模拟器可用（需关闭域名校验），真机必须 HTTPS 域名。

## 9. 测试与验收
- 后端自动化：`npm test` 共 65 项通过（含 AI 定制开发助手 11 项、真实微信登录/支付签名与回调解密测试、本地模拟企业微信智能机器人长连接协议测试与系统设置中心校验/脱敏/热应用测试；见 `README.md` 的「测试与构建」）。
- 浏览器 E2E（依赖演示模式/模拟支付的历史脚本）已退役；当前没有真实微信凭据下的浏览器 E2E 记录。
- 小程序：原生 WXML/WXSS/JS，无构建步骤，当前自动化测试未覆盖小程序；发布前请在微信开发者工具中自检，并参考 `README.md` 的已知限制。
