# Changelog

本文件记录星集通用行业应用底座的公开版本变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；版本号遵循语义化版本（SemVer），0.x 阶段接口仍可能调整。

## [0.1.1] - 2026-12-21

安全与依赖基线更新；没有新增业务功能，也没有数据库迁移。

### 安全

- 启用 Helmet 内容安全策略（CSP）：图片允许 `self` / `data:` / `blob:` / `https:`，连接允许 `self` / `ws:` / `wss:`；如果二次开发加载了额外外部脚本或字体，需要相应调整 `server/src/app.js` 的策略。
- 公共 API、管理 API、Bot 回调增加每 IP 每分钟 600 次的通用限流；登录等原有严格限流继续保留。
- Bot 回调解密 / 解析失败时返回通用错误，不再回显异常文本；5xx 日志改为静态格式字符串。
- MCP token 解析不再使用正则；AI 定制开发的 Windows 命令调用固定使用 `cmd.exe`，不读取 `ComSpec` 环境变量。

### 依赖与 CI

- 从默认依赖中移除 `server` 的 devDependency `miniprogram-ci`，不再把其旧版 Babel / lodash / protobufjs / request 等传递依赖带入默认安装；真实微信 CI 上传按 [docs/WECHAT_SETUP.md](docs/WECHAT_SETUP.md) 单独安装 `miniprogram-ci@2.1.48`。
- `npm audit`（含开发依赖）归零：升级 `vite` 至 6.4.6、`terser` 至 5.51.4，并更新 npm 小版本依赖组和 npm lockfile。
- 更新 CI 的 `actions/checkout` 与 `actions/setup-node` 至 v7。
- 回归验证：65 项后端测试全部通过，`npm run build` 通过。

### 文档

- 重写 README 首屏：一句话定位、30 秒看懂、CI / CodeQL / Release / License 徽章、真实界面截图，以及无需微信凭据的 5 分钟本地体验步骤。
- 同步更新英文 README，补充安装提示与版本说明；修正文档中的 Vite 版本描述。
- 更新部署、微信接入、安全文档中关于 `miniprogram-ci` 按需安装的说明。

## [0.1.0] - 2026-12-19

首个开源版本。

### 新增

- **AI 定制开发助手**
  - 管理后台入口 `/#/admin/ai-dev`，API 前缀 `/api/admin/ai-dev`（管理员 JWT）。
  - 完整闭环：自然语言需求 → 模型生成改动计划（不改源码）→ 管理员确认 → `DATA_DIR/ai-dev/task-<id>/sandbox` 隔离副本 → 4 个受限文件工具（`list_files` / `read_file` / `search_files` / `write_file`，无 shell）→ 白名单 `npm test` 与 `npm run build` → diff / 验证结果审核 → `confirm:true` 发布 → 最新已发布任务可回滚。
  - 安全边界：写入扩展名白名单；禁止修改 `package.json` / lockfile / `server/test/**` / `.env*` / 密钥 / `node_modules` / `data` / 隐藏文件；绝对路径、`..`、符号链接逃逸拒绝；验证后 re-hash 漂移检测与线上基线哈希校验；发布前备份、原子写回；未确认、验证失败或没有改动不可发布；服务重启时中断的任务标为 `failed`，绝不自动发布。
  - `AI_DEV_*` 可调参数（最大轮数、实施 / 测试 / 构建超时、输出上限、单文件上限、发布目标目录）；`NODE_ENV=test` + `AI_DEV_STUB=1` 本地 mock 模型仅用于自动化测试。
- **远程 MCP（Streamable HTTP）**
  - `POST /mcp`（JSON-RPC 2.0，无状态）：`initialize` / `ping` / `tools/list` / `tools/call`；`MCP_TOKEN` 通过 `Authorization: Bearer` 或 `?token=` 鉴权，未配置时返回 503。
  - 10 个受控工具：只读经营数据（`xub_status`、`xub_admin_read`）与 AI 定制开发闭环（`xub_ai_dev_*`）；不提供任意 shell / 任意文件读写，也没有商品、活动、设置的写入工具。
  - 可选本机 stdio 桥接：`mcp/xub-mcp-server.mjs`（零第三方依赖，通过管理员 API 调用）。
- **文档与社区文件**
  - 重写公开 `README.md`，新增英文简版 `README.en.md`；新增 `docs/AI_DEV.md`、`docs/MCP.md`、`CHANGELOG.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`SUPPORT.md`。
  - 公开界面截图位于 `docs/screenshots/`（演示数据）。
- **开源工程**
  - Apache License 2.0（`LICENSE`）与 `NOTICE`；根 `SECURITY.md` 漏洞报告流程。
  - GitHub Actions CI（Node 20.x：`npm ci` → `npm test` → `npm run build`）、Issue / PR 模板、Dependabot 配置。

### 变更

- **2026-12-19 商城底座抽离**：从「星集优选 AI 商城」的完整商城源码抽离为通用底座 `xingji-universal-base` v0.1.0，保留 AI 全流程上架、图片工作室、同品牌同款比价、微信 ClawBot、内置运维 Agent、安全巡检 / 看门狗 / 备份、推三返一 + 满额抽奖、活动引擎、商城订单 / 会员 / 优惠券 / 积分、微信登录与支付 APIv3、企业微信 Bot、小程序发布与部署模板。
- **无平台层**：开源版只保留商城底座本身，已移除多产品官网 / 平台运营 / 客户后台相关代码与文档；配套的平台上架资料、内部交接文档、销售与客服材料、商业报价等均不在仓库中。
- 清理公开副本中的真实部署域名、真实管理员密码、token、本机绝对路径与个人数据；`.env.example` 仅保留占位符（公开的开发默认口令仍保留在源码与该说明中，生产环境会拒绝使用默认口令启动）。
- 修复后端测试在 Asia/Shanghai 午夜时段可能跨日的既有不稳定（seed 当日订单时间锚定）。
- 更新 `package.json` 元信息为开源项目 `xingji-universal-base` v0.1.0。

### 已知限制

- 未内置：退款 / 售后、对账 / 账单、库存预占 / 超卖自动处理、支付异常自动退款、订单超时关闭、MFA / 验证码 / 找回密码、多租户 / 分账、发票。
- 微信登录 / 微信支付 / 小程序 CI 发布 / AI 模型 / 授权比价 / 企业微信 Bot 需要使用者自备真实账号与凭据，并完成联调；自动化测试中的 stub 不代表真实账号验证。
- 小程序源码未在微信开发者工具 / 真机 / 真实 AppID 下验证，也未上传提审。
- 单实例部署（SQLite + 进程内调度器 / 看门狗），不支持水平扩展。
- AI 定制开发助手需要支持 tool calling 的模型；发布不自动重启或构建；沙箱是目录级隔离，不是容器级隔离；验证通过不等于业务效果符合预期。

## 版本号说明

公开版本从 `0.1.0` 开始。`server/` 与 `web/` 两个 workspace 的版本号与根 `package.json` 保持一致。
