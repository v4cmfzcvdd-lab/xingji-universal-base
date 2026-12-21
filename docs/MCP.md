# MCP 接入

> 适用版本：v0.1.x（当前 v0.1.1）。实现在 `server/src/routes/mcp.js`（远程端点）与 `mcp/xub-mcp-server.mjs`（可选 stdio 桥接）。

v0.1.0 起内置一个**远程 Streamable HTTP MCP 端点**，用 JSON-RPC 2.0 暴露「只读经营数据 + AI 定制开发闭环」共 10 个工具，供支持 MCP 的客户端接入。它是**无状态**的：每个请求独立鉴权，不依赖会话，也不提供服务端推送 / SSE 事件流。

---

## 1. 启用

在服务器 `.env` 中设置一个随机强 token 并重启 Node：

```env
# 例如：openssl rand -hex 32
MCP_TOKEN=<至少 32 位的随机 token>
```

- 未设置 `MCP_TOKEN` 时：`/mcp` 的所有请求返回 `503`（「MCP 未配置…」）。
- token 不正确时：返回 `401`。
- `MCP_TOKEN` 只从环境变量读取，修改后需要重启进程。
- 网页与 `GET /api/health` 不返回 token。

端点：

```
https://<your-domain>/mcp          # 经 Nginx / HTTPS 反向代理对外
http://127.0.0.1:8787/mcp          # 本机调试
```

## 2. 鉴权方式

任选其一（推荐第一种）：

```http
Authorization: Bearer <MCP_TOKEN>
```

或查询参数：

```
POST https://<your-domain>/mcp?token=<MCP_TOKEN>
```

> 查询参数可能被反向代理访问日志、浏览器历史或监控记录下来。能用请求头时尽量用 `Authorization`；如果只能放 URL，请使用 HTTPS 并注意日志脱敏，泄露后立即轮换 `MCP_TOKEN`。

## 3. 协议概要

- 传输：HTTP `POST /mcp`，`Content-Type: application/json`，请求体是单个 JSON-RPC 2.0 请求对象。
- 响应：`application/json` 的单个 JSON-RPC 响应（**不返回 SSE 事件流**）。若 `GET /mcp` 携带 `Accept: text/event-stream`，会返回 `405` 并说明请改用 POST。
- `GET /mcp`（带 token）：返回服务名、版本与协议提示，可用于探活。
- 通知（没有 `id` 的 JSON-RPC 消息，如 `notifications/initialized`）：返回 `202` 空响应。
- 无状态：不返回 / 不要求 `Mcp-Session-Id`；不需要 `Mcp-Session-Id` 头。
- 能力：`tools`（`listChanged: false`）。没有 resources / prompts / sampling / logging 等能力。
- 方法：`initialize`、`ping`、`tools/list`、`tools/call`。未知方法返回 JSON-RPC `-32601`。
- `initialize` 会把客户端传入的 `protocolVersion` 原样作为 `result.protocolVersion` 返回；未传时默认 `2024-11-05`。
- 工具执行错误以 MCP 工具结果 `{ isError: true, content: [{ type: "text", text: "ERROR: ..." }] }` 返回，而不是 JSON-RPC error。
- 长结果会被截断到约 70,000 字符。

## 4. 初始化示例（curl）

以下 `<...>` 均为占位符。

### 4.1 initialize

```bash
curl -sS -X POST 'https://<your-domain>/mcp' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <MCP_TOKEN>' \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2024-11-05",
      "capabilities": {},
      "clientInfo": { "name": "example-client", "version": "1.0.0" }
    }
  }'
```

响应（`version` 取自部署实例的 `config.appVersion`）：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2024-11-05",
    "capabilities": { "tools": { "listChanged": false } },
    "serverInfo": { "name": "xingji-universal-base-mcp", "version": "<version>" },
    "instructions": "星集通用行业应用底座 v<version> + AI 定制开发助手。用 xub_status 看状态，用 xub_admin_read 读经营数据，用 xub_ai_dev_* 走完需求→计划→确认→沙箱验证→确认发布→回滚。编码任务不得绕过人工确认和发布。"
  }
}
```

### 4.2 notifications/initialized（无 `id`）

```bash
curl -sS -o /dev/null -w '%{http_code}\n' -X POST 'https://<your-domain>/mcp' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <MCP_TOKEN>' \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'
# 202
```

### 4.3 tools/list

```bash
curl -sS -X POST 'https://<your-domain>/mcp' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <MCP_TOKEN>' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

### 4.4 tools/call

```bash
curl -sS -X POST 'https://<your-domain>/mcp' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <MCP_TOKEN>' \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": { "name": "xub_status", "arguments": {} }
  }'
```

`result.content[0].text` 是 JSON 字符串（各工具返回的结构化文本），`result.isError` 表示工具是否出错。

> 在客户端里配置时：传输方式选 **Streamable HTTP**，URL 填 `https://<your-domain>/mcp`，并添加请求头 `Authorization: Bearer <MCP_TOKEN>`（或把 `?token=` 拼进 URL）。能发 `Accept: application/json, text/event-stream` 的客户端也可以正常兼容，服务端只回 JSON。

## 5. 工具列表

| 工具 | 参数 | 说明 |
|---|---|---|
| `xub_status` | — | 健康状态、版本、运行时长、AI 定制开发助手配置状态与任务数 |
| `xub_admin_read` | `resource`: `dashboard` \| `products` \| `orders` \| `activities` \| `ops` \| `bot` \| `releases` | 只读查看后台数据 |
| `xub_ai_dev_status` | — | AI 定制开发助手是否已配置模型、模型名、发布目标目录、任务列表 |
| `xub_ai_dev_list_tasks` | — | 列出 AI 定制任务（需求、状态、摘要、时间） |
| `xub_ai_dev_get_task` | `id: number` | 读取单个任务完整信息：计划、改动文件、验证结果、diff、错误 |
| `xub_ai_dev_create_task` | `requirement: string`（4–4000 字） | 提交自然语言需求，让模型生成改动计划（`awaiting_plan_approval`）；**不改源码、不建沙箱** |
| `xub_ai_dev_approve_plan` | `id: number` | 确认计划并启动隔离实施；会立即返回 `started`，随后轮询 `xub_ai_dev_get_task` |
| `xub_ai_dev_cancel` | `id: number` | 取消一个未发布的任务，不会发布 |
| `xub_ai_dev_publish` | `id: number`, `confirm: boolean` | 发布 `ready_for_review` 且验证通过的任务；**必须 `confirm:true`** |
| `xub_ai_dev_rollback` | `id: number`, `confirm: boolean` | 回滚**最新**已发布任务到发布前备份；**必须 `confirm:true`** |

只读类工具（`xub_status`、`xub_admin_read`、`xub_ai_dev_status`、`xub_ai_dev_list_tasks`、`xub_ai_dev_get_task`）带有 MCP `annotations.readOnlyHint: true`；会改变任务或源码状态的工具是 `xub_ai_dev_create_task`、`xub_ai_dev_approve_plan`、`xub_ai_dev_cancel`、`xub_ai_dev_publish`、`xub_ai_dev_rollback`（服务端未给它们标注 `readOnlyHint`）。

### 5.1 通过 MCP 走 AI 定制开发闭环

1. `xub_ai_dev_create_task {requirement: "..."}` → 返回 `task`（含 `plan`，状态 `awaiting_plan_approval`）。
2. 审阅 `plan`（`understanding` / `steps` / `files` / `acceptance` / `risks`）。
3. `xub_ai_dev_approve_plan {id}` → 立即返回 `{taskId, started:true, message}`；随后**每 10–20 秒**调用 `xub_ai_dev_get_task {id}`，直到 `status` 为 `ready_for_review` 或 `failed`。
4. 审阅 `diff`、`changedFiles` 与 `validation`（`checks` 的 `exitCode` / `durationMs` / `output`）。
5. `xub_ai_dev_publish {id, confirm:true}` → 发布。`status: "published"`。
6. 需要时 `xub_ai_dev_rollback {id, confirm:true}`（仅最新已发布任务）。

注意事项：

- MCP 发起的 AI 定制任务以数据库中的 **owner** 管理员身份执行并写审计日志；如果不存在 owner 账号，相关工具会报错（MCP 层没有「选择操作者」的参数）。
- `approve_plan` 在 MCP 层做了异步包装：等待最多约 1.2 秒后如果还没结束，就先返回 `started:true`；任务在服务端继续执行，**必须轮询**。
- 工具调用会写 `audit_log`（`mcp_tool_call`）；AI 定制任务自身的状态变化另有 `ai_dev_*` 审计。
- 详细的状态机、错误码与边界见 [AI_DEV.md](AI_DEV.md)。

## 6. 安全建议

- **`MCP_TOKEN` 等价于管理后台的只读数据权限 + AI 定制开发权限**，请当作管理员级凭据保管：随机生成（例如 `openssl rand -hex 32`）、不要提交仓库、不要发在公开 issue / 聊天中，泄露后立即更换并重启。
- **只走 HTTPS**，并尽量限制来源（防火墙 / IP 白名单 / 反向代理鉴权）。`/mcp` 自身没有频率限制，建议在反向代理增加 `limit_req` 等限流。
- 优先用 `Authorization` 请求头而不是 URL 查询 token；若必须用查询参数，请避免在访问日志中记录查询串。
- 服务端开启了 CORS `*`（方便浏览器类客户端）。**CORS 不是访问控制**，实际保护完全依赖 token；不要把 `/mcp` 暴露在不可信网络。
- MCP 没有内置「按工具授权 / 多用户」能力：拿到 token 就能调用全部 10 个工具。`xub_admin_read` 会返回经营数据（订单、商品、会员相关信息），请按内部数据敏感度控制接入。
- `publish` / `rollback` 的 `confirm:true` 只是调用方的显式确认标志，**不是协议级的人工审批**。如果你的 MCP 客户端或模型能自动调用工具，请务必关闭自动执行，或在客户端设置人工确认，并在发布前检查 `xub_ai_dev_get_task` 的 diff 与验证结果。
- 不要把 MCP token、管理员密码或 `.env` 交给模型/客户端配置模板之外的地方；不要提交到公开仓库。
- 工具集是「只读经营数据 + AI 定制开发闭环」：**没有**商品 / 活动 / 设置 / 订单的写入工具，也没有任意 shell 或任意文件读写；但这不替代对 `publish` 的人工审核。

## 7. 可选：本机 stdio 桥接

如果不方便把远程端点直接配置给客户端，或客户端只支持 stdio，可使用仓库自带的零依赖桥接：

```
mcp/xub-mcp-server.mjs
```

它从 stdin 读取逐行 JSON-RPC、向 stdout 写逐行 JSON-RPC（MCP stdio），通过**管理员 API**（`POST /api/auth/login` 获取 JWT）调用远程实例的只读 API 与 `/api/admin/ai-dev/*`，工具集合与远程端点基本一致（10 个工具）。

### 7.1 运行要求与配置

- Node.js ≥ 20.9（使用内置 `fetch`），无需安装第三方依赖。
- 环境变量：
  - `XUB_BASE_URL`：后端地址，默认 `http://127.0.0.1:8787`；
  - `XUB_USERNAME`：管理员用户名（默认 `admin`）；
  - `XUB_PASSWORD`：管理员密码（**必需**，或通过配置文件提供）；
  - `XUB_MCP_CONFIG`（可选）：一个 JSON 文件的路径，内容如 `{ "baseUrl": "...", "username": "...", "password": "..." }`。
- 也可以用 `XUB_PASSWORD` 等环境变量直接在 MCP 客户端配置里传入，**不要把凭据提交到仓库**。
- 未设置 `XUB_MCP_CONFIG` 时，桥接会依次尝试读取 `mcp/` 目录下被 `.gitignore` 忽略的 `.tiandan-secret.json` 与 `xub-mcp.secret.json`（详见 [mcp/README.md](../mcp/README.md)）；建议 `chmod 600`。

MCP 客户端配置示意（`<...>` 为占位符）：

```json
{
  "mcpServers": {
    "xingji-universal-base": {
      "command": "node",
      "args": ["<repo>/mcp/xub-mcp-server.mjs"],
      "env": {
        "XUB_BASE_URL": "http://127.0.0.1:8787",
        "XUB_USERNAME": "admin",
        "XUB_PASSWORD": "<管理员密码>"
      }
    }
  }
}
```

如果客户端支持 `envFile` 或自带的 secret 引用机制，可把凭据放到仓库之外的文件并 `chmod 600`。

### 7.2 与远程端点的区别

- 远程 `/mcp` 用 `MCP_TOKEN` 鉴权，不存会话；stdio 桥接用管理员账号密码登录换取 JWT（过期自动重新登录）。
- stdio 桥接访问的是后端的管理员 REST API，因此需要服务器可达 + 管理员凭据；远程端点只要 `MCP_TOKEN`。
- 两者都**不含**任意 shell / 任意文件读写；都提供只读经营数据与 AI 定制开发闭环。
- 桥接的 `approve_plan` 同样立即返回 `started`，需要轮询 `xub_ai_dev_get_task`；`publish` / `rollback` 必须 `confirm:true`。

## 8. 故障排查

| 现象 | 原因 / 处理 |
|---|---|
| `503` + 「MCP 未配置」 | `.env` 未设置 `MCP_TOKEN` 或改后未重启 |
| `401` + 「MCP token 无效」 | token 不一致；检查是否把 `<MCP_TOKEN>` 原样发出、是否有多余空白 |
| `405`（GET + `Accept: text/event-stream`） | 本端点不提供 SSE 事件流，请用 `POST /mcp` |
| `400` + Invalid JSON-RPC request | 请求体不是单个 JSON-RPC 2.0 请求（不支持批量数组） |
| 通知没有响应体（`202`） | 正常：没有 `id` 的 JSON-RPC 消息不需要响应 |
| `tools/call` 返回 `isError:true` | 看 `content[0].text` 中的 `ERROR: [CODE] ...`；AI 定制流程错误码见 [AI_DEV.md](AI_DEV.md) |
| `approve_plan` 只返回 `started:true` | 正常：继续每 10–20 秒调用 `xub_ai_dev_get_task` 直到 `ready_for_review` 或 `failed` |
| `publish` / `rollback` 报 `CONFIRM_REQUIRED` | 工具参数里显式传 `confirm: true` |
| 长任务超时 / 客户端断开 | 远程端点的任务仍在服务端执行，可用 `xub_ai_dev_get_task` 查询；必要时 `xub_ai_dev_cancel` |
| stdio 桥接报「未配置管理员密码」 | 设置 `XUB_PASSWORD`，或用 `XUB_MCP_CONFIG` 指向包含凭据的 JSON |

## 9. 相关文件

| 文件 | 说明 |
|---|---|
| `server/src/routes/mcp.js` | `/mcp` 路由：鉴权、JSON-RPC 方法、10 个工具的实现 |
| `mcp/xub-mcp-server.mjs` | 可选 stdio 桥接（零第三方依赖） |
| `mcp/README.md` | 简版接入说明与客户端配置示例 |
| `docs/AI_DEV.md` | AI 定制开发助手的状态机、API、边界与限制 |
