# MCP 接入 — 星集通用行业应用底座 v0.1.0

本目录提供两种 MCP 接入方式：

1. **远程 MCP（Streamable HTTP，推荐）**：服务器内置端点，无需本机 Node 或脚本；
2. **本机 stdio 桥接（备用）**：`xub-mcp-server.mjs`，把远程底座的管理员 API 包装成 stdio MCP。

> 所有示例中的 `<your-domain>`、`<mcp-token>`、`<admin-password>` 都是占位符，请替换成你部署时生成的真实值。
> 不要把这些值提交到仓库、issue、聊天截图或日志里。

## 1. 远程 MCP（Streamable HTTP）

服务器启动后即内置远程 MCP 端点：

- URL：`https://<your-domain>/mcp`
- 认证（二选一）：
  - 请求头：`Authorization: Bearer <mcp-token>`
  - 查询参数：`https://<your-domain>/mcp?token=<mcp-token>`

在服务器 `.env` 中设置 `MCP_TOKEN=<高强度随机值>`（至少 32 位），然后重启服务。
未设置 `MCP_TOKEN` 时 `/mcp` 返回 `503`；token 不匹配返回 `401`。`GET /api/health` 与网页不会回显 token。
公网访问请务必经 HTTPS 反向代理；不要把带 token 的 URL 写进公开文档或日志。

### MCP 客户端配置（从 JSON 导入）

```json
{
  "mcpServers": {
    "xingji-universal-base": {
      "type": "streamable-http",
      "url": "https://<your-domain>/mcp",
      "headers": {
        "Authorization": "Bearer <mcp-token>"
      }
    }
  }
}
```

如果客户端只支持 URL 方式，也可以用：`https://<your-domain>/mcp?token=<mcp-token>`。

### 连通性自检

```bash
curl -sS -X POST "https://<your-domain>/mcp" \
  -H "Authorization: Bearer <mcp-token>" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

远程 MCP 为无状态 JSON-RPC 2.0（Streamable HTTP），支持 `initialize`、`ping`、`tools/list`、`tools/call`。

## 2. 本机 stdio 桥接（备用）

`xub-mcp-server.mjs` 是一个无第三方依赖的 MCP stdio 服务：通过 HTTP(S) 调用底座的**管理员 API**，
把只读经营数据与 AI 定制开发助手闭环暴露给支持 stdio 的 MCP 客户端。

```json
{
  "mcpServers": {
    "xingji-universal-base": {
      "command": "node",
      "args": ["<repo>/mcp/xub-mcp-server.mjs"],
      "env": {
        "XUB_BASE_URL": "https://<your-domain>",
        "XUB_USERNAME": "admin",
        "XUB_PASSWORD": "<admin-password>"
      }
    }
  }
}
```

把 `<repo>` 替换成你本机的仓库路径；不想在客户端 JSON 里写密码时，可用下面的本地配置文件或环境变量。

### 桥接配置

| 环境变量 | 说明 | 默认值 |
| --- | --- | --- |
| `XUB_BASE_URL` | 底座地址 | `http://127.0.0.1:8787` |
| `XUB_USERNAME` | 管理员用户名 | `admin` |
| `XUB_PASSWORD` | 管理员密码（无默认值，必须提供） | — |
| `XUB_MCP_CONFIG` | 本地 JSON 配置文件路径 | — |

本地配置 JSON 的字段为 `baseUrl`、`username`、`password`：

```json
{
  "baseUrl": "https://<your-domain>",
  "username": "admin",
  "password": "<admin-password>"
}
```

未设置 `XUB_MCP_CONFIG` 时，桥接会尝试读取 `mcp/.tiandan-secret.json` 或 `mcp/xub-mcp.secret.json`。
这些文件以及 `.env.*`、`*.secret.json` 都已被 `.gitignore` 忽略；建议设置 `chmod 600`，仅当前用户可读。
凭据也可以通过环境变量提供——请只放在本地、不要提交到仓库。

## 3. 可用 MCP 工具

只读：

- `xub_status`：健康状态 + AI 定制开发助手是否已配置
- `xub_admin_read`：dashboard / products / orders / activities / ops / bot / releases
- `xub_ai_dev_status`、`xub_ai_dev_list_tasks`、`xub_ai_dev_get_task`

AI 定制开发闭环：

- `xub_ai_dev_create_task`：自然语言需求 → 真实模型生成计划（不改源码）
- `xub_ai_dev_approve_plan`：确认计划后启动沙箱改码 + 测试/构建，**立即返回**；随后用 `xub_ai_dev_get_task` 轮询到 `ready_for_review` / `failed`
- `xub_ai_dev_publish`：只对 `ready_for_review` 且验证通过的任务生效，必须 `confirm:true`
- `xub_ai_dev_rollback`：回滚最新已发布任务，必须 `confirm:true`
- `xub_ai_dev_cancel`：取消未发布任务

## 4. 安全说明

- 远程 MCP 用 `MCP_TOKEN`（常量时间比较）鉴权；stdio 桥接用管理员账号登录获得 JWT，不把密码发送给模型。
- 凭据只应保存在本地 `.env`、环境变量或本地 secret 配置文件中，不要提交到仓库。
- MCP 层只暴露受控工具，不提供任意 shell、任意文件读写。
- 生成计划不会改代码；批准后只在沙箱改，必须 `npm test` + `npm run build` 通过且人工审核 diff 后，再传 `confirm:true` 才能发布。
- 当前 MCP 0.1 是**只读管理 + AI 定制开发闭环**；没有开放商品/活动/设置等写入工具的 MCP（这些仍可在后台操作）。
- 通过公网使用时请走 HTTPS，并妥善保管 `.env` 与本地 secret 配置文件；若怀疑 token 或密码泄露，请立即轮换。
