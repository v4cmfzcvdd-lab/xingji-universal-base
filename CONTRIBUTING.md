# 贡献指南

感谢你愿意为 **星集通用行业应用底座（xingji-universal-base）** 做贡献。本文说明本地开发、提交 Issue / Pull Request 的约定。参与本项目即表示你同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 开始之前

- 先搜索已有 Issue / PR，避免重复；较大的改动（新功能、数据结构、API 变更）请先开 Issue 说明目标、方案与影响范围，得到维护者认可后再动手。
- **安全漏洞不要公开提交 Issue**，请按 [SECURITY.md](SECURITY.md) 使用 GitHub 私有漏洞报告。
- 一般使用问题先看 [README.md](README.md)、[docs/](docs/) 与 [SUPPORT.md](SUPPORT.md)。
- 不要在任何 Issue、PR、截图或日志中提交真实密钥、token、管理员密码、真实域名、客户数据、openid 或本机绝对路径。

## 本地开发

要求：Node.js ≥ 20.9、npm 10+。

```bash
npm ci
cp .env.example .env
npm run build
npm test
```

- `npm run dev`：后端（`node --watch`）+ Vite 开发服务（`http://127.0.0.1:5173`，代理 `/api`、`/uploads`、`/static` 到 `http://127.0.0.1:8787`）。
- `npm start`：启动构建后的生产形态（默认 `http://127.0.0.1:8787`）。
- `npm run check`：`npm test && npm run build`，提交前请确认通过。
- 需要真实模型 / 微信 / 支付 / 小程序 / 企业微信联调时，请使用**你自己的测试凭据**；不要把凭据写进仓库或示例文件。

### 目录约定

| 目录 | 说明 |
|---|---|
| `server/src/` | 后端源码（ESM）。路由在 `routes/`，领域逻辑在 `services/`，活动插件在 `activities/` |
| `server/test/` | `node:test` + `supertest` 自动化测试，使用临时 `DATA_DIR` 与本地 stub |
| `web/src/` | React + TypeScript + Vite：`pages/shop`（H5 商城）、`pages/admin`（管理后台）、`lib/`、`components/` |
| `miniprogram/` | 原生微信小程序 |
| `mcp/` | 远程 MCP 文档与可选 stdio 桥接 |
| `docs/` | 技术文档与截图 |
| `deploy/` | systemd / PM2 / Nginx / 外部看门狗模板 |

## 代码约定

- **保持改动小而聚焦**。不要顺手重构无关代码，不要改动与需求无关的页面或文案。
- 后端：ESM、2 空格缩进、单引号、分号；沿用现有工具函数、错误处理与审计方式。新增 API 请遵守既有鉴权（`authRequired` / `adminRequired`）与输入校验，敏感操作写 `audit_log`。
- 前端：函数组件 + hooks，复用 `components/ui.tsx` 与现有样式；不引入新依赖，除非在 Issue 中说明必要性；不要用 `dangerouslySetInnerHTML` 渲染不可信数据。
- 数据库结构变更要有**幂等**的初始化 / 迁移逻辑（`CREATE TABLE IF NOT EXISTS` 或兼容已有 SQLite 数据文件的方式），不要要求删除现有数据库。
- 新功能请补充测试：后端逻辑放进 `server/test/*.test.js`（`node:test`）；修复 bug 时尽量加能复现问题的断言。
- 不要修改测试夹具来让失败的测试「变绿」；不要放宽安全断言。
- 与安全相关的行为（路径校验、鉴权、支付验签、发布 / 回滚）必须同时说明威胁模型与边界。
- 中文文档与界面文案保持简体中文；代码注释宜简洁。

## 提交与 Pull Request

1. Fork 仓库并从 `main` 建分支（如 `feat/xxx`、`fix/xxx`、`docs/xxx`）。
2. 一个 PR 只做一件事，避免混入无关的格式化或依赖升级。
3. 提交信息建议采用 Conventional Commits（如 `feat: add …`、`fix: …`、`docs: …`、`test: …`）。
4. PR 描述请包括：改了什么、为什么、如何验证（例如 `npm test` / `npm run build` 的结果与手测步骤）、关联 Issue；界面改动请附**使用演示数据**的截图。
5. 确认 `npm run check` 通过，并处理 CI 的失败。
6. 维护者可能会要求补充测试、文档或缩小改动范围；请在同一分支继续提交。

### PR 检查清单

- [ ] `npm test` 通过
- [ ] `npm run build` 通过
- [ ] 新增 / 修改的行为有测试或说明
- [ ] 没有提交 `.env`、密钥、token、真实数据、`node_modules/`、`web/dist/`、`data/`
- [ ] 没有修改 `package-lock.json` 中不必要的部分（若新增依赖，请在 PR 中说明）
- [ ] 文档已同步更新（README / docs / CHANGELOG）
- [ ] 若涉及 AI 定制开发 / MCP，已说明安全边界与人工确认步骤

## 关于 AI 辅助贡献

欢迎使用 AI 辅助编码，但请在 PR 中说明，并对提交的内容负责：逐行核对 diff、运行测试、确认没有引入凭据、凭空的依赖或未经验证的声明。不要提交无法解释的生成代码。

## 文档修改

- README 面向第一次接触项目的用户，应保持「可以照着跑起来」：命令与 `package.json` 的 scripts 保持一致。
- 不要写入内部资料、商业报价、真实域名 / token / 本机绝对路径。
- 文档中提到的限制请如实描述；不要承诺未实现的功能。

## 许可证

向本项目提交贡献即表示你同意以 **Apache License 2.0**（见 [LICENSE](LICENSE)）授权你的贡献，并确认你有权提交这些内容。请只提交你自己创作或有权使用的代码、文档与图片。
