# 星集通用行业应用底座 v0.1.1 + AI 定制开发助手

简体中文 | [English](README.en.md)

[![CI](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/actions/workflows/ci.yml)
[![CodeQL](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/actions/workflows/codeql.yml)
[![Latest release](https://img.shields.io/github/v/release/v4cmfzcvdd-lab/xingji-universal-base?sort=semver)](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/releases)
[![License](https://img.shields.io/badge/license-Apache_2.0-blue.svg)](LICENSE)

> **一套可自托管的微信生态 AI 商城，也是给商城装上的 AI 定制开发助手。**
> 从拍照 / 条码到上架，从经营查询到改代码：AI 每一步都有计划、沙箱、测试、diff 和人工确认，不直接碰生产环境。

**不是又一个商城模板。** 项目从完整的星集优选 AI 商城抽离：**Express + SQLite** 后端，**React + Vite** 的 H5 商城与管理后台，原生微信小程序；内置 AI 全流程上架、图片工作室、微信 ClawBot、运维 Agent、推三返一 / 抽奖活动、订单 / 会员 / 支付，以及一个 **可审计、可验证、可回滚的 AI 定制开发助手**。

源码自托管：域名、数据、管理员账号和二次开发都由你自己掌控。

<p align="center">
  <img src="docs/screenshots/admin-dashboard.png" alt="管理后台经营驾驶舱（演示数据）" width="49%" />
  <img src="docs/screenshots/admin-listing.png" alt="AI 上架（演示数据）" width="49%" />
</p>
<p align="center">
  <img src="docs/screenshots/ai-dev-plan.png" alt="AI 定制开发：改动计划" width="49%" />
  <img src="docs/screenshots/ai-dev-review.png" alt="AI 定制开发：验证结果与 diff 审核" width="49%" />
</p>

> 截图使用演示数据，仅用于展示界面。

## 30 秒看懂

- **完整商城底座**：三端页面 + 后台，订单、会员、库存、优惠券、积分、邀请、抽奖活动、微信登录 / 支付、小程序发布，一套跑通。
- **AI 真的能干活**：拍照 / 条码 → 标题、卖点、详情和价格 → 人工核对 → 上架；管理后台和微信 ClawBot 都能触发。
- **AI 改代码有护栏**：自然语言需求 → 改动计划 → 人工确认 → 隔离沙箱受限改码 → `npm test` + `npm run build` → 审 diff → 确认发布 → 回滚。
- **不只是聊天**：远程 `/mcp` 端点、企业微信 Bot、运维 Agent、看门狗、备份和审计日志已经接好。

**适合**：想在微信生态里交付商城、希望把 AI 用进运营和二次开发的独立开发者 / 小团队。  
**先说明**：微信登录、支付、小程序 CI 发布、AI 模型和企业微信 Bot 需要你自备真实账号并联调；没有配置时会明确提示，不会伪造成功。

想看实际界面？[截图目录](docs/screenshots/README.md) 有 33 张真实运行截图；想马上跑起来，直接去 [5 分钟本地体验](#5-分钟本地体验无需微信凭据)。

## 目录

- [30 秒看懂](#30-秒看懂)
- [功能一览](#功能一览)
- [架构概览](#架构概览)
- [目录结构](#目录结构)
- [快速开始](#快速开始)
- [测试与构建](#测试与构建)
- [配置说明](#配置说明)
- [AI 定制开发助手](#ai-定制开发助手)
- [远程 MCP 接入](#远程-mcp-接入)
- [文档索引](#文档索引)
- [贡献、安全与许可证](#贡献安全与许可证)
- [已知限制](#已知限制)

## 功能一览

| 模块 | 能力 |
|---|---|
| **商城 H5** | 首页、商品详情（详情页设计渲染）、购物车、结算、订单、个人中心、邀请与活动页；Hash 路由，由后端同域托管。 |
| **管理后台** | 经营驾驶舱、AI 上架、商品管理、活动中心、订单管理、Bot 助理、运维安全、小程序发布、系统设置、AI 定制开发。 |
| **原生微信小程序** | 商城端（首页、商品、活动、购物车、结算、订单、个人中心）+ 管理端（管理员登录、AI 上架核对）；与 H5 共用同一套 API。 |
| **AI 全流程上架** | 条码、品名、备注、商品照片（视觉模型）→ 标题 / 卖点 / 详情页设计 / 价格区间 → 人工核对 → 确认售价后发布。生产环境未配置模型或调用失败会明确报错，不回退本地模板。 |
| **图片工作室** | 商品主图 AI 精修；本地排版生成 3 张详情图（卖点 / 细节 / 场景），写回商品图库与详情页。 |
| **同品牌同款比价** | 调用后台配置的授权比价 API（`authorized_http`），按品牌 / 型号 / 规格 / 条码过滤同款并剔除跨品牌与相似款；未配置或上游失败时明确报错，不伪造行情。 |
| **微信 ClawBot（iLink）** | 管理后台生成二维码 → 管理员微信扫码绑定；长轮询收发消息；微信里发图 AI 上架、修图 / 3 张详情图、查库存、确认价格；未命中固定指令的自然语言交给内置运维 Agent。 |
| **内置运维 Agent** | 复用 OpenAI 兼容 function calling，内置 11 个系统工具（经营概览、日报、订单、库存、活动、服务器、安全报告、立即巡检、告警列表、处理告警、受控安全修复）；工具调用写审计日志。 |
| **安全巡检 / 看门狗** | 安全巡检评分与告警、实时看门狗（堆 / RSS / 磁盘 / 事件循环 / DB / 5xx）、告警冷却与恢复、每日备份（默认保留 14 份）、经营日报、进程外看门狗、受控安全修复、审计日志。 |
| **推三返一 + 抽奖** | 可配置参与条件（指定商品 / 累计已支付门槛）与最多 20 档阶梯奖励（比例或固定金额）；逐档到账、自动排队、满额后 24 小时倒计时、每人手动抽奖一次；支持奖品公开 / 隐藏两模式与奖金池。 |
| **活动引擎** | 插件化：大转盘 `wheel`、抽奖 `lottery`、排队 `queue`、推三返一 `referral`；可视化活动配置、次数 / 奖池 / 库存管理与后台操作。 |
| **商城订单 / 会员 / 营销** | 商品 / 分类 / 库存、购物车、结算与订单；满减 / 折扣 / 免邮券；积分、余额、邀请码与推荐关系。 |
| **微信登录与微信支付** | 公众号 OAuth（`snsapi_base` → 一次性 ticket → 会员 JWT）、小程序 `jscode2session`；微信支付 APIv3 JSAPI 预下单、`paySign`、回调验签 + AES-256-GCM 解密 + 金额 / 商户 / AppID 校验、事务内幂等结算、主动查单兜底。需要自备真实商户凭据并联调。 |
| **企业微信 Bot** | 企业微信智能机器人长连接（官方 SDK）或 URL 回调；自建应用回调、通用中继、通知 Webhook；身份由管理员在后台确认绑定。 |
| **小程序发布** | 发布令牌 + 扫码确认页；生产固定走 `miniprogram-ci` 上传（按 [docs/WECHAT_SETUP.md](docs/WECHAT_SETUP.md) 单独安装）；上传前注入 API 地址、上传后恢复；提交审核在微信公众平台完成。 |
| **系统设置中心** | 7 组设置后台化：基础与运营、AI 与比价、小程序与发布、微信登录与支付、企业微信 Bot 与通知、安全与访问、运维、定时与看门狗；密钥只写不读，保存后热应用。 |
| **AI 定制开发助手**（v0.1.0） | 自然语言需求 → 真实模型生成改动计划 → 人工确认 → 隔离沙箱内用受限文件工具改码 → `npm test` + `npm run build` → 审核 diff → 显式确认发布 → 回滚。 |
| **远程 MCP**（v0.1.0） | `/mcp` Streamable HTTP（JSON-RPC 2.0）端点：只读经营数据 + AI 定制开发闭环工具。 |

## 架构概览

```
H5 商城 / 管理后台（React 18 + Vite 6 + TypeScript，HashRouter）
原生微信小程序（miniprogram/）
企业微信 Bot / 微信 ClawBot / 通知 Webhook
                         │ HTTPS / JSON
                         ▼
              Nginx（TLS 终止 / 反向代理，可选）
                         │
                         ▼
   Node.js ≥ 20.9 · Express 4 · better-sqlite3（单进程、WAL）
     ├─ /api                    商城 / 会员 / 后台 / Bot API
     ├─ /api/admin/ai-dev       AI 定制开发助手（管理员 JWT）
     ├─ /mcp                    远程 MCP（Streamable HTTP）
     └─ /                       静态站点（web/dist、uploads、static）
                         │
        SQLite（DATA_DIR/xingji.db）+ uploads/ + backups/ + ai-dev/
                         │
   OpenAI 兼容模型 · 微信 OAuth / 微信支付 APIv3 · 企业微信 · 授权比价 API
```

| 层 | 技术 |
|---|---|
| 后端 | Node.js ≥ 20.9（ESM）、Express 4、better-sqlite3、jsonwebtoken、helmet、express-rate-limit、sharp、multer |
| 前端 | React 18、React Router（HashRouter）、Vite 6、TypeScript 5.7、lucide-react、qrcode、@zxing/browser |
| 小程序 | 原生 WXML / WXSS / JS（`miniprogram/`） |
| 数据 | SQLite（WAL）、单文件数据库；上传文件与备份位于 `DATA_DIR` |
| 测试 | `node:test` + `supertest`（独立临时 `DATA_DIR`，不触碰真实数据） |

部署形态为**单进程、单实例**：调度器、看门狗、定时任务都在 Node 进程内，SQLite 是唯一数据源。

## 目录结构

```
.
├── server/                     Express + SQLite 后端（npm workspace）
│   ├── src/
│   │   ├── app.js              Express 组装（helmet、静态资源、路由、错误处理）
│   │   ├── index.js            启动：建库 → 种子 → HTTP → 调度器 → 优雅退出
│   │   ├── config.js / db.js / auth.js
│   │   ├── routes/             public / admin / bot / ai-dev / mcp 路由
│   │   ├── services/           商城、AI 上架、图片工作室、支付、Bot、运维、发布、AI 定制开发等
│   │   ├── activities/         活动引擎与插件（wheel / lottery / queue / referral）
│   │   └── utils/
│   ├── test/                   node:test 后端自动化测试
│   └── public/                 静态占位图等
├── web/                        React + Vite：H5 商城 + 管理后台（npm workspace）
│   └── src/pages/{shop,admin}/
├── miniprogram/                原生微信小程序（商城端 + 管理端）
├── mcp/                        远程 MCP 文档与可选 stdio 桥接脚本
├── deploy/                     systemd / PM2 / Nginx / 进程外看门狗
├── docs/                       技术文档、AI_DEV / MCP 文档与界面截图
├── .env.example                环境变量示例（仅占位符，无真实密钥）
├── package.json                workspaces 与统一脚本
├── CHANGELOG.md
├── CONTRIBUTING.md / CODE_OF_CONDUCT.md / SUPPORT.md
├── SECURITY.md
└── LICENSE                     Apache License 2.0
```

## 快速开始

### 5 分钟本地体验（无需微信凭据）

想先看界面，不配置公众号、微信支付或 AI 模型？在 macOS / Linux 下这样启动本地演示数据和游客入口：

```bash
npm ci
cp .env.example .env
npm run build
NODE_ENV=test SEED_DEMO=true H5_GUEST_ACCESS=true npm start
```

打开 <http://127.0.0.1:8787/#/shop>；管理后台为 <http://127.0.0.1:8787/#/admin/login>，账号和密码使用 `.env` 的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`（首次运行前先改成自己的本地密码）。

> 这三项开关仅用于**本机演示**：会写入演示商品、演示订单和测试用登录入口；**不要用于公网生产环境**。AI 上架和 AI 定制开发还需要在后台配置你自己的模型。正式部署请使用下面的生产步骤。

**要求**：Node.js **≥ 20.9**（本地以 v20.18 验证）、npm 10+；生产建议 Linux + Nginx + HTTPS。无需全局安装依赖。

```bash
npm ci
cp .env.example .env
# 编辑 .env：至少按下表设置生产必需项
npm run build
npm start          # 默认 http://127.0.0.1:8787
```

`npm ci` 会安装 `server`、`web` 两个 workspace 的依赖；`npm run build` 执行 `tsc --noEmit && vite build`，产物输出到 `web/dist`；`npm start` 运行 `server/src/index.js`。

### 必需的环境变量

首次启动按 `.env` 创建数据库与管理员账号。对外环境必须至少确认以下变量（完整示例见 [`.env.example`](.env.example)）：

| 变量 | 说明 |
|---|---|
| `NODE_ENV=production` | 生产模式；会拒绝弱密钥启动并关闭全部测试夹具。 |
| `JWT_SECRET` | 随机且 ≥ 32 位的签名密钥，例如 `openssl rand -hex 32`。生产环境未配置、仍为默认值或不足 32 位会拒绝启动。 |
| `ADMIN_PASSWORD` | ≥ 12 位的独立强密码；未配置、仍为默认值或不足 12 位时生产环境拒绝启动。 |
| `PUBLIC_BASE_URL` | 对外 HTTPS 地址（如 `https://<your-domain>`），用于 OAuth / 支付回调 / 发布二维码 / 邀请链接。 |
| `DATA_DIR` | 运行时数据目录（默认 `data`，相对于仓库根目录）；SQLite、上传、备份、AI 定制沙箱都在其中。 |
| `PORT` / `HOST` | 默认 `8787` / `127.0.0.1`；只在反向代理后监听本机即可。 |

`ADMIN_USERNAME`（默认 `admin`）、`ADMIN_NAME` 可选。**生产模式首次启动只创建管理员账号**，不写入演示商品、订单或游客账号；只有 `NODE_ENV=test` 且显式设置 `SEED_DEMO=true` 时才会写入本地演示数据（勿用于生产）。

本地浏览器预览 H5 商城可在 `.env` 中临时设置 `H5_GUEST_ACCESS=true`（普通浏览器以游客身份进入商城）；正式上线并启用微信公众号授权登录前请改回 `false`。

### 入口

| 入口 | 地址 |
|---|---|
| H5 商城 | `http://127.0.0.1:8787/#/shop` |
| 管理后台 | `http://127.0.0.1:8787/#/admin/login`（用 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 登录） |
| AI 定制开发 | `http://127.0.0.1:8787/#/admin/ai-dev` |
| 健康检查 | `GET http://127.0.0.1:8787/api/health` |

登录后台后，到 **系统设置** 填写小程序 / 公众号 / 微信支付 / AI / 授权比价 / 企业微信 Bot 等参数。系统设置写入数据库并优先于 `.env`，保存后热应用（少数需要重启的项会在保存结果中提示）。

### 开发模式

```bash
npm run dev        # 后端 node --watch + Vite 开发服务（http://127.0.0.1:5173）
npm run check      # npm test && npm run build
npm run assets     # 重新生成演示商品图与小程序 tabBar 图标
```

Vite 开发服务把 `/api`、`/uploads`、`/static` 代理到 `http://127.0.0.1:8787`。

## 测试与构建

```bash
npm test          # 后端自动化测试（node:test）
npm run build     # tsc --noEmit + vite build
npm run check     # 两者依次执行
```

- 在 Node.js 20.18 下，`npm test` 的 **65 项测试全部通过**，`npm run build` 通过；实际结果以 CI 为准。
- 测试使用独立的临时 `DATA_DIR` 与本地 stub（微信接口、支付回调、比价上游、模型响应等），不访问真实商户、不会写入你的数据库。
- `NODE_ENV=test` 专属夹具（游客登录、模拟支付、模拟比价、Bot 模拟器、活动模拟好友、mock 发布、AI stub）在生产环境不启用，生产不提供 `/pay` 模拟接口。
- 真实微信登录 / 支付只在自动化测试中用本地自生成 RSA 密钥与 stub 接口验证代码路径，**不代表已完成真实商户联调**。上线前必须用真实账号完成联调（见「已知限制」）。

## 配置说明

配置分两层，优先级为：**后台「系统设置」（数据库）> `.env` / 环境变量**。环境变量是首次启动的默认值。

### 后台「系统设置」（7 组）

| 分组 | 主要配置 |
|---|---|
| 基础与运营 | 运费、包邮门槛、消费积分、对外访问地址 |
| AI 与比价 | OpenAI 兼容 API Key / Base URL、文本模型、视觉模型、超时；授权比价 API 地址、Key、来源标识 |
| 小程序与发布 | 小程序 AppID / Secret、API 地址、CI 上传密钥路径、项目目录、二维码有效期 |
| 微信登录与支付 | 公众号 AppID / Secret、商户号、APIv3 密钥、商户证书序列号、商户私钥 PEM、微信支付公钥、回调地址 |
| 企业微信 Bot 与通知 | 智能机器人模式 / BotID / Secret / 回调 Token / EncodingAESKey、自建应用、中继、通知 Webhook |
| 安全与访问 | JWT 签名密钥与有效期、跨域白名单 |
| 运维、定时与看门狗 | 每日巡检 / 日报 / 备份时间、看门狗阈值与间隔、依赖审计开关 |

- **密钥只写不读**：后台接口只返回「是否已配置 / 配置来源」，不回显密钥；密钥输入留空表示保持不变，显式清除会回退到环境变量。
- **保存即热应用**：Bot 长连接参数变化会自动重连，定时任务与看门狗会重载；修改 JWT 密钥会让现有会话立即失效，跨域白名单等配置需要重启 Node 后生效（保存结果会提示）。

### 只能由部署环境提供的启动级变量

`NODE_ENV`、`PORT`、`HOST`、`DATA_DIR`、`DB_PATH`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`ADMIN_NAME`、`H5_GUEST_ACCESS`、`MCP_TOKEN`、`AI_DEV_*` 等进程启动前需要的参数。`JWT_SECRET` 可先用环境变量兜底，再在后台修改。

所有变量、默认值与含义见 [`.env.example`](.env.example)。

### 生产安全要求

- 设置 `NODE_ENV=production`、≥ 32 位随机 `JWT_SECRET` 与 ≥ 12 位独立 `ADMIN_PASSWORD`（否则应用拒绝启动）；不要使用仓库中的默认值。
- 通过 Nginx 等反向代理终止 TLS，`HOST` 保持 `127.0.0.1`，防火墙只开放 443；不要直接暴露 Node 端口。
- `.env` 权限设为 600，永不提交到版本库；`DATA_DIR` 与备份目录仅运行用户可读；每日备份之外建议再做异地备份，并定期演练恢复。
- 上线后立即登录后台改密；只填写确实要用的模块凭据；正式启用微信登录后关闭 `H5_GUEST_ACCESS`。
- 微信登录 / 支付 / 小程序 CI 发布 / AI 模型 / 授权比价 / 企业微信 Bot 都需要你自己的真实账号并完成联调；微信支付请用真实小额订单验证回调与结算。
- `MCP_TOKEN` 使用 ≥ 32 位随机值；优先用 `Authorization: Bearer` 头传递；确认不再使用时在 `.env` 中清除并重启。
- 保持单实例部署（SQLite + 进程内定时任务）；把运维安全页的巡检、看门狗、告警与审计日志纳入日常监控。
- AI 生成内容（上架文案、图片、AI 定制改动等）必须人工审核后再发布。
- 更多部署与加固细节见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) 和 [docs/SECURITY.md](docs/SECURITY.md)。

## AI 定制开发助手

管理后台 → **AI 定制开发**（`/#/admin/ai-dev`）；API 前缀 `/api/admin/ai-dev`（需要管理员 JWT）。完整文档见 **[docs/AI_DEV.md](docs/AI_DEV.md)**。

**配置**：在「系统设置 → AI 与比价」填写 AI API Key、Base URL 与**文本模型**。模型必须支持 OpenAI 兼容的 `tools` / `tool_calls`（函数调用）。未配置时状态接口返回 `configured:false`，创建任务返回 `503 AI_NOT_CONFIGURED`，不会产生假任务或沙箱。

**流程**

1. 输入定制需求（4–4000 字）→ 模型生成改动**计划**（理解、步骤、涉及文件、验收标准、风险）→ 状态 `awaiting_plan_approval`。**这一步只写任务表，不改源码**。
2. 管理员点「确认计划，开始实施」→ 状态 `implementing`，才在 `DATA_DIR/ai-dev/task-<id>/sandbox` 创建隔离副本（排除 `node_modules` / `.env` / `data` / `.git`；`node_modules` 以符号链接复用）。
3. 模型只能通过 4 个受限文件工具改代码：`list_files`、`read_file`、`search_files`、`write_file`；**没有 shell，也没有网络工具**。
4. 收集改动文件与 diff 后状态 `validating`，在沙箱内依次运行白名单命令 `npm test` 与 `npm run build`（有超时、输出上限；不继承服务器密钥）。
5. 两项验证都通过且验证期间没有源码漂移 → `ready_for_review`。页面展示改动文件、各验证步骤的 exitCode / 耗时 / 输出摘要与 diff。
6. 管理员审核后点「确认发布」（API 必须 `confirm:true`）→ 发布前校验并备份被改文件 → 原子写回**本任务改动的文件** → `published`。
7. 已发布任务可「回滚到发布前」（`confirm:true`），仅限**最新一次**已发布任务，且要求线上文件仍等于发布后的哈希 → `rolled_back`。

**硬边界**

- 写入只允许白名单文本业务文件（`.js` `.mjs` `.cjs` `.jsx` `.ts` `.tsx` `.html` `.css` `.scss` `.less` `.vue` `.svelte` `.json` `.md` `.txt` `.svg` 等）。
- 禁止修改 `package.json` / lockfile / `.npmrc`、`server/test/**`、`.env*`、密钥凭证、`node_modules`、`.git`、`data` 与隐藏文件；绝对路径、`..`、符号链接逃逸一律拒绝。
- 验证失败、无改动、沙箱或线上文件哈希漂移、未显式确认，均不可发布；发布写回失败会尝试从备份恢复并保持可重试状态。
- 同一时间只允许一个任务在实施 / 验证；服务重启会把未完成的 `implementing` / `validating` 任务标为 `failed`，**不会自动发布**。
- 系统提示固定、文件内容视为不可信数据；密钥不进提示词与日志（输出会做脱敏）。

**重要限制**

- **发布不自动重启 Node 服务**，也不在线上执行构建：发布前端源码后需自行 `npm run build` 并重启服务；后端改动需重启后生效。
- 沙箱是 **DATA_DIR 下的目录副本**，不是容器级隔离；`npm test` / `npm run build` 会以当前进程用户身份执行沙箱内代码。请只让可信管理员使用，并在专用系统用户 / 低权限环境下运行。
- 「确认计划」与实施 / 验证是一个**同步长请求**（默认实施总时限 15 分钟，测试 / 构建各 10 分钟）。反向代理需放宽读超时；也可用任务列表轮询进度，客户端断开不会自动取消任务。
- 模型需支持 `tools` 调用并遵守 JSON 输出约定；验证通过不等于业务效果符合预期，发布前仍应审核 diff。
- 默认最多 24 轮工具调用、单文件读取 / 写入上限 512 KiB、diff 超过 30 万字符会截断；可通过 `AI_DEV_*` 环境变量调整部分限制。

## 远程 MCP 接入

服务内置 **Streamable HTTP** MCP 端点（JSON-RPC 2.0，无状态）：

```
POST https://<your-domain>/mcp
Authorization: Bearer <MCP_TOKEN>
```

也支持 `POST /mcp?token=<MCP_TOKEN>`。在服务器 `.env` 设置随机 `MCP_TOKEN` 并重启；未设置时 `/mcp` 返回 `503`，token 错误返回 `401`。入口：`POST /mcp`（JSON-RPC），`GET /mcp`（需要 token 的元信息 / 探测）。支持 `initialize`、`ping`、`tools/list`、`tools/call`。

提供 10 个受控工具：`xub_status`、`xub_admin_read`（`dashboard` / `products` / `orders` / `activities` / `ops` / `bot` / `releases`）、`xub_ai_dev_status`、`xub_ai_dev_list_tasks`、`xub_ai_dev_get_task`、`xub_ai_dev_create_task`、`xub_ai_dev_approve_plan`、`xub_ai_dev_cancel`、`xub_ai_dev_publish`、`xub_ai_dev_rollback`。

MCP 只暴露**只读经营数据 + AI 定制开发闭环**，没有商品 / 活动 / 设置的写入工具，也没有任意 shell / 文件读写。`approve-plan` 会立即返回 `started`，随后用 `get_task` 轮询结果；`publish` / `rollback` 必须显式传 `confirm: true`。工具调用写审计日志。

初始化示例、工具参数、可选的本机 stdio 桥接方式和安全建议见 **[docs/MCP.md](docs/MCP.md)**。

## 文档索引

| 文档 | 内容 |
|---|---|
| [docs/AI_DEV.md](docs/AI_DEV.md) | AI 定制开发助手：上手指南、API 概览、状态机、安全边界与限制 |
| [docs/MCP.md](docs/MCP.md) | 远程 MCP（Streamable HTTP）接入、工具列表、初始化示例与 stdio 桥接 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 架构、数据表、关键流程与 API 速览（部分早期章节保留历史表述，以源码与本 README 为准） |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | 服务器准备、systemd / PM2、Nginx + HTTPS、进程外看门狗、备份恢复、故障排查 |
| [docs/SECURITY.md](docs/SECURITY.md) | 安全控制、事件响应、已知边界 |
| [docs/WECHAT_SETUP.md](docs/WECHAT_SETUP.md) | 小程序准备与 CI 发布、企业微信 Bot、AI 模型、域名与上线检查 |
| [docs/WECHAT_PAY_SETUP.md](docs/WECHAT_PAY_SETUP.md) | 公众号 OAuth、小程序登录、微信支付 APIv3 配置与联调 |
| [docs/WECHAT_CLAWBOT.md](docs/WECHAT_CLAWBOT.md) | 微信 ClawBot（iLink）扫码绑定、拍照上架、修图、库存与运维对话 |
| [docs/OPS_AGENT.md](docs/OPS_AGENT.md) | 内置运维 Agent 的 11 个工具与安全边界 |
| [docs/PRICE_COMPARE_API.md](docs/PRICE_COMPARE_API.md) | 授权比价 API 契约与适配说明 |
| [docs/ACTIVITY_PLUGINS.md](docs/ACTIVITY_PLUGINS.md) | 活动插件开发指南（新增裂变玩法） |
| [CHANGELOG.md](CHANGELOG.md) | 公开版本变更记录 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 贡献流程、开发约定与 PR 要求 |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | 社区行为准则 |
| [SUPPORT.md](SUPPORT.md) | 获取帮助的渠道与常见问题 |
| [SECURITY.md](SECURITY.md) | 漏洞私下报告流程（请勿公开提交安全问题） |
| [README.en.md](README.en.md) | 英文简版 README |
| [docs/screenshots/](docs/screenshots/) | 真实界面截图（演示数据） |

> 部分早期技术文档从原商城工程文档保留，个别历史章节的表述可能与当前实现不一致；如遇冲突，以本 README、源码和自动化测试为准。

## 贡献、安全与许可证

- 欢迎提交 Issue 与 Pull Request，流程与代码约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
- **发现安全漏洞请不要公开提交 Issue**，请按 [SECURITY.md](SECURITY.md) 使用 GitHub 私有漏洞报告；工程安全设计见 [docs/SECURITY.md](docs/SECURITY.md)。
- 获取帮助与常见问题见 [SUPPORT.md](SUPPORT.md)。
- 本项目采用 **Apache License 2.0**，见 [LICENSE](LICENSE)。Copyright 2026 金辰厚土（笔名）（见 [NOTICE](NOTICE)）。

## 已知限制

- **未内置**：退款 / 售后、对账 / 账单、库存预占与超卖自动处理、支付异常自动退款、订单超时关闭、MFA / 验证码 / 找回密码、多租户 / 分账、发票。
- **需要真实账号配置后才能用**：微信公众号登录、小程序登录与 CI 发布、微信支付、AI 模型、授权比价、企业微信 Bot。未配置时相关接口会明确报错或不可用，不会伪造结果。
- **小程序**：源码已提供，但本次开源发布未在微信开发者工具 / 真机下验证，也未上传提审；需要你自备 AppID 并配置合法 HTTPS 域名。
- **授权比价**：生产固定 `authorized_http`，必须接入你自己的授权数据源；`simulated` 仅 `NODE_ENV=test` 可用。
- **AI 输出**：模型可能出错；上架、发布等关键动作都需要人工核对 / 确认。
- **AI 定制开发助手**：需要支持 tool calling 的模型；只做文件级修改与 `npm test` / `npm run build` 验证；发布不自动重启；验证通过 ≠ 业务效果符合预期，发布前仍需人工审核 diff；沙箱非容器级隔离。
- **单实例**：SQLite + 进程内调度器 / 看门狗，不支持多实例水平扩展。
- **行业模块**：底座不内置预约、健康档案、桌码等行业能力；这些是在底座之上按增量方式开发的模块。
- 更多安全边界见 [docs/SECURITY.md](docs/SECURITY.md)；AI 定制开发限制见 [docs/AI_DEV.md](docs/AI_DEV.md)。
