# 获取帮助

本项目由社区维护，按「现状」提供，**不承诺固定的响应时限或商业支持**。在提问前，请先阅读文档并搜索已有 Issue。

## 先看这些

| 位置 | 能解决什么 |
|---|---|
| [README.md](README.md) | 项目定位、快速开始、环境变量、生产安全要求、已知限制 |
| [docs/AI_DEV.md](docs/AI_DEV.md) | AI 定制开发助手的上手、状态机、API、错误码与限制 |
| [docs/MCP.md](docs/MCP.md) | 远程 MCP 接入、工具列表、初始化示例、stdio 桥接 |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | 服务器、systemd / PM2、Nginx + HTTPS、备份恢复、故障排查 |
| [docs/WECHAT_SETUP.md](docs/WECHAT_SETUP.md) / [docs/WECHAT_PAY_SETUP.md](docs/WECHAT_PAY_SETUP.md) | 小程序、企业微信 Bot、公众号 OAuth、微信支付 APIv3 配置 |
| [docs/SECURITY.md](docs/SECURITY.md) | 安全设计、已知边界、事件响应 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更与已知限制 |

## 提问渠道

- **Bug / 功能建议**：在本仓库的 GitHub Issues 中搜索后新建 Issue（请使用仓库提供的 Issue 模板）。
- **讨论与使用问题**：如果仓库启用了 GitHub Discussions，可在那里提问；否则请开 Issue。
- **安全问题**：**不要**公开提交 Issue，请按 [SECURITY.md](SECURITY.md) 使用 GitHub 私有漏洞报告。
- **行为准则问题**：请按 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 私下联系维护者。

提问时请尽量提供：

1. 版本 / 提交号（`git rev-parse HEAD`）、Node.js 与 npm 版本、操作系统；
2. 复现步骤、期望结果与实际结果；
3. **脱敏后**的错误信息、HTTP 状态码、相关 `code`（例如 `AI_NOT_CONFIGURED`、`LIVE_CHANGED`）；
4. 已尝试的排查步骤（是否 `npm run build`、是否重启、是否重新巡检）。

> **不要**在 Issue 中粘贴 `.env`、API Key、管理员密码、`MCP_TOKEN`、Cookie / JWT、真实域名、客户订单 / 手机号 / openid、带 token 的截图或完整日志。请先把敏感值替换为 `<redacted>`。

## 常见问题

| 现象 | 处理 |
|---|---|
| 打开首页显示「后端已启动，但 H5 前端尚未构建」 | 在仓库根目录执行 `npm run build`，再刷新 |
| `npm start` 启动即退出 / 生产环境拒绝启动 | 生产模式要求 `JWT_SECRET` 非默认且 ≥ 32 位、`ADMIN_PASSWORD` 非默认且 ≥ 12 位；按终端提示设置后重启 |
| 打不开 `8787` | 确认 `PORT` / `HOST`；默认只监听 `127.0.0.1`，远程访问请经 Nginx 等反向代理并配置 HTTPS |
| H5 商城提示需要登录 / 无法游客进入 | 开发预览可临时设 `H5_GUEST_ACCESS=true`；正式使用请配置公众号 OAuth 或走小程序登录，上线前关闭游客入口 |
| AI 上架 / AI 定制开发返回 `AI_NOT_CONFIGURED` | 在后台「系统设置 → AI 与比价」填写 API Key、Base URL、文本模型（照片上架还需视觉模型） |
| AI 定制开发报 `AI_REQUEST_FAILED` / `AI_MAX_STEPS` | 模型须支持 OpenAI 兼容的 `tools` / `tool_calls`；需求拆小或换模型后重试 |
| AI 定制开发长时间没返回 | `approve-plan` 是同步长任务（默认实施 15 分钟 + 测试 / 构建各 10 分钟）；刷新任务列表查状态，或调大反向代理超时 |
| 发布成功但界面没变化 | 前端改动需自行 `npm run build` 并刷新；后端改动需重启 Node（发布不自动重启） |
| AI 定制发布报 `LIVE_CHANGED` | 计划生成后线上文件被改过，请重新创建任务并审核 |
| 微信支付 / 登录 / 小程序 CI 发布不可用 | 这些都需要你自己的真实账号与凭据，并在后台「系统设置」配置；参考 `docs/WECHAT_*` 文档联调 |
| 比价没有数据 | 生产必须配置你自己的授权比价 API；未配置或上游失败时不会生成假数据 |
| 看门狗 / 安全巡检告警 | 打开后台「运维安全」查看告警详情、巡检报告与审计日志；按 [docs/SECURITY.md](docs/SECURITY.md) 排查 |
| `npm test` 某项失败 | 先确认 Node ≥ 20.9 并重新 `npm ci`；再带上失败用例与输出提交 Issue（不要贴密钥） |

## 支持范围

- 支持版本：`v0.1.1`（最新公开版本，见 [CHANGELOG.md](CHANGELOG.md)）。
- 社区会尽力处理合理的 Bug 报告、文档修正与可复现的问题；**不保证**响应时间、修复排期或对自建服务器 / 第三方账号联调提供一对一协助。
- 未实现的功能（退款 / 对账 / 库存预占 / MFA 等，见 README「已知限制」）不属于故障，可先提 Issue 讨论需求。
- 请勿向维护者索要或提供真实管理员密码、API Key、MCP token 等凭据。
