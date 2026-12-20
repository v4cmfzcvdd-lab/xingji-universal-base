# 微信生态接入指南（小程序 / CI 发布 / 微信 Bot / AI）

> **文档时效说明（v0.1.0 抽离时补注）**：本文是随完整底座保留的原星集优选 AI 商城工程文档，正文未逐句改写。个别历史章节描述的是早期阶段的行为（如「模拟支付」「本地模板回退」等），与当前实现不一致的地方，请以 `README.md` 与自动化测试为准。当前实现：生产环境 AI 上架未配置模型 / 调用失败直接报错，不回退本地模板；支付为真实微信支付 APIv3，仅 `NODE_ENV=test` 保留测试夹具。

本文覆盖小程序 CI 发布、企微 Bot、AI 与相关微信配置。**真实改造后，未配置的模块会直接不可用并报错，不再回退模拟环境**；H5 微信内登录与微信支付见 [WECHAT_PAY_SETUP.md](WECHAT_PAY_SETUP.md)。

> **配置入口（重要）**：除进程启动级参数（`NODE_ENV`、`PORT`、`HOST`、`DATA_DIR`、`DB_PATH`、初始管理员账号/密码等）外，本文涉及的 AI、小程序 AppID/Secret、发布、微信 Bot（智能机器人/自建应用/中继/通知 Webhook）、运费、看门狗与定时任务等参数，全部可在 **管理后台 →「系统设置」**（`/#/admin/settings`）中配置并保存到数据库。数据库值优先于环境变量；密钥字段只写不读。下文 `.env` 块中的变量名仅作为**初始默认值/环境变量兜底**，正常运营无需改 `.env`。保存后参数立即热应用（长连接自动重连，定时任务/看门狗自动重载；CORS 需重启）。

> 安全提醒：AppSecret、上传密钥、EncodingAESKey、AI Key 都是高敏感凭据。不要提交到 Git、不要发到聊天窗口。服务器上上传密钥文件建议放在仓库外并 `chmod 600`。

---

## 1. 微信小程序准备

### 1.1 注册与基础信息
1. 在 [微信公众平台](https://mp.weixin.qq.com/) 注册小程序（如已有可跳过），完成主体认证。
2. 获取 **AppID**：开发管理 → 开发设置 → 开发者 ID。
3. 在「开发管理 → 开发设置 → 服务器域名」配置：
   - `request` 合法域名：`https://mall.example.com`（你的 API/H5 域名）
   - `uploadFile` 合法域名：同上（小程序拍照上架使用 `wx.uploadFile`）
   - `downloadFile` 合法域名：同上（商品图片、转盘图片加载）
4. 配置「业务域名」仅在使用 web-view 时需要（本项目未使用 web-view）。

### 1.2 替换小程序标识与后端地址
- `miniprogram/project.config.json`：把 `"appid": "touristappid"` 换成你的 AppID（本地预览可保留 touristappid）。
- `miniprogram/config.js`：把 `BASE_URL` 改为你的 HTTPS 域名（不要带结尾 `/`）。
- 本地联调：`BASE_URL` 用 `http://127.0.0.1:8787`；在微信开发者工具「详情 → 本地设置」勾选**不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书**。真机不能访问 127.0.0.1，必须使用公网 HTTPS 域名；如需真机调试本地后端，可用内网穿透/测试域名并配置到合法域名中。

### 1.3 开发者工具导入与验证
1. 微信开发者工具 → 导入项目 → 选择 `miniprogram/` 目录。
2. 首次启动后应自动创建游客会话并加载商品与活动。
3. 管理端：我的 → 商家管理后台 → 管理员登录（使用后台管理员账号密码）；验证扫码上架/拍照上架/发布。
4. **重要**：本仓库环境未安装微信开发者工具，我们只做了静态校验；请在 DevTools 中实际编译一次，并检查基础库 ≥ 2.17（`wx.showModal` 可编辑、`wx.chooseMedia`、`wx.scanCode` 等 API 的兼容性）。

### 1.4 微信登录（真实）
- 小程序：`POST /api/auth/wechat/mini`（wx.login code → jscode2session）；H5 微信内：公众号 OAuth（`/api/auth/wechat/oauth/start`、callback、`/api/auth/wechat/exchange`）。
- 不再有游客兜底；未配置 AppID/Secret 或微信接口失败会直接报错。
- H5 商城只能在微信内打开并登录；管理后台/发布确认页不受限。完整流程见 [WECHAT_PAY_SETUP.md](WECHAT_PAY_SETUP.md)。

---

## 2. 小程序发布（扫码确认 + 微信 CI 上传 + 微信审核）

需求中的「管理员扫码即可实现上架，微信审核通过后即可用」由 **发布中心** 实现：
**创建发布二维码 → 管理员扫码确认 → 上传代码 → 微信审核 → 审核通过后上线**。

### 2.1 开发者权限与代码上传密钥
1. 用**拥有开发者权限**的微信号登录微信公众平台。
2. 开发管理 → 开发设置 → 小程序代码上传 → 生成/下载**代码上传密钥**（`private.<appid>.key`）。
3. 在同一页面把服务器公网出口 IP 加入「小程序代码上传 IP 白名单」。
4. **没有 IP 白名单或密钥权限，上传会被微信拒绝**；这不是本系统能绕过的。
5. 上传密钥放在仓库外，例如 `/etc/xingji/private.wx.key`，权限 `chmod 600`、属主为运行 Node 的用户。

### 2.2 后台配置（真实上传）

在管理后台 → **系统设置 → 小程序与发布** 中填写（保存即生效；以下为环境变量名，仅作初始默认值兜底）：
```dotenv
RELEASE_MODE=wechat-ci
RELEASE_AUTO_APPROVE=false            # 对 wechat-ci 无意义，保留 false
PUBLIC_BASE_URL=https://mall.example.com
WECHAT_APPID=wx1234567890abcdef
WECHAT_APP_SECRET=...                 # 可选，仅小程序登录时需要
WECHAT_CI_PRIVATE_KEY_PATH=/etc/xingji/private.wx.key
# 可选：WECHAT_CI_PROJECT_PATH=/srv/xingji/miniprogram
# 可选：WECHAT_CI_ROBOT=1
```
并在服务器上安装 `miniprogram-ci`（本项目放在 server 的 devDependencies 以避免生产依赖审计引入其旧版传递依赖）：
```bash
cd /srv/xingji
npm install --no-save miniprogram-ci@2.1.31
# 或：npm install -D -w server miniprogram-ci@2.1.31
```
> `releaseModeInfo.wechatCi.ciInstalled` 会检测依赖是否可用；发布页的检查清单也会显式提示缺失项。`npm ci --omit=dev` 后若未额外安装，发布任务会失败并给出明确错误，不会伪装成功。

### 2.3 操作流程
1. 管理后台 → 小程序发布 → 填版本号（如 `1.2.0`）与发布说明 → **生成发布二维码**。
2. 发布二维码内容为 `{PUBLIC_BASE_URL}/#/release-confirm?token=<一次性令牌>`：
   - 用管理员微信扫一扫（推荐在已登录管理后台的手机上打开）；
   - 或在电脑上点击「在本机打开确认页」模拟扫码。
   - 二维码/链接默认 15 分钟过期；**服务端仅保存令牌 SHA-256**，确认链接泄露风险窗口有限。
3. 确认页要求管理员身份：
   - 已登录管理后台（同浏览器/已登录）→ 直接看到「确认发布」；
   - 未登录 → 在确认页输入管理员账号密码后确认。
   - 也支持拥有管理员身份的微信在小程序管理端「扫码确认发布」中扫码（调用 `POST /api/releases/confirm`）。
4. 确认后：
   - 发布中心后台任务调用 `miniprogram-ci` 上传 `miniprogram/` 到微信开发版本；
   - 状态变为「已上传 · 待提交审核」，页面显示下一步指引。
5. **提交审核（必须在微信公众平台操作）**：
   - 登录 mp.weixin.qq.com → 管理 → 版本管理 → 开发版本 → 提交审核；
   - 填写功能页面/类目/隐私协议等，等待微信审核（通常数小时到数天，以微信实际为准）。
   - 审核通过后，微信会自动把该版本发布上线。
6. 回到本系统「发布中心」→ 对应任务点击 **标记为已上线**，同步发布状态并写日志/审计。
   - 因微信不向普通自建小程序提供「审核状态实时查询」的公开接口（第三方平台代开发场景除外），这一步由管理员确认后点击，属于有意的设计边界，不是自动轮询微信。
7. 若上传失败/审核驳回：日志与错误会显示在任务卡片；修复后重新创建发布任务（生成新二维码）。

### 2.4 发布模式（生产仅真实上传）
- 生产/开发环境固定为 `wechat-ci`：`miniprogram-ci` 上传开发版本；管理员在微信公众平台提交审核；审核通过后回后台标记上线。
- 原 `mock` 发布只在 `NODE_ENV=test` 的自动化测试中保留，用于测试发布确认/状态流转；生产后台不再提供模拟发布入口。
- 小程序管理端用 `wx.scanCode` 扫商品条码/二维码或拍照，可 AI 生成详情页并发布到商城；这与「扫码确认小程序版本发布」是两条不同链路。

---

## 3. 企业微信 Bot 智能体（企业微信「智能机器人」· 官方 Bot API）

> 微信个人号的「微信 ClawBot」是通过腾讯 iLink 协议的另一个产品，单独接入方式见 [WECHAT_CLAWBOT.md](WECHAT_CLAWBOT.md)。本节只说明企业微信「智能机器人」通道（老板在微信里通过企业微信/微信插件使用）。

本系统的企业微信 Bot 以**企业微信「智能机器人」**为主通道，按官方接口实现。参考文档：

- [开发前必读（智能机器人）](https://developer.work.weixin.qq.com/document/path/101805)
- [长连接](https://developer.work.weixin.qq.com/document/path/101463)
- [接收消息（智能机器人，回调/长连接）](https://developer.work.weixin.qq.com/document/path/100719)
- [接收消息（URL 回调加密格式）](https://developer.work.weixin.qq.com/document/path/101842)
- [回调和回复的加解密方案](https://developer.work.weixin.qq.com/document/path/101033)
- [自建应用与智能机器人的对接（open_userid 转换）](https://developer.work.weixin.qq.com/document/path/101521)

> **重要更正（相对早期版本）**：此前版本把「企业微信自建应用 + 在对话中发送 6 位绑定码」当成了微信 Bot，这不符合智能机器人官方接口。现已修正为：
> 1. 微信 Bot 主通道改为**企业微信智能机器人**（官方 Bot API）；自建应用仅作为可选辅助（主动应用消息 / 兼容旧配置 / userid 转换）。
> 2. **不存在**「绑定 123456」「生成绑定码」之类的对话内绑定流程；企业微信智能机器人官方没有这个接口。
> 3. 发送者身份由平台通过签名回调 / 长连接给出的 `from.userid` 提供；绑定流程改为**管理员在后台确认这个官方身份**。
> 4. 官方 API 模式二选一：**长连接**（BotID + Secret，无需公网，推荐）或 **URL 回调**（Token + EncodingAESKey，需要公网 HTTPS）。

### 3.0 三种企业微信入口的区别

| 入口 | 能否接收用户消息 | 在本项目中的用途 |
|---|---|---|
| 消息推送（原群机器人 / Webhook） | 否，只能往群里推送 | 仅作为 `BOT_WEBHOOK_URL` 单向通知，**不是**双向 Bot |
| 自建应用 | 应用内单聊（XML 加密回调） | 可选：主动应用消息、兼容旧配置、`open_userid → userid` 转换 |
| **智能机器人（推荐）** | 单聊；群聊中 @ 机器人 | **微信 Bot 主通道**：API 模式二选一（长连接 / URL 回调） |

### 3.1 创建智能机器人（创建者身份很重要）

1. 登录[企业微信管理后台](https://work.weixin.qq.com/) → **智能专区 → 智能机器人** → 创建机器人（如「星集 AI 店长」）。
2. **建议由企业超级管理员创建（或使用企业主体创建的企业机器人）**。官方收到的 `from.userid` 规则：
   - 智能机器人创建者为企业超级管理员：`from.userid` 为**明文 userid**；
   - 创建者为普通成员：`from.userid` 为企业主体下的**加密 userid（open_userid，常以 `wo` 开头）**。
   - 成员在客户端「个人创建」的机器人可能仅创建者本人可用（官方帮助中心限制）。若希望老板/多人稳定使用，请让超级管理员在管理后台创建企业机器人并配置可见范围。
3. 在机器人详情页开启 **API 模式**，二选一：**长连接** 或 **设置接收消息回调地址**（见 3.2 / 3.3）。两种方式只能开一种；切换后另一种失效。
4. 本系统出于经营数据安全，**只接受单聊指令**：群聊里 @ 机器人会收到「请在企业微信里单聊使用」的提示，不执行查询或写操作。官方智能机器人支持群聊，这是本系统的产品安全选择，不是接口限制。

### 3.2 方式 A：长连接（推荐，无需公网）

1. 机器人详情页 → API 模式 → 选择 **长连接**，复制 **BotID** 与 **Secret**（长连接专用密钥，与 URL 回调的 Token/EncodingAESKey 不同）。
2. 在管理后台 → **系统设置 → 微信 Bot** 中把「智能机器人接入模式」设为「长连接」，填入 BotID / Bot Secret（保存后自动重连，无需重启）；以下环境变量名仅作初始默认值兜底：
```dotenv
WECOM_BOT_MODE=long_connection
WECOM_BOT_ID=<BotID>
WECOM_BOT_SECRET=<Secret>
# 私有化部署才需要；公有云留空，默认 wss://openws.work.weixin.qq.com
WECOM_BOT_WS_URL=
```
3. 保存后系统自动建立连接；管理后台 → **Bot 助理 → 微信通道** 会显示「连接：已认证」以及已处理消息数（进程启动时的连接日志也会显示 BotID）。连接由官方 Node SDK [`@wecom/aibot-node-sdk`](https://github.com/WecomTeam/aibot-node-sdk) 维护（自动认证、心跳、重连）。
4. 限制（官方）：**同一个 BotID 同一时间只允许一条有效长连接**，新连接订阅成功会踢掉旧连接。因此本项目必须单实例部署；也不要在另一套环境/调试工具同时连同一个机器人。
5. 长连接模式下，机器人收到消息后本系统通过 `aibot_respond_msg`（流式消息 `stream`，`finish=true`）回复；回复上限与限频遵循官方（单条 6000 字左右，本项目截断到 5500 字符；每会话 30 条/分钟、1000 条/小时）。
6. 长连接模式支持主动推送（`aibot_send_msg`，SDK `sendMessage`），但官方要求**老板先在该单聊里给机器人发过消息**，之后才能主动推送；见 3.6。

### 3.3 方式 B：URL 回调（需要公网 HTTPS）

1. 机器人详情页 → API 模式 → **设置接收消息回调地址**：
   - URL：`https://mall.example.com/api/bot/wecom-bot`
   - 记录随机生成的 **Token** 与 **EncodingAESKey**。
2. 在管理后台 → **系统设置 → 微信 Bot** 中把「智能机器人接入模式」设为「URL 回调」，填入 Token / EncodingAESKey（以及可选的 BotID）；以下环境变量名仅作初始默认值兜底：
```dotenv
WECOM_BOT_MODE=url_callback
WECOM_BOT_TOKEN=<Token>
WECOM_BOT_ENCODING_AES_KEY=<43 位 EncodingAESKey>
WECOM_BOT_ID=<BotID>    # 可选；配置后校验回调的 aibotid 与 BotID 一致
```
3. 官方协议要点（本系统已按此实现）：
   - 保存 URL 时企业微信发起 `GET` 验证；用 `msg_signature/timestamp/nonce/echostr` 验签，AES 解密 echostr 时 **receiveid 传空字符串**（不是自建应用的 CorpID），返回解密后的明文，不能加引号/BOM/换行；
   - 消息回调是 `POST` JSON：`{"encrypt":"..."}`；Query 带 `msg_signature/timestamp/nonce`；
   - 解密后是 JSON：`from.userid`、`chattype`（`single`/`group`）、`msgtype`、`text.content` 等；
   - 被动回复也是**加密 JSON**：外层 `{encrypt, msgsignature, timestamp, nonce}`，明文只支持 **stream 消息**（`{"msgtype":"stream","stream":{"id":"...","finish":true,"content":"..."}}`）；普通 `text` 只能用于欢迎语，不能用于被动回复；
   - 必须在 5 秒内响应；官方会重试；本系统对被拒绝/重复的 `msgid` 做去重（10 分钟内存缓存）；
   - URL 回调模式下**无法主动推送**日报/告警；如需主动推送，请使用长连接 + 老板先对话，或配置自建应用消息 / Webhook（3.6）。
4. 若同时存在长连接与 URL 回调两套凭据，请用 `WECOM_BOT_MODE` 明确指定；未指定时默认：有 BotID+Secret 选长连接，否则有 Token+AESKey 选 URL 回调。
5. **不要与自建应用配置混用**：自建应用回调是 `GET/POST /api/bot/wecom`（XML、receiveid=CorpID、使用 `WECOM_TOKEN` 与 `WECOM_ENCODING_AES_KEY`）；智能机器人是 `/api/bot/wecom-bot`（JSON、receiveid 为空、使用 `WECOM_BOT_TOKEN` 与 `WECOM_BOT_ENCODING_AES_KEY`）。两套 Token/Key 不能互换。

### 3.4 绑定老板微信（管理员确认官方身份，不在对话内发绑定码）

智能机器人没有「绑定码」接口。机器人只知道官方在回调/长连接里给出的 `from.userid`；本系统把它作为唯一身份依据。绑定流程如下：

1. **老板先发消息**：在微信/企业微信里打开「星集 AI 店长」单聊，发送任意消息（例如「帮助」）。此时身份尚未授权，机器人不会执行任何查询/写操作，只回复「等待管理员在后台确认」。
2. **管理员确认**：管理员登录电脑后台 → **Bot 助理 → 微信身份绑定 → 刷新通道状态**（页面每 8 秒也会自动刷新）。「待确认身份」会显示：通道、官方 `externalId`（即 `from.userid` 或中继的 `from`）、最近一条消息摘要、消息数、最后时间。
3. **点击「确认绑定」**：该官方身份被绑定到当前登录的管理员账号，写审计日志；待确认记录删除。老板再发送「帮助」「今日日报」「库存预警」等即可正常使用。
4. **解绑**：在「已绑定身份」右侧点击删除图标。解绑立即生效；该身份下次发消息会重新进入待确认列表。
5. **可选：自动授权（后台系统设置 / 环境变量）**：在 **系统设置 → 微信 Bot** 中填写以下同名字段，保存后新身份首次发消息自动绑定；环境变量仅作初始默认值：
```dotenv
# 二选一或都填（按机器人实际返回的身份类型填写）：
WECOM_OWNER_USERID=<老板明文 userid>
WECOM_OWNER_OPEN_USERID=<机器人返回的加密 userid / open_userid>
# 中继通道（from 由桥接服务提供）：
BOT_RELAY_OWNER_ID=<老板的微信/桥接稳定 ID>
```
   - 若智能机器人返回加密 `open_userid`，你可以直接把该值填入 `WECOM_OWNER_OPEN_USERID`，无需转换，也无需配置自建应用；
   - 若希望用明文 `WECOM_OWNER_USERID` 自动匹配，则需额外配置自建应用 `WECOM_CORP_ID / WECOM_AGENT_ID / WECOM_SECRET`，并确保老板在该自建应用的可见范围内；本系统会调用官方 `POST /cgi-bin/batch/openuserid_to_userid`（文档 101521）转换后再比对。转换失败不影响管理员在后台手动确认原始身份。
6. **测试环境**：Bot 模拟器与「模拟新身份消息」仅在 `NODE_ENV=test` 下可用（生产界面隐藏、接口返回 410）；生产环境请用真实企业微信消息完成「待确认 → 确认绑定 → 解绑」。
7. **旧版本兼容**：`POST /api/admin/bot/bind-code` 与 `绑定 123456` 流程已删除；历史上已存在的绑定记录（例如自建应用通道 `wecom`）仍可继续使用，可在后台解绑或通过清理 `bot_bindings` 重新授权。请确认前端已重新构建，避免看到旧版绑定码文案。
8. **通道标识**：智能机器人（长连接或 URL 回调）统一记为通道 `wecom_bot`；自建应用为 `wecom`；通用中继为 `relay`。管理员确认绑定和「待确认身份」列表会显示具体通道。

### 3.5 支持的消息与指令
**查询**（Bot 助理页的后台模拟器可直接体验以下全部指令）
- `今日日报` / `经营数据` / `今天生意怎么样`：经营概览、活动、库存/SKU、安全与 AI 建议
- `订单` / `最近成交` / `待支付`：今日订单概览 + 最近订单
- `会员` / `新增用户`：会员概览 + 邀请达人
- `库存预警` / `缺货`：低库存清单 + 热销 TOP3
- `活动效果` / `活动列表`：各活动今日/累计参与
- `服务器状态` / `看门狗`：实时内存/磁盘/事件循环/数据库/错误计数/看门狗状态
- `安全巡检`：立即执行一次快速安全巡检并返回报告
- `查看告警`：未处理告警列表

**写操作（写审计日志）**
- `上架 商品名称 价格 59.9 库存 80`：解析名称/价格/库存（价格与库存可省略），调用 AI 上架服务并发布上架；回复商品 ID、售价、库存、详情页与比价摘要。示例：`上架 白桃乌龙冷泡茶 价格 49.9 库存 80`
- `调价 商品名 到 119` / `调价 山茶花精华油 119`：按商品名模糊匹配（多个候选会列出让老板说得更精确）；更新售价。
- `暂停活动 大转盘` / `开启活动 推三返一` / `关闭活动 抽奖` / `暂停排队`：按活动名称或类型别名匹配并启停。
- `处理告警 3`：将指定告警标记为已处理。

**自由问答**：未命中的问题若配置 `AI_API_KEY`，会携带当日经营数据 + 最新安全摘要调用大模型回答（200 字内、不编造数据）；未配置时返回帮助菜单。写操作不会交给大模型自由执行，仅使用确定性指令解析，避免误操作。

**帮助**：`帮助` / `菜单` / `?`。

### 3.6 通知与主动推送

在 **系统设置 → 微信 Bot** 中配置自建应用消息、智能机器人、通知 Webhook；保存即生效（长连接需已认证）。`notifier.notifyOwner` 的通道优先级：
1. **企业微信自建应用消息**（可选；`WECOM_CORP_ID / AGENT_ID / SECRET`，Markdown，单条约 4096 字节，分片发送）；
2. **智能机器人长连接主动推送**（`aibot_send_msg` / SDK `sendMessage`，仅 `WECOM_BOT_MODE=long_connection` 且连接已认证时可用；**官方要求老板先在该单聊里给机器人发过消息**；URL 回调模式不可用）；
3. **通用 Webhook**（`BOT_WEBHOOK_URL`）；
4. 生产环境都未配置/失败时，以 `failed` 状态（`unconfigured` 通道）写入后台消息中心；只有 NODE_ENV=test 自动化测试会出现 `simulated`。

- 推送内容：每日 09:00 AI 经营日报；每日 08:30 深度巡检发现严重/高风险时提醒；看门狗告警（首次、升级、冷却期满提醒）与恢复通知；手动巡检/手动推送。
- 通知状态：`sent`（通道 API 接受）、`failed`（含错误摘要，生产未配置通道也记录为 failed）；`simulated` 仅测试夹具产生。`sent` 不代表老板已读。
- 长连接主动推送需要目标身份：优先使用已绑定的 `wecom_bot` 身份（`from.userid`），否则使用 `WECOM_OWNER_OPEN_USERID` / `WECOM_OWNER_USERID`。若没有绑定或老板没发过消息，会回退到 Webhook；两者都无则失败并留痕。
- 网页/脚本也可以通过通用 Webhook 接收 JSON：
```json
{ "msgtype": "markdown", "markdown": { "content": "..." }, "title": "...", "content": "...", "kind": "daily_report", "source": "xingji-mall", "sentAt": "..." }
```
（企业微信群机器人 Webhook 直接识别 `msgtype` + `markdown` 字段，可直接填入 `BOT_WEBHOOK_URL`。）

### 3.7 通用 Bot 中继（个人微信桥接 / 第三方平台）
适用于自建微信机器人网关、WeChatFerry、Gewechat 等第三方桥接服务（请自行评估合规与稳定性）。在 **系统设置 → 微信 Bot** 中填写「Bot 中继 Token」「中继老板身份（可选）」并保存（留空 Token 即关闭中继入口）；以下环境变量名仅作初始默认值兜底：
```dotenv
BOT_RELAY_TOKEN=<openssl rand -hex 24>
# 可选：老板的桥接身份，配置后首次发消息自动授权
BOT_RELAY_OWNER_ID=
```
桥接服务把收到的消息 POST 到：
```bash
curl -s https://mall.example.com/api/bot/relay \
  -H "Authorization: Bearer $BOT_RELAY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"from":"boss-wechat-id","text":"今日日报"}'
# => {"reply":"...","intent":"report","bound":false}  # 首次为待确认身份；管理员确认后 bound:true
```
- `from` 是桥接侧提供的稳定用户标识（同一发送者保持一致）。
- **绑定方式与智能机器人相同**：未授权的 `from` 首次发消息会被记录为待确认身份；管理员在后台 Bot 助理确认后生效；或者配置 `BOT_RELAY_OWNER_ID` 自动授权。**不需要也无法在对话中发送绑定码。**
- 中继渠道的身份由桥接服务提供，并非微信官方签名；请保护 `BOT_RELAY_TOKEN`、使用 HTTPS，并只让可信桥接服务接入。未配置 `BOT_RELAY_TOKEN` 时入口关闭（503）。
- 中继为请求-响应同步模式；长回复（如日报/巡检报告）由桥接服务负责展示/分段。

### 3.8 常见问题
- **智能机器人发消息没回复 / 后台显示未认证**：检查 `WECOM_BOT_MODE`、`WECOM_BOT_ID`、`WECOM_BOT_SECRET` 是否正确；Bot 助理页查看连接状态与最近错误；长连接同一 BotID 同时只能一处连接，确认没有其他环境/工具占着连接；修改凭据后重启服务。
- **URL 回调保存失败**：确认 `WECOM_BOT_MODE=url_callback`、`WECOM_BOT_TOKEN`/`WECOM_BOT_ENCODING_AES_KEY` 与企微后台一致；URL 为 `https://你的域名/api/bot/wecom-bot`；GET 验签解密时 receiveid 为空；不要把自建应用的 Token/Key 与智能机器人的混用。
- **老板发消息后提示「等待管理员在后台确认」**：这是正确的首次流程，管理员到 Bot 助理 → 微信身份绑定 → 待确认身份中点击「确认绑定」即可。
- **`from.userid` 是 `wo...` 加密串**：机器人由非超级管理员创建时会返回企业主体加密 userid。可以直接绑定这个原始 ID（无需解密），或把该值填到 `WECOM_OWNER_OPEN_USERID`；如要与明文 `WECOM_OWNER_USERID` 自动匹配，配置自建应用与可见范围后使用官方 `openuserid_to_userid` 转换（3.4）。
- **个人创建的机器人只有创建者能用**：这是企业微信对个人创建机器人的限制；请让超级管理员在管理后台创建企业智能机器人。
- **群里 @ 机器人不执行指令**：本系统有意限制只允许单聊，避免经营数据泄露到群成员；请在单聊中使用。
- **通知/日报没收到**：Bot 助理查看通知通道；长连接主动推送需要老板先和机器人聊过天；URL 回调模式没有主动推送；可配置企业微信自建应用消息或 `BOT_WEBHOOK_URL`。
- **非文字消息（图片/文件/语音）**：语音使用官方转写文本；图片/文件/视频只会被记录为待确认身份（如未绑定）或返回帮助，不解析图片内容；商品拍照上架请在管理后台或小程序管理端使用。
- **仍看到「绑定 123456」或「生成绑定码」**：确认已重新执行 `npm run build` 并重启服务，页面来自新版本；旧接口 `/api/admin/bot/bind-code` 已移除。
- **重复回复/连接互踢**：本系统必须单实例；同一 BotID 不要同时连接多个客户端；检查是否有旧进程或测试环境连着同一机器人。

---

## 4. AI 大模型（OpenAI 兼容）

在管理后台 → **系统设置 → AI 与比价** 中配置（API Key 只写不读；保存后立即生效）。以下环境变量名仅作初始默认值兜底：
```dotenv
AI_API_KEY=sk-...
AI_BASE_URL=https://api.openai.com/v1
AI_MODEL=gpt-4o-mini
AI_VISION_MODEL=gpt-4o-mini
AI_TIMEOUT_MS=45000
```
- 任何 OpenAI 兼容 `/chat/completions` 的服务均可：OpenAI、DeepSeek、通义千问兼容端点、Azure OpenAI 兼容网关等（以服务商支持 JSON/视觉为准）。
- 上架：配置后使用模型生成标题/卖点/详情页/价格；带图片时使用 `AI_VISION_MODEL`；输出经过服务端白名单清洗，失败自动回退本地模板。
- Bot 自由问答：使用 `AI_MODEL`，带经营上下文；超时 15 秒；失败回退帮助。
- 安全边界：不会把管理员密码、JWT、企微 Secret 等发给模型；发送的经营数据为汇总指标；发送的图片为用户上传的商品照片/现有商品本地图片。请遵守模型服务商的数据处理条款。
- 未配置 `AI_API_KEY`：AI 上架直接返回错误（系统设置中会提示），Bot 无自由问答；不再回退到本地模板假装 AI。仅 `NODE_ENV=test` 的自动化测试保留本地规则生成。
- **真实性提示**：模型生成的文案/价格/比价解读需人工核对后发布；系统在界面与详情页 footer 标注 AI 辅助生成。

---

## 5. 比价数据（待接入授权数据源）

生产/开发环境**不再使用模拟行情**：如果未接入真实 provider，比价功能会明确返回「比价数据源尚未接入」，不会生成任何伪造报价；仅 `NODE_ENV=test` 的自动化测试使用 `simulated` 连接器。

接入真实比价：
- 已实现 `authorized_http` provider：在后台「系统设置 → AI 与比价」填写授权比价 API 地址、API Key、超时，生产环境固定使用该真实接口；契约与错误行为见 [PRICE_COMPARE_API.md](PRICE_COMPARE_API.md)。
- 拿到你的 API 文档后，只需按文档调整 `authorizedHttpProvider` 的请求体与 `normalizeAuthorizedQuote` 的字段映射。
- 未配置接口/上游失败/无有效报价时明确报错或跳过比价，不生成任何伪造行情；`simulated` 仅 `NODE_ENV=test` 可用。
- 数据源授权：使用官方开放平台/电商联盟 API 或已获授权的比价服务；不要用未授权爬虫抓取用户端价格。

---

## 6. 微信支付（APIv3 JSAPI，已切换为真实实现）

生产已移除模拟支付：预下单、JSAPI 支付参数签名、回调验签/AES-GCM 解密、金额核对、事务结算与幂等均已实现；配置与联调步骤见 [WECHAT_PAY_SETUP.md](WECHAT_PAY_SETUP.md)。

当前未包含：退款、账单下载/对账、分账、支付前库存预占/超卖自动退款。上线前必须完成真实 0.01 元支付联调并补齐这些流程。

---

## 7. 上线前微信侧检查清单
- [ ] `miniprogram/config.js` 的 `BASE_URL` 为 HTTPS 正式域名，且已在服务器域名（request/uploadFile/downloadFile）中配置。
- [ ] `project.config.json` 的 AppID 为正式 AppID。
- [ ] 小程序隐私协议、用户信息收集说明、类目、ICP 备案等符合微信要求。
- [ ] 上传密钥权限 600、服务器 IP 在白名单；如使用自建应用主动消息，其服务器 IP 在企微应用可信 IP 中；智能机器人长连接/URL 回调不需要企微可信 IP，但 URL 回调需公网 HTTPS 与域名备案校验。
- [ ] 已在后台「系统设置」检查所有生产参数（真实 AI Key、微信登录/支付、企微/Bot、小程序 API 地址、授权比价 API、发布/运费/看门狗阈值等）；`.env` 只保留启动级参数与初始默认值，密钥字段不回显。
- [ ] 微信 Bot 按官方智能机器人配置：`WECOM_BOT_MODE` 与凭据匹配（长连接 `WECOM_BOT_ID/SECRET`，或 URL 回调 `/api/bot/wecom-bot` + `WECOM_BOT_TOKEN/ENCODING_AES_KEY`，二选一）；机器人由超级管理员创建；确认没有遗留的测试绑定（Bot 助理页可解绑）。
- [ ] `PUBLIC_BASE_URL` 公网 HTTPS 可达，发布二维码可被手机扫描；Nginx 转发 `/api/bot/wecom-bot` 与 `/api/bot/wecom` 时不要改写路径、不要缓存、不要拦截 JSON/XML POST 请求体。
- [ ] 管理员密码已改、`JWT_SECRET` 强随机、`BOT_RELAY_TOKEN` 视需要保留；旧演示数据/演示账号已清理，数据目录权限受限。
- [ ] 已完成一次真实微信 CI 上传并在微信公众平台提交审核（生产不再提供 mock 发布；mock 仅存在于 NODE_ENV=test 的自动化测试）。
- [ ] 真实支付未接入前，商城应作为演示/内部系统使用，或替换支付后再对外开放交易。
