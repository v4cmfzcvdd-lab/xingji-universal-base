# 微信 ClawBot（个人号官方 Bot / iLink 协议）

本项目接入的是微信「**微信 ClawBot**」——微信插件里的「连接 OpenClaw 与微信」，底层是腾讯 **iLink** 协议（`https://ilinkai.weixin.qq.com`）。它与企业微信 Bot 是两个产品，**不需要 APPID / Token / AESKey**。

参考与依据：
- OpenClaw 官方文档：[WeChat 渠道](https://docs.openclaw.ai/channels/wechat)、[WeChat 中文](https://docs.openclaw.ai/zh-CN/channels/wechat)；腾讯官方插件 `@tencent-weixin/openclaw-weixin@2.4.10` 的源码（本次按其 `get_bot_qrcode / get_qrcode_status / getupdates / sendmessage / notifystop` 及请求头实现）
- 协议说明（第三方逆向整理，仅作补充）：[微信 Bot API 技术解析](https://github.com/hao-ji-xing/openclaw-weixin/blob/main/weixin-bot-api.md)

## 使用（无需填任何参数）

1. 后台登录 → **Bot 助理** → 右侧「**微信 ClawBot 扫码绑定**」。
2. 点击「生成微信 ClawBot 绑定二维码」。
3. 用管理员微信扫描二维码，并按手机提示确认；如手机显示数字验证码，在网页输入框提交。
4. 扫码确认后系统自动：
   - 保存账号 `bot_token`、`ilink_bot_id`、`ilink_user_id`、`baseurl` 到 `settings` 的 `wechat_clawbot_account`（不返回给前端）；
   - 将扫码人 `ilink_user_id` 直接写入 `bot_bindings(channel='wechat_clawbot')`，绑定为当前管理员（**不需要后台手动确认**）；
   - 启动 `getupdates` 长轮询接收消息。
5. 在微信「微信 ClawBot」单聊里发「今日日报」「库存预警」「活动效果」等指令，由现有星集 AI 店长处理，经 `sendmessage` 回复（保留每条消息的 `context_token`）。

「断开连接」会停止长轮询、删除本地账号凭据，并解除 `wechat_clawbot` 绑定；其他未绑定微信只会进入待确认身份，不执行经营指令。

## 协议/实现要点

- 登录：`POST ilink/bot/get_bot_qrcode?bot_type=3`，body `{local_token_list:[...]}` → `qrcode`、`qrcode_img_content`（前端用 qrcode 库生成图片）；`GET ilink/bot/get_qrcode_status?qrcode=...&verify_code=...` 长轮询，状态 `wait / scaned / confirmed / expired / scaned_but_redirect / need_verifycode / verify_code_blocked / binded_redirect`。
- 公共请求头：`AuthorizationType: ilink_bot_token`、随机 `X-WECHAT-UIN`（uint32 十进制字符串再 base64）、`iLink-App-Id: bot`、`iLink-App-ClientVersion`（2.4.10 → 132106）；登录确认后带 `Authorization: Bearer <bot_token>`。
- 收消息：`POST ilink/bot/getupdates`，body `{get_updates_buf, base_info:{channel_version:'2.4.10', bot_agent:'OpenClaw'}}`（35 秒长轮询）；**必须持久化并回传 `get_updates_buf`**，避免重复消息；`errcode=-14` 为会话超时，等待后自动重试。
- 发消息：`POST ilink/bot/sendmessage`，body `{msg:{from_user_id:'',to_user_id,client_id,message_type:2,message_state:2,item_list:[{type:1,text_item:{text}}],context_token},base_info}`。
- 退出：`POST ilink/bot/msg/notifystop`。
- 输入状态：收到文字消息后调用 `ilink/bot/getconfig` 获取 `typing_ticket`，再 `ilink/bot/sendtyping` 发送 `status=1`（开始输入），处理中每 5 秒续发；回复前发 `status=2` 取消，微信聊天窗口显示「对方正在输入…」。
- 实现文件：`server/src/services/wechat-clawbot.js`（独立实现，不依赖、不占用本机已有 OpenClaw 网关/插件账号状态）；后台二维码面板在 `web/src/pages/admin/AdminBot.tsx`。

## 测试

`server/test/wechat-clawbot.test.js` 用 stub 替换 iLink HTTP，完整覆盖：
生成二维码 → 已扫码 → confirmed → 管理员身份直接绑定（数据库 `bot_bindings`）→ 启动 getupdates → 入站消息走 `handleBotMessage` → `sendmessage` 回复并携带 `context_token` → 未绑定身份进待确认 → 断开连接清理。

## 4.1 微信拍照 AI 上架

- 微信里直接发商品照片（可配「上架这个商品」「价格 129 库存 50」等文字）。
- 收到 `item_list[].type=2 image_item` 后：用 `media.full_url`/`encrypt_query_param` 下载 CDN 图片，按官方插件逻辑用 `aeskey`（hex）或 `media.aes_key`（base64）做 AES-128-ECB 解密。
- 解密后的图片交给现有 `generateListingDraft({ imageFile })`：AI 视觉模型生成标题、副标题、卖点、标签、详情页设计和价格区间；`withComparison=false`，不依赖未配置的比价 API。
- 已绑定管理员直接确认上架，发布到 H5/小程序并写入审计 `bot_product_create_from_image`。
- 视觉模型调用超时默认 120 秒（`ai.timeoutMs`）；若仍超时会明确提示「响应超时、未保存草稿」，不保留半成品。
- 价格单位校验：高价值整机关键词（MacBook/笔记本电脑/手机/平板/显示器等）遭模型误把元当分（如 MacBook Air 返回 7999）时，自动 ×100 纠正并写入 `aiMeta.warnings`；高价值配件类关键词不会误触发。
- **价格必须由老板确认**：拍照上架若没有在文字里带「价格 …」，只创建 draft 草稿（不在商城展示），**不猜价、不展示 AI 参考价**，微信直接问老板实际售价；回复「确认上架 24.65 库存 10」后才发布。文字上架也同样：未带价格先存草稿，带「价格 …」才直接发布。草稿状态用 setting `bot_pending_image_listing:<userId>` 记录，确认后清除；原商城 `marketPriceCents` 不再使用 AI 猜测的划线价，默认置 0。
- 没有照片、只有「帮我上架这个商品」时不再凭空生成商品，会提示把商品照片一起发来。
- 注意：微信图片是 iLink CDN 加密媒体，早期版本只处理文字 item，会漏掉 image_item；本次已修复并新增测试。

### 非文字消息

- iLink `item_list[].type`: 1 文字、2 图片、3 语音、4 文件、5 视频；另有工具调用卡片等类型。
- 文字：拼接所有 type=1 文字项；语音若带 `voice_item.text`（平台已转写）则当文字处理。
- 图片：type=2 的 `image_item` 直接走拍照 AI 上架；支持图片+文字、仅图片两种。
- 非文字非图片：不再回复含糊的「我目前支持文字指令」；会按类型说明（语音/文件/视频/其他），并写审计 `wechat_clawbot_unsupported_message` 与服务端日志 `[wechat-clawbot] unsupported message item types: ...`。
- 若仍看到这条兜底提示，查看服务日志/审计即可知道是哪种消息类型触发；可把该消息类型（语音/表情/文件/卡片等）发来，我再补对应能力。


## 5. 微信 ClawBot + 系统内置运维 Agent

扫码绑定完成后，微信 ClawBot 的消息由商城后端直接处理，**不需要 OpenClaw**：

- 固定关键词/指令（日报、库存、订单、活动、服务器、安全等）仍走原来的确定性逻辑；
- 未命中固定意图的自然语言（如「有什么需要我处理的？」「最近哪里有问题？」）进入内置运维 Agent，调用系统工具后用模型回答；
- 看门狗告警的 `notifyOwner` 会优先通过已绑定的微信 ClawBot 主动 `sendmessage` 给管理员（沿用最近一条消息的 `context_token`），失败才回退企业微信/Webhook；
- 微信 ClawBot 为实时收发的即时通道；主动告警 `sendmessage` 已实测返回 `sent`，不需要用户先发消息或等待窗口。
- Agent 工具、配置与安全边界见 [OPS_AGENT.md](OPS_AGENT.md)。

**前提**：需要在后台「系统设置 → AI 与比价」配置支持工具调用的 OpenAI 兼容 API Key / 模型；未配置时仍可用固定指令，但不能进行 Agent 自由问答。

## 微信修图 / 3 张详情图

在待确认草稿阶段（已发照片、尚未确认售价），可直接发：

- 「修图，并做3张详情图」
- 「先修图，并做3张详情图」
- 「精修 / 重新修图 / 详情图」

处理流程（`server/src/services/image-studio.js`）：

1. 读取草稿主图，调用 SiliconFlow `Qwen/Qwen-Image-Edit-2509`（`POST {AI_BASE_URL}/images/generations`，图片以 data URL 传入）生成去手/去杂物、白底/浅灰背景的电商主图精修；
2. 用 `sharp` + SVG 本地排版生成 3 张竖版详情图（1080×1440）：卖点一览、细节展示、适用场景。文案直接取商品数据，由本地字体排版，避免图像模型写错中文；
3. 写回商品 `image`、`images` 与 `detailDesign.sections`（新增 `type: 'image'` 详情图渲染），**不改售价、不改状态**，草稿仍不上架；
4. 回复 4 个公开图片链接；然后仍需回复「确认上架 你的售价 库存 10」才发布。

- 需要 `AI_API_KEY` / `AI_BASE_URL` 支持 `Qwen/Qwen-Image-Edit-2509` 图像编辑接口（当前远程 SiliconFlow 已确认可用，单张约 40 秒）。
- 商品详情页 `DetailDesignView` 已支持 `image` section；旧详情文字/FAQ 保留。
- 生成图带 SiliconFlow 默认的「AI 生成」水印；详情页 footer 也标注 AI 辅助生成。

## 库存查询

- 发「库存预警」或任何含「库存/所有商品/产品清单」的问题，回复 **库存概览 + 全部已上架商品**的逐项库存量（不再只给低库存和 TOP3）；草稿不计入并单独提示。
- 清单位于 `handleInquiry(inventory)` 的 `formatStockReply()`；Ops Agent 的 `get_inventory` 工具也新增 `allPublished` 完整清单，并在系统提示中要求“所有商品库存”必须逐项回答。
