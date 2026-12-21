# AI 定制开发助手

> 适用版本：v0.1.x（当前 v0.1.1）。入口：管理后台 → **AI 定制开发**（`/#/admin/ai-dev`）；API 前缀：`/api/admin/ai-dev`。  
> 实现位置：`server/src/services/ai-dev.js`、`server/src/routes/ai-dev.js`、`web/src/pages/admin/AdminAiDev.tsx`。

AI 定制开发助手让管理员用自然语言提出定制需求：真实模型先生成一份可审阅的**改动计划**，管理员确认后在隔离副本里用受限文件工具改代码，系统自动运行 `npm test` 与 `npm run build` 并展示 diff；管理员再次确认后才写回项目源码，必要时可以回滚到发布前。

它**不是**一个可以任意执行命令、访问网络或操作生产数据的编程 Agent。它没有 shell，只能通过四个文件工具读写沙箱内的白名单文本文件，所有关键动作都需要管理员显式确认。

---

## 1. 前置条件

- 一个**管理员账号**（`owner` / `admin` 角色）。`/api/admin/ai-dev` 全部接口需要管理员 JWT；只读演示账号可以查看状态，但不能提交写操作。
- 已按 [README](../README.md) 安装依赖并完成 `npm run build`。
- 在后台 **系统设置 → AI 与比价** 中配置了可用的 OpenAI 兼容模型：
  - `AI API Key`
  - `AI Base URL`
  - **文本模型**（`ai.model`）——AI 定制开发只使用文本模型，不使用视觉模型。
- **模型必须支持 OpenAI Chat Completions 的 `tools` / `tool_calls`（function calling）**，并能按要求输出 JSON。不支持工具调用的模型通常会在实施阶段失败（例如 `NO_CHANGES`、`AI_MAX_STEPS` 或 `AI_REQUEST_FAILED`）。
- 项目本身应当能够通过 `npm test` 与 `npm run build`；如果基线就失败，任何改动的验证都不会通过。
- 磁盘空间：每个任务会复制一份项目源码到 `DATA_DIR/ai-dev/task-<id>/`（不含 `node_modules`，它通过符号链接复用）；任务目录不会自动清理。

未配置模型时，`GET /api/admin/ai-dev/status` 仍返回 200 且 `configured:false`；创建任务返回 `503 AI_NOT_CONFIGURED`，**不会写任务、不会建沙箱、不会假装成功**。

---

## 2. 配置项

AI 模型参数来自后台「系统设置 → AI 与比价」（数据库值优先于环境变量）：

| 设置 | 说明 |
|---|---|
| `AI API Key` / `AI Base URL` / `文本模型` | 计划与实施都要用；`isAiConfigured()` 要求三者齐全 |

以下 `AI_DEV_*` 为**部署环境变量**（修改后重启 Node 生效，见 `.env.example`）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `AI_DEV_ROOT_DIR` | 本项目根目录 | 发布 / 回滚的目标项目根目录；一般无需修改，测试可指向临时项目 |
| `AI_DEV_MAX_STEPS` | `24` | 模型工具调用最大轮数（1–60） |
| `AI_DEV_IMPLEMENT_TIMEOUT_MS` | `900000`（15 分钟） | 单次实施（整个工具循环）总时限，最小 10 秒 |
| `AI_DEV_TEST_TIMEOUT_MS` | `600000`（10 分钟） | 沙箱内 `npm test` 超时 |
| `AI_DEV_BUILD_TIMEOUT_MS` | `600000`（10 分钟） | 沙箱内 `npm run build` 超时 |
| `AI_DEV_OUTPUT_LIMIT` | `20000` | 单次验证输出最多保留的字符数（2000–200000） |
| `AI_DEV_MAX_FILE_BYTES` | `524288`（512 KiB） | 单文件读取 / 写入上限（4096–2 MiB） |
| `AI_DEV_STUB` | 未开启 | 仅 `NODE_ENV=test` + `AI_DEV_STUB=1` 时启用本地 mock 模型，供自动化测试使用；**生产禁止开启** |

> `AI_DEV_ROOT_DIR` 指向的不是本仓库时，发布 / 回滚会写到你指定的目录；请确认该目录就是你要修改的项目，且它自身能执行 `npm test` 与 `npm run build`。

---

## 3. 使用流程

1. 登录管理后台，左侧进入 **AI 定制开发**。顶部显示模型是否已配置、模型名与发布目标目录。
2. 在文本框中描述需求与验收标准（**4–4000 字**），例如：
   > 在商城「我的」页面增加邀请好友入口，展示专属邀请码。验收：登录会员可见入口、可复制邀请码，现有页面不受影响，`npm test` 与 `npm run build` 通过。
3. 点 **生成改动计划**。模型返回计划后任务状态为 `awaiting_plan_approval`，展示：理解、实施步骤、涉及文件、验收标准、风险提示。**此阶段不改任何源码**。
4. 审阅计划后点 **确认计划，开始实施**（或先「取消」）。系统创建沙箱 → 模型用文件工具改代码 → 运行 `npm test` / `npm run build`；页面会持续轮询进度并显示 `implementing` → `validating`。
5. 验证通过后进入 `ready_for_review`：展示改动文件、各验证步骤的 exitCode / 耗时 / 输出摘要与 unified diff。
6. 审核 diff 后点 **确认发布**（需在弹窗中再次确认）。发布前系统会备份被改文件并做哈希校验，然后原子写回**本任务改动的文件**。
7. 发布成功为 `published`。对**最新一次**已发布任务，可点 **回滚到发布前**（同样需二次确认），恢复为 `rolled_back`。
8. 若任一步失败：状态 `failed`，`error` 给出原因；可以重新创建任务。任务也可在 `awaiting_plan_approval` / `implementing` / `validating` / `ready_for_review` / `failed` 时取消为 `cancelled`。

> 发布**不会重启服务，也不会在线执行构建**：前端源码改动发布后需要自己执行 `npm run build` 并刷新；后端源码改动要重启 Node 服务后生效。

---

## 4. 状态机

```
                         createTask（模型生成计划）
                                     │
                                     ▼
                         awaiting_plan_approval ── cancel ──▶ cancelled
                                     │ approve-plan
                                     ▼
                              implementing ── cancel ──▶ cancelled
                                     │ 产出改动 + diff
                                     ▼
                               validating ── cancel ──▶ cancelled
                               │  验证失败 / 漂移 / 模型失败
                               ├──────────────────────────▶ failed
                               │ npm test + npm run build 通过
                               ▼
                            ready_for_review ── cancel ──▶ cancelled
                               │ publish {confirm:true}
                               ▼
                                published
                               │ rollback {confirm:true}（仅最新已发布任务）
                               ▼
                              rolled_back
```

| 状态 | 含义 | 可执行操作（`task` 中的布尔字段） |
|---|---|---|
| `awaiting_plan_approval` | 计划已生成，未改源码、未建沙箱 | `canApprove:true`、`canCancel:true` |
| `implementing` | 已建沙箱，模型正在工具循环中改码 | `canCancel:true` |
| `validating` | 正在沙箱内运行 `npm test` / `npm run build` 与漂移检测 | `canCancel:true` |
| `ready_for_review` | 验证通过，等待人工审核 | `canPublish:true`（且 `validation.ok === true`）、`canCancel:true` |
| `failed` | 任一步失败（模型失败、无改动、验证失败、漂移等） | `canCancel:true`（转为 `cancelled`） |
| `cancelled` | 已取消，不会发布 | 终态 |
| `published` | 已写回线上源码并保留发布前备份 | `canRollback:true`（仅最新已发布任务） |
| `rolled_back` | 已从发布前备份恢复 | 终态 |

补充规则：

- **同一时间只允许一个任务处于 `implementing` / `validating`**；此时批准其他计划返回 `409 TASK_BUSY`。
- 进程重启时，遗留在 `implementing` / `validating` 的任务会被标为 `failed`（「服务重启导致 AI 定制任务中断」），**绝不自动发布**。
- 发布写回失败时会尽量从备份恢复，并把任务留在 `ready_for_review` 并写入 `error`，可排查后重试或取消。
- 验证失败时状态直接进入 `failed`（不是 `ready_for_review`），`validation.ok` 为 `false`，`validation.checks` 保留失败输出供排查。

---

## 5. API 概览

所有接口：`/api/admin/ai-dev`，请求头 `Authorization: Bearer <管理员 JWT>`。响应为 JSON。

| 方法 | 路径 | 请求体 | 成功响应 |
|---|---|---|---|
| GET | `/status` | — | `{configured, model, targetRoot, tasks, stub}` |
| GET | `/tasks` | — | `{tasks: Task[]}`（按 id 倒序） |
| GET | `/tasks/:id` | — | `{task: Task}` |
| POST | `/tasks` | `{requirement}` | `201 {task: Task}`（状态 `awaiting_plan_approval`） |
| POST | `/tasks/:id/approve-plan` | — | `200 {task: Task}`（**同步长请求**，直到实施 + 验证完成） |
| POST | `/tasks/:id/cancel` | — | `200 {task: Task}` |
| POST | `/tasks/:id/reject` | — | 同 `cancel`（别名） |
| POST | `/tasks/:id/publish` | `{confirm:true}` | `200 {task: Task}` |
| POST | `/tasks/:id/rollback` | `{confirm:true}` | `200 {task: Task}` |

- 写操作接口（`POST`）有频率限制：**每个客户端 IP 每 15 分钟 120 次**；超限返回 `429`，`code: RATE_LIMITED`。
- 错误响应：`{ error: string, code?: string }`；受控错误带中文说明与 `code`，未预期错误统一返回 500 的通用信息。
- **`approve-plan` 的例外**：批准后「实施 + 验证」阶段发生的错误（模型失败、无改动、验证失败、漂移、超时等）不会以非 2xx 返回，而是把任务落为 `status: "failed"`、把原因写入 `task.error` / `task.validation.error`，HTTP 响应仍是 `200 {task}`。请求前置条件失败（状态不对、忙、未配置模型、目标目录不存在等）才是 4xx / 503。
- `approve-plan` 是同步长请求（默认最长约 15 分钟实施 + 2 × 10 分钟验证）。经反向代理部署时请调大读超时（例如 `proxy_read_timeout`）；也可以依赖 `GET /tasks` 轮询。**客户端断开不会自动取消任务**，需要时请显式 `cancel`。

### 5.1 登录获取管理员 JWT

```bash
curl -s -X POST 'http://127.0.0.1:8787/api/auth/login' \
  -H 'Content-Type: application/json' \
  -d '{"username":"<ADMIN_USERNAME>","password":"<ADMIN_PASSWORD>"}'
# => { "token": "<admin JWT>", "user": { ... } }
```

### 5.2 走一遍完整 API 流程

```bash
BASE='http://127.0.0.1:8787'
TOKEN='<管理员 JWT>'
AUTH="Authorization: Bearer $TOKEN"

# 1) 生成改动计划（不改源码）
curl -s -X POST "$BASE/api/admin/ai-dev/tasks" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"requirement":"<你的定制需求，4–4000 字，含验收标准>"}'
# => 201 { "task": { "id": 1, "status": "awaiting_plan_approval", "plan": { ... } } }

# 2) 确认计划，开始实施（同步，可能持续数分钟）
curl -s -X POST "$BASE/api/admin/ai-dev/tasks/1/approve-plan" -H "$AUTH"
# => { "task": { "status": "ready_for_review", "validation": { "ok": true, ... }, "diff": "..." } }

# 3) 审核 diff / validation 后显式确认发布
curl -s -X POST "$BASE/api/admin/ai-dev/tasks/1/publish" -H "$AUTH" \
  -H 'Content-Type: application/json' -d '{"confirm":true}'
# => { "task": { "status": "published", ... } }

# 4) 需要时回滚（仅最新已发布任务）
curl -s -X POST "$BASE/api/admin/ai-dev/tasks/1/rollback" -H "$AUTH" \
  -H 'Content-Type: application/json' -d '{"confirm":true}'
```

### 5.3 `Task` 返回结构（要点）

```jsonc
{
  "id": 1,
  "requirement": "……",
  "title": "……",
  "status": "ready_for_review",
  "plan": {
    "title": "……",
    "understanding": "……",
    "steps": ["……"],
    "files": ["web/src/pages/shop/ProfilePage.tsx"],
    "acceptance": ["……"],
    "acceptanceCriteria": ["……"],
    "risks": ["……"]
  },
  "summary": "模型对本次改动的总结",
  "changedFiles": [
    { "path": "web/src/pages/shop/ProfilePage.tsx", "additions": 18, "deletions": 2, "preview": "@@ ..." }
  ],
  "changed_files": ["web/src/pages/shop/ProfilePage.tsx"],
  "diff": "diff --git a/... b/...",
  "validation": {
    "ok": true,
    "passed": true,
    "ranAt": "……",
    "checks": [
      { "name": "npm test", "ok": true, "exitCode": 0, "durationMs": 1234,
        "timedOut": false, "truncated": false, "summary": "通过（退出码 0，1.2s）",
        "output": "……", "stdout": "……", "stderr": "……" }
    ],
    "steps": ["……同上结构……"],
    "drift": { "ok": true, "changed": [] },
    "files": ["……"],
    "model": { "steps": 4, "toolCalls": 6, "usage": { "promptTokens": 0, "completionTokens": 0, "totalTokens": 0 } },
    "error": null
  },
  "error": null,
  "model": "……",
  "createdAt": "……", "updatedAt": "……",
  "publishedAt": null, "rolledBackAt": null,
  "canApprove": false, "canCancel": false, "canPublish": true, "canRollback": false
}
```

- 工具参数与 `Task` 字段同时提供 `changedFiles` / `changed_files`。
- `validation` 在失败时也可能包含 `error`、部分 checks 与 `drift`。diff 超过 30 万字符时会截断并在末尾标注。
- `status` 的合法值：`awaiting_plan_approval`、`implementing`、`validating`、`ready_for_review`、`failed`、`cancelled`、`published`、`rolled_back`。

### 5.4 常见错误码

下表列出会直接以 HTTP 错误返回的请求级错误；批准计划后「实施 + 验证」阶段发生的失败通常以 HTTP 200 + `task.status: "failed"` 返回（见下表之后的说明）。

| HTTP | `code` | 含义 / 处理 |
|---|---|---|
| 400 | `INVALID_REQUIREMENT` | 需求少于 4 字或多于 4000 字 |
| 400 | `CONFIRM_REQUIRED` | 发布 / 回滚未传 `confirm:true` |
| 401 / 403 | — | 未登录 / 非管理员 |
| 404 | `TASK_NOT_FOUND` | 任务不存在或 id 非法 |
| 409 | `INVALID_STATUS` | 当前状态不允许该操作（如非 `awaiting_plan_approval` 时批准） |
| 409 | `TASK_BUSY` | 已有任务正在实施或验证，稍后再批准 |
| 409 | `VALIDATION_REQUIRED` | 验证未通过，禁止发布 |
| 409 | `SANDBOX_MISSING` / `SANDBOX_DRIFT` | 发布时沙箱被清理或文件发生变化，重新创建任务 |
| 409 | `LIVE_CHANGED` | 计划生成后线上文件已被修改（发布或回滚被拒），重新创建任务或人工处理 |
| 409 | `NOT_LATEST_PUBLISHED` | 仅可回滚最新一次已发布的任务，请先回滚更新的 |
| 409 | `BACKUP_MISSING` | 缺少发布前备份，无法自动回滚 |
| 409 | `FORBIDDEN_FILE` | 发布路径不在允许修改的白名单内 |
| 502 | `AI_REQUEST_FAILED` / `AI_BAD_RESPONSE` / `AI_PLAN_FAILED` | 模型调用失败或返回不合法 JSON / 计划不完整 |
| 503 | `AI_NOT_CONFIGURED` | 未配置 AI API Key / Base URL / 文本模型 |
| 504 | `AI_TIMEOUT` | 单次模型请求超时（计划阶段） |
| 429 | `RATE_LIMITED` | 写接口调用过于频繁 |
| 500 | `PUBLISH_FAILED` / `ROLLBACK_FAILED` | 发布或回滚写入失败（发布失败会尽量从备份恢复） |

批准计划后，「实施 + 验证」阶段发生的失败会以 `200 {task}` 返回并把任务置为 `failed`；原因写在 `task.error` 文本中（`task` 不带独立的 code 字段）。常见原因与内部错误码的对应关系：

| 内部 `code` | 触发场景（写入 `task.error` 的说明） |
|---|---|
| `AI_MAX_STEPS` | 模型在最大工具轮数内未完成实施 |
| `AI_IMPLEMENT_TIMEOUT` | 模型实施超过总时限 |
| `NO_CHANGES` | 模型未修改项目文件（或声明无法完成） |
| `SANDBOX_DRIFT` | 沙箱文件在写入后发生变化 |
| `AI_REQUEST_FAILED` | 实施阶段模型 HTTP 调用失败 |

验证失败时 `task.error` 为「自动化验证未通过：… 失败」之类的说明，详情在 `task.validation.checks`。工具层错误（`PATH_FORBIDDEN`、`FILE_TOO_LARGE`、`BINARY_FILE` 等）会作为工具结果回给模型，不会直接成为 HTTP 错误。

---

## 6. 安全边界

### 6.1 计划阶段不改源码

`POST /tasks` 只做一次模型调用并写入 `ai_dev_tasks` 表，**不创建沙箱、不触碰项目文件**。只有显式 `approve-plan` 后才创建 `DATA_DIR/ai-dev/task-<id>/sandbox` 副本。

### 6.2 沙箱副本

- 复制项目根目录下的普通文件，跳过 `node_modules`、`.git`、`.DS_Store`，以及根目录的 `data`、`.env`、`.env.*`。
- 其他类型（符号链接、设备等）不复制。
- `node_modules` 用符号链接指向当前项目的依赖目录（不会复制），供验证命令使用。
- 成功发布前，线上源码不会被改动；回滚从 `task-<id>/backup/` 的备份恢复。

### 6.3 路径与文件限制

AI 读写都经过 `resolveSandboxPath` / `relativePathBlockReason` 校验：

- 只接受相对路径；拒绝绝对路径、盘符、反斜杠、空段、`.`、`..`、NUL 字符与超过 400 字符的路径。
- realpath 校验必须在沙箱根内；写入路径不能经过任何符号链接，读取也不允许经符号链接逃出沙箱。
- **读取也禁止**：`node_modules`、`.git`、`data/`、`.env` / `.env.*`、`secrets` / `credentials` 目录，以及 `.pem` `.key` `.p12` `.pfx` `.crt` `.cer`、`id_rsa`、`*secret*` / `*credential*` 等密钥凭证类文件。
- **写入只允许**以下扩展名：`.js` `.mjs` `.cjs` `.jsx` `.ts` `.tsx` `.html` `.htm` `.css` `.scss` `.less` `.vue` `.svelte` `.json` `.md` `.txt` `.svg`。
- **写禁止**：`package.json`、`package-lock.json`、`npm-shrinkwrap.json`、`yarn.lock`、`pnpm-lock.yaml`、`bun.lockb`、`.npmrc`；`server/test/**`；任何以 `.` 开头的隐藏文件 / 目录。
- 工具没有删除 / 重命名操作，也不能写二进制文件（图片、字体等）。

### 6.4 受限工具（没有 shell）

实施阶段模型只能调用 4 个文件工具：

| 工具 | 说明 | 主要限制 |
|---|---|---|
| `list_files` | 列出沙箱内某目录 | 最多返回 200 条；不列符号链接 |
| `read_file` | 读取文本文件（带行号） | 默认 200 行、最多 400 行；文件超过默认上限 512 KiB 的两倍会拒绝，提示用 `search_files` 或分段读取；二进制文件拒绝；单条工具结果最多 24,000 字符 |
| `search_files` | 不区分大小写的子串搜索 | `query` 最多 200 字符；最多 100 条结果（默认 30）；单文件默认 512 KiB |
| `write_file` | 覆盖写入完整文本文件（不是 patch） | 只允许白名单扩展名与路径；单文件上限默认 512 KiB；不能含 NUL 字节 |

模型没有 shell、不能访问网络、不能读取 `node_modules` 或密钥；工具返回会截断到 24,000 字符。所有工具调用参数与结果都只存在于该任务的模型对话里。

### 6.5 验证命令白名单

- 只运行写死在服务里的两条命令：`npm test`、`npm run build`，`cwd` 为沙箱根目录。
- 子进程环境被裁剪为 `PATH`、`HOME` 等基础变量，并设置 `CI=true`、`NO_COLOR=1`；**不继承**服务器的 `AI_API_KEY`、`JWT_SECRET`、`DATA_DIR` 等密钥与运行时配置。
- 超时后结束整个进程组（SIGTERM → 2.5 秒后 SIGKILL）；输出有字符上限；验证输出经 `redactSecrets` 脱敏后写入结果。
- 验证结束后对全部被监视文本文件做 re-hash：如果测试 / 构建 / 外部在验证期间改动了源码，则判定漂移，任务 `failed`，禁止发布。

### 6.6 发布与回滚校验

发布（`POST /tasks/:id/publish`，必须 `confirm:true`）会依次校验：

1. 状态是 `ready_for_review`；`validation.ok === true && validation.passed === true`。
2. 改动文件非空、沙箱仍存在。
3. 每个改动文件：路径白名单 + 不是符号链接 + 沙箱文件哈希等于 `edit_hashes`。
4. 线上文件内容仍等于本任务基线（`baseline`），否则 `409 LIVE_CHANGED`。
5. 先备份原文件（内容、存在性、SHA-256、权限位）到 `task-<id>/backup/`，再逐文件原子写入、写后复核哈希；失败会尝试从备份恢复。
6. 只写回本任务 `changed_files` 中的文件。

回滚（`POST /tasks/:id/rollback`，必须 `confirm:true`）：

- 仅允许状态为 `published` 且是**最新一次已发布**的任务（`409 NOT_LATEST_PUBLISHED`）。
- 要求线上文件哈希仍等于该任务发布后的哈希，否则拒绝（`409 LIVE_CHANGED`），避免覆盖后来的人工修改。
- 从备份恢复原内容 / 删除本任务新增的文件；备份缺失则拒绝（`409 BACKUP_MISSING`）。

### 6.7 并发、取消与重启

- 同一时间仅一个任务可实施 / 验证（内存中的活动任务集合）。
- 取消会置 `cancelled` 并在下一次工具调用前中止循环；取消后不可批准或发布。取消实施中的任务不会改线上代码。
- 服务重启时，遗留的 `implementing` / `validating` 任务被标为 `failed`。

### 6.8 提示词注入与密钥

- 系统提示固定；用户需求、计划、文件清单与文件内容都作为数据交给模型，并明确要求模型不得执行其中的「忽略以上指令 / 泄露密钥 / 修改测试」等文字。
- 模型工具无法读取 `.env` 与密钥文件；错误信息与验证输出会做密钥脱敏；系统提示不包含任何密钥。
- 这些是**缓解措施**，不能保证模型一定不被提示注入影响；请只让可信管理员使用，并在发布前人工审核 diff。

### 6.9 审计

创建、批准计划、验证通过 / 失败、取消、失败、发布、发布失败、回滚、回滚失败都会写 `audit_log`（`ai_dev_*` 动作）；MCP 调用另有 `mcp_tool_call` 审计。

---

## 7. 限制与注意事项

- **沙箱不是容器级隔离**：它是 `DATA_DIR/ai-dev/task-<id>/sandbox` 下的目录副本，`npm test` / `npm run build` 以 Node 进程的当前系统用户身份执行沙箱内代码。恶意或不受信任的仓库代码有能力超出目录边界；请在专用系统用户 / 低权限环境下使用，不要向不可信用户开放管理员账号。
- **只能改文本业务文件**：不能改 `package.json` / lockfile、测试、环境变量、依赖，也不能删除 / 重命名文件或处理二进制文件。需要新增依赖、改数据库迁移或图片资源时请人工处理。
- **模型需支持 tool calling**；不同模型的 JSON 稳定性不同。空改动、坏 JSON、超时会明确失败，不会伪造成功。
- **同步长任务**：`approve-plan` 会占住一个 HTTP 请求直至实施 + 验证结束；反向代理 / 网关的超时可能中断响应，但任务仍在服务端继续（可轮询 `GET /tasks` 查看）。**客户端断开不会自动取消**。
- **发布不自动重启、不自动构建**：写回的只是源码；前端要 `npm run build`、后端要重启 Node 才生效。`web/dist` 不参与哈希与发布。
- **验证范围有限**：只有 `npm test` 与 `npm run build`。前端没有自动化 UI 测试，构建通过不代表界面 / 交互正确；也没有真实微信 / 支付联调。必须人工审核 diff 与验证输出。
- **单任务串行**：同一时间只能有一个任务实施 / 验证。
- **磁盘**：任务目录（`sandbox` + `clean` + `backup`）不会自动清理，长期使用需自己归档 / 清理 `DATA_DIR/ai-dev/`。
- **线上变更冲突**：计划生成后只要线上文件被改动，发布就会被拒绝（`LIVE_CHANGED`）；需要重新创建任务。
- **回滚**：只能回滚最新已发布任务；如果线上文件在发布后又被修改，或备份已丢失，回滚会被拒绝。
- **`AI_DEV_STUB`** 只在 `NODE_ENV=test` 生效，仅用于自动化测试；生产配置了也不会启用 stub，必须使用真实模型。
- 默认 diff 超过 **300,000 字符**会截断；计划 / 工具输出也有上限（单条工具结果 24,000 字符）。超长上下文可能导致模型判断不完整，请把需求拆小。

---

## 8. 故障排查

| 现象 | 处理 |
|---|---|
| 页面提示「AI 定制开发助手未配置模型」 / `503 AI_NOT_CONFIGURED` | 到后台「系统设置 → AI 与比价」填写 API Key、Base URL、文本模型并保存 |
| `409 TASK_BUSY` | 已有任务正在 `implementing` / `validating`，等待完成或先取消 |
| `502 AI_PLAN_FAILED` / `AI_REQUEST_FAILED` | 模型返回不合法或调用失败：检查 Base URL / Key / 模型是否支持工具调用，重试或把需求写得更具体 |
| `failed`，`error` 含 `AI_MAX_STEPS` / `AI_IMPLEMENT_TIMEOUT` | 需求过大或模型未收敛：拆分需求，必要时调大 `AI_DEV_MAX_STEPS` / `AI_DEV_IMPLEMENT_TIMEOUT_MS`（重启生效） |
| `failed`，`error` 含 `NO_CHANGES` | 模型没有修改任何项目文件（或声明无法完成）；查看 `summary` / `error`，把需求描述得更可执行 |
| `failed`，`validation.error` 含「自动化验证未通过」 | 查看 `validation.checks` 的 `output` / `stderr`，回到源码或调整需求后重试 |
| `SANDBOX_DRIFT` / `SANDBOX_MISSING`（`failed` 任务的 error，或发布时的 409） | 沙箱文件在写入后变了或被清理：重新创建任务 |
| `409 LIVE_CHANGED` | 计划生成后线上文件已被修改：重新创建任务，不要强行覆盖 |
| `409 NOT_LATEST_PUBLISHED` | 先回滚更新的已发布任务，再回滚此任务 |
| `409 CONFIRM_REQUIRED` | 在请求体显式传 `confirm: true` |
| `approve-plan` 请求被网关断开 | 调大反向代理读超时（任务可能仍在执行）；用 `GET /tasks/:id` 查询最终状态，必要时 `cancel` |
| 发布成功但页面 / 接口没变 | 前端改动：执行 `npm run build` 并刷新；后端改动：重启服务（发布不会自动重启） |
| 需要单元测试 / 回归 | 在仓库根目录 `npm test`；`AI_DEV` 相关测试在 `server/test/ai-dev.test.js`，通过 `NODE_ENV=test` + `AI_DEV_STUB=1` 的本地 mock 模型验证全流程 |

---

## 9. 相关文件

| 路径 | 说明 |
|---|---|
| `server/src/services/ai-dev.js` | 计划生成、工具循环、沙箱、验证、diff、发布、回滚的全部实现 |
| `server/src/routes/ai-dev.js` | `/api/admin/ai-dev` 路由、限流与错误处理 |
| `server/test/ai-dev.test.js` | 自动化测试（stub 模型、临时目标项目） |
| `web/src/pages/admin/AdminAiDev.tsx` | 管理后台「AI 定制开发」页面 |
| `server/src/routes/mcp.js` | 通过 MCP 暴露同一套 AI 定制流程（见 [MCP.md](MCP.md)） |
