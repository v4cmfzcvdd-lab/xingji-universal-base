# 部署与运维指南（生产环境）

> **文档时效说明（v0.1.0 抽离时补注）**：本文是随完整底座保留的原星集优选 AI 商城工程文档，正文未逐句改写。个别历史章节描述的是早期阶段的行为（如「模拟支付」「本地模板回退」等），与当前实现不一致的地方，请以 `README.md` 与自动化测试为准。当前实现：生产环境 AI 上架未配置模型 / 调用失败直接报错，不回退本地模板；支付为真实微信支付 APIv3，仅 `NODE_ENV=test` 保留测试夹具。

适用于单台 Linux 服务器（Ubuntu 22.04/24.04、Debian 12 等）。示例路径 `/opt/xingji-mall`、数据目录 `/var/lib/xingji`、运行用户 `xingji`，请按实际环境替换。

> **单实例要求**：SQLite、定时任务、看门狗都在进程内，必须只运行 1 个 Node 实例（PM2 用 fork 模式，systemd 单服务）。如需多实例/高可用，请先把数据库替换为 PostgreSQL，并把调度器、看门狗拆分为独立进程。

---

## 1. 服务器准备

```bash
# 以 Ubuntu 为例
sudo apt update
sudo apt install -y nginx git curl ca-certificates
# 安装 Node.js 20 LTS（示例用 NodeSource；也可用 nvm/fnm，但需保证 systemd 能找到 node 路径）
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # 需 >= 20.9；本项目在 20.18 验证
npm -v
# 创建运行用户与目录
sudo useradd --system --create-home --shell /usr/sbin/nologin xingji
sudo mkdir -p /opt/xingji-mall /var/lib/xingji /etc/xingji /var/log/xingji
sudo chown -R xingji:xingji /opt/xingji-mall /var/lib/xingji /var/log/xingji
```

### 防火墙与端口
- 仅开放 `80/443`（Nginx）；**不要**对公网开放 `8787`。`.env` 中 `HOST=127.0.0.1`，由 Nginx 反代。
- 如使用云服务器，在安全组中同样只放行 80/443 与管理入口（建议再限制管理后台来源 IP / VPN）。

---

## 2. 部署应用

```bash
sudo -iu xingji
cd /opt/xingji-mall
# 获取代码（git clone 或上传发布包）
# git clone <repo> .

# 安装依赖（构建阶段需 devDependencies）
npm ci        # 或 npm install（如无 package-lock 时）
# 构建 H5
npm run build

# 生产依赖裁剪（保留 devDependencies 中的 miniprogram-ci 需要另行安装）
npm prune --omit=dev
# 若使用真实微信 CI 上传（RELEASE_MODE=wechat-ci），额外安装：
npm install --no-save miniprogram-ci@2.1.31
```

> 注意：
> - `npm prune --omit=dev` 会移除 Vite/TypeScript 等构建依赖；之后只需更新 H5 时需重新 `npm ci` 构建。
> - `miniprogram-ci` 放在 `server` 的 devDependencies 是为了让生产依赖漏洞审计保持干净（它的传递依赖较旧）。生产启用真实上传时请按上面方式单独安装，并关注其安全公告。
> - 如 `npm` 缓存目录属主异常：`npm_config_cache=/tmp/xingji-npm-cache npm ci`。

### 配置生产环境变量
```bash
sudo cp /opt/xingji-mall/.env.example /etc/xingji/xingji.env
sudo chown root:xingji /etc/xingji/xingji.env
sudo chmod 640 /etc/xingji/xingji.env
sudo vim /etc/xingji/xingji.env
```
`/etc/xingji/xingji.env` 只保留**启动级参数与初始默认值**（端口、数据目录、初始管理员、JWT 兜底密钥等）：
```dotenv
NODE_ENV=production
PORT=8787
HOST=127.0.0.1
DATA_DIR=/var/lib/xingji          # SQLite/上传/备份都在这里，备份到 /var/lib/xingji/backups
JWT_SECRET=<openssl rand -hex 32>
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<强密码>
```
- **其余所有运行/业务/集成参数都在管理后台 →「系统设置」（`/#/admin/settings`）中配置并保存到数据库**，数据库值优先于环境变量：AI Key/模型、小程序 AppID/Secret、发布模式与上传密钥路径、微信 Bot（智能机器人/自建应用/中继/通知 Webhook）、运费/包邮门槛/消费积分、公开访问地址、安全与 CORS、每日巡检/日报/备份时间、看门狗阈值等。环境变量中同名字段仅作为初始默认值；正常运营无需编辑 `.env`。
- 管理员首次启动时按 `ADMIN_PASSWORD` 创建；后续改密可在后台「改密」进行（建议上线前直接使用强密码并尽快改密一次）。
- 首次登录后请到 **系统设置** 检查并补全生产参数（公众号/小程序/微信支付、AI、企微 Bot、发布、通知、运费、看门狗等），再按 [WECHAT_PAY_SETUP.md](WECHAT_PAY_SETUP.md) 与 [WECHAT_SETUP.md](WECHAT_SETUP.md) 完成真实接入。
- 安全提示：后台系统设置会把集成密钥保存到 SQLite 数据库（只写不读，接口不回显），因此整个 `DATA_DIR`（含 `xingji.db*` 与 `backups/`）都属于敏感数据，需限制权限（建议 `chmod 700`、仅运行用户可读）并加密/隔离备份。`.env` 中的启动级密钥仍建议通过 systemd `EnvironmentFile` 或密钥管理服务注入；系统安全巡检会检查 `.env` 文件权限（需 600）。

### 初始化数据
- **全新生产库**：生产默认不写入任何演示商品/订单/活动（演示数据只在 `NODE_ENV=test` 自动化测试中写入）；首次启动只创建管理员。请通过管理后台 AI 上架商品、手动创建活动。
- **清理旧演示数据**：若沿用早期版本的数据目录，请停止服务 → 备份/删除 `data/` 或 `/var/lib/xingji` 下的 `xingji.db*`、`uploads/`、`backups/` → 重启（会仅创建管理员）。**不要**把演示账号、演示订单与演示数据带入正式环境。
- 如需迁移已上线的演示数据：在后台把商品/活动按需清理，修改管理员密码，关闭演示模拟，清除演示会员/订单/邀请记录与通知（可编写一次性 SQL，操作前备份）。

---

## 3. 使用 systemd 运行

1. 复制并修改单元文件（按实际路径/用户）。
```bash
sudo cp deploy/systemd/xingji-mall.service /etc/systemd/system/
sudo vim /etc/systemd/system/xingji-mall.service
```
关键点：
- `User=xingji`、`WorkingDirectory=/opt/xingji-mall`
- `EnvironmentFile=/etc/xingji/xingji.env`
- `ExecStart=/usr/bin/node server/src/index.js`（`which node` 确认路径）
- `DATA_DIR=/var/lib/xingji` 时 `ReadWritePaths=/var/lib/xingji /opt/xingji-mall/data`（默认示例已包含两者）
- 真实微信 CI 上传需要读取上传密钥（如 `/etc/xingji/private.wx.key`）；若放在受保护目录，请确保 `xingji` 用户可读并调整 `ProtectSystem`/`ReadWritePaths`。

2. 启动与开机自启
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now xingji-mall
sudo systemctl status xingji-mall --no-pager
journalctl -u xingji-mall -f
curl -fsS http://127.0.0.1:8787/api/health
```

### 备选：PM2
```bash
sudo npm install -g pm2
# 编辑 deploy/ecosystem.config.cjs 的 cwd / 日志路径
pm2 start deploy/ecosystem.config.cjs --env production
pm2 save
pm2 startup systemd   # 按输出执行提示命令
pm2 logs xingji-mall
```
- PM2 与 systemd 二选一即可。
- 应用内置每日备份/巡检/日报调度，PM2 只负责进程守护；进程崩溃后重新拉起时，看门狗/调度器随进程重启。

---

## 4. Nginx + HTTPS

1. 把域名 A/AAAA 记录解析到服务器公网 IP。
2. 申请证书（示例用 Let's Encrypt）：
```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d mall.example.com
```
3. 配置反向代理：
```bash
sudo cp deploy/nginx/xingji.conf /etc/nginx/conf.d/xingji.conf
sudo vim /etc/nginx/conf.d/xingji.conf   # 替换域名、证书路径
sudo nginx -t && sudo systemctl reload nginx
```
4. 验证：
```bash
curl -I https://mall.example.com/
curl -fsS https://mall.example.com/api/health
curl -I https://mall.example.com/uploads/  # 返回 404/403 均可，确认经 Nginx 转发
```
要点：
- 只有 `/api/`、`/uploads/`、`/static/`、`/` 转发到 `127.0.0.1:8787`；不要添加缓存到 `/api/`，不要改写 `/api/bot/wecom` 路径。
- `client_max_body_size 12m`（AI 上架图片上限 8MB）。
- `proxy_read_timeout 120s`（深度巡检包含 npm audit，可能 30-60 秒）。
- 应用在 `NODE_ENV=production` 时启用 `trust proxy`，能正确识别 HTTPS 与真实 IP。请确保 Nginx 传递 `X-Forwarded-For/Proto/Host`，否则登录限流和审计日志中的 IP 会失真。
- 上线后把 `.env` 的 `PUBLIC_BASE_URL` 设为 `https://mall.example.com`，重启服务，使发布二维码、分享链接、安全巡检正确。

---

## 5. 进程外看门狗（推荐）

进程内看门狗只能监控「Node 进程还活着」时的内存、磁盘、延迟、错误率等指标；如果进程挂掉、端口不可达，就需要外部看门狗。

### 配置
```bash
sudo install -m 755 /opt/xingji-mall/deploy/scripts/external-watchdog.sh /opt/xingji-mall/deploy/scripts/external-watchdog.sh
sudo bash -c 'cat > /etc/default/xingji-watchdog' <<'EOF'
HEALTH_URL=http://127.0.0.1:8787/api/health
FAIL_THRESHOLD=3
STATE_FILE=/var/run/xingji-watchdog.failcount
RESTART_CMD="systemctl restart xingji-mall"
# 可选：企业微信群机器人 Webhook 或你自己的通知网关
ALERT_WEBHOOK=
ALERT_TOKEN=
WATCHDOG_TAG=prod-mall-1
EOF
sudo chmod 600 /etc/default/xingji-watchdog
```
> 若用企业微信群机器人 Webhook，把 `ALERT_WEBHOOK` 设为 `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...`（脚本发送 `msgtype=markdown`）。`ALERT_TOKEN` 用于需要 Bearer 鉴权的自建网关。该文件包含 Webhook 密钥，请限制权限。

### 安装定时器
```bash
sudo cp deploy/systemd/xingji-watchdog.service /etc/systemd/system/
sudo cp deploy/systemd/xingji-watchdog.timer /etc/systemd/system/
# 若实际部署目录不是 /opt/xingji-mall，修改 service 中 ExecStart 路径
sudo systemctl daemon-reload
sudo systemctl enable --now xingji-watchdog.timer
systemctl list-timers | grep xingji
journalctl -u xingji-watchdog -f
```
行为：
- 每 30 秒检查健康接口，连续 3 次失败（约 90 秒）→ 发送告警 → 执行 `shell systemctl restart xingji-mall` → 计数清零；
- 服务恢复后发送恢复通知（若此前处于失败状态）；
- 自动恢复失败会再发一条告警；
- 也可改用 cron（示例）：`* * * * * root /opt/xingji-mall/deploy/scripts/external-watchdog.sh`（需在 `/etc/default` 外注入环境变量；更推荐 systemd timer）。

> 本地开发可不配置 `RESTART_CMD`；在后台「运维安全」页可以看到脚本路径与运行示例。看门狗脚本使用 `curl` 与 `logger`；请确保服务器安装 curl。状态文件目录需要运行用户/root 可写（systemd 默认 root 运行脚本时 `/var/run` 可用）。

---

## 6. 数据备份与恢复

- 运行时数据目录（默认 `data/`，生产示例 `/var/lib/xingji`）：
  - `xingji.db` + `-wal/-shm`：SQLite 数据库（WAL）
  - `uploads/`：AI 上架图片、商品主图、动态生成的转盘 PNG
  - `backups/`：每日 03:30（Asia/Shanghai）与手动/启动备份；保留最近 14 份
- 每日备份使用 better-sqlite3 在线备份 API（一致性快照），不阻塞读写。
- **异地备份**：本系统仅做本机保留。生产建议用 cron 同步到对象存储/另一台机器，并定期做恢复演练。例：
```bash
# /etc/cron.d/xingji-offsite（示例，需配置 rclone 或云 CLI 凭据）
15 4 * * * xingji rclone sync /var/lib/xingji/backups remote:xingji-backups --max-age 60d >/dev/null 2>&1
```
- 手动备份：后台「运维安全 → 立即备份」，或：
```bash
sqlite3 /var/lib/xingji/xingji.db ".backup '/var/lib/xingji/backups/manual-$(date +%F-%H%M).db'"
```
- 恢复：
```bash
sudo systemctl stop xingji-mall
cd /var/lib/xingji
cp backups/<备份文件> xingji.db
rm -f xingji.db-wal xingji.db-shm     # 关键：清理 WAL，避免旧日志回放
chown xingji:xingji xingji.db
sudo systemctl start xingji-mall
curl -fsS http://127.0.0.1:8787/api/health
```
（操作前再次备份当前 `xingji.db`。恢复后登录后台核对关键数据。）

---

## 7. 日常运维

| 时间（Asia/Shanghai） | 任务 | 说明 |
|---|---|---|
| 每日 03:30 | 数据库备份 | 保留 14 份，可手动/启动时补备 |
| 每日 08:30 | 深度安全巡检 | 含 `npm audit --omit=dev`；评分并落库；严重/高风险时通知老板 |
| 每日 09:00 | AI 经营日报 | 推送到企业微信应用消息（可选）/ 智能机器人长连接（老板先与机器人对话过）/ Webhook / 消息中心；日报含最新安全摘要 |
| 每 15 秒 | 进程内看门狗 | 内存/磁盘/事件循环/数据库/5xx；连续 2 次超阈值告警 |
| 每 30 秒 | 进程外看门狗（systemd timer） | 健康检查 + 告警 + 可选重启 |
| 每 8 秒 | 运维安全页轮询 | 仅当管理后台页面可见时刷新 |

- 查看日志：`journalctl -u xingji-mall -u xingji-watchdog -f`（PM2：`pm2 logs xingji-mall`）
- 常用接口：`GET /api/health`、`GET /api/admin/ops/status`（需管理员 JWT）
- 变更发布流程：拉取新代码 → `npm ci` → `npm run build` → `npm prune --omit=dev`（如需真实上传再安装 `miniprogram-ci`）→ `systemctl restart xingji-mall` → 验证健康检查、首页、后台、Bot（Bot 助理页查看智能机器人长连接是否「已认证」；URL 回调模式查看最近消息处理）。
- 定时任务时区：调度器固定使用 Asia/Shanghai；服务器系统时区可任意，但建议统一为 Asia/Shanghai 方便日志对齐。
- 若需要临时跳过每日巡检中的 `npm audit`（受网络限制）：设置 `OPS_SKIP_DEPENDENCY_AUDIT=true`；不建议长期关闭。

---

## 8. 生产安全检查清单

- [ ] 管理员密码为强密码（≥12 位、非默认），已清理旧演示数据/演示账号；`NODE_ENV=production`。
- [ ] 已在后台「系统设置」逐项核对生产参数（AI、小程序 AppID/Secret、发布、微信 Bot、通知 Webhook、运费/积分、JWT、CORS、巡检时间、看门狗阈值），并确认密钥只写不读、没有把测试 Key 留在生产库。
- [ ] `JWT_SECRET` 为 32 字节随机 hex；未提交 `.env`；`.env` 权限 600/640。
- [ ] 仅 Nginx 对外暴露 80/443；8787 绑定 127.0.0.1；SSH 限制来源、密钥登录。
- [ ] 管理后台与 `/api/admin` 建议在 Nginx/安全组层限制来源 IP 或接 VPN/零信任；登录失败限流已启用。
- [ ] HTTPS 证书有效且自动续期（certbot timer）；安全巡检检查证书剩余天数。
- [ ] 上传密钥、企微 Bot Secret / Token / EncodingAESKey、自建应用 Secret、AI Key 等最小权限与独立存放；定期轮换；服务器 IP 在微信 CI 白名单中（如用自建应用主动应用消息，还需加入企微应用可信 IP；智能机器人长连接/URL 回调不需要企微可信 IP，但 URL 回调需要公网 HTTPS）。
- [ ] 所有外部通知使用 HTTPS；Webhook/中继 Token 足够随机并限制权限；如不使用中继可留空。
- [ ] 每日备份成功、异地同步已配置、做过恢复演练；数据库与上传目录属主正确。
- [ ] 真实微信 CI 上传已实际验证一次；真实微信支付已完成后台配置并做了真实 0.01 元联调；已确认退款/对账/库存预占流程（当前未内置）。
- [ ] 依赖漏洞：`npm audit --omit=dev` 应为 0；devDependencies 的漏洞不会进入运行时，但构建机/发布机也需评估。
- [ ] 配置进程外看门狗、systemd `Restart=always`，并验证一次故障演练（停服务后能收到告警并自动恢复）。
- [ ] 有独立的外部可用性监控（Uptime Kuma/Prometheus/云监控）作为第二重保障。
- [ ] 活动演示模拟 `demoSimulation=false`（尤其是推三返一）；优惠券/奖品库存与预算已核对；实物奖品寄出流程有人负责。
- [ ] 隐私与合规：小程序/公众号隐私协议、用户信息收集告知、ICP 备案、AI 生成内容审核机制。

---

## 9. 故障排查

| 现象 | 排查 |
|---|---|
| 启动失败 `table activities has no column` | 旧数据库与新版 schema 不一致；本项目当前版本为初始版本，如你手动改过 `data/xingji.db`，请备份后用新库启动 |
| 页面 404/旧页面 | 确认已 `npm run build` 且服务从仓库根启动；H5 使用 Hash 路由（`/#/shop`）；检查 Nginx 是否转发到 8787 |
| 后台登录 429 | 登录失败限流（15 分钟 20 次）；等待或重启服务（限流为内存计数） |
| 深度巡检很慢/失败 | `npm audit` 需访问 npm registry；检查服务器网络与 DNS，或临时 `OPS_SKIP_DEPENDENCY_AUDIT=true` |
| 日报/预警没收到 | 后台 Bot 助理查看通道是否已启用；点「测试通知通道」；检查通知状态（failed/unconfigured）与错误信息；智能机器人长连接需显示「已认证」且老板先给机器人发过消息（官方主动推送前提）；URL 回调模式没有主动推送；自建应用需检查可信 IP、可见范围、`WECOM_TO_USER`；Webhook key |
| 微信 Bot 不回复/后台显示未认证 | 确认 `WECOM_BOT_MODE` 与凭据对应：长连接需 BotID + Secret；URL 回调需 Token + EncodingAESKey 且回调 URL 为 `/api/bot/wecom-bot`（receiveid 为空）；同一 BotID 只能有一条长连接；确认未同时运行旧进程/另一套环境 |
| 老板发消息只回「等待管理员在后台确认」 | 这是新绑定流程：管理员到 Bot 助理 → 微信身份绑定 → 待确认身份中点击「确认绑定」（身份为平台签名的 `from.userid`）；或配置 `WECOM_OWNER_USERID` / `WECOM_OWNER_OPEN_USERID` 预授权 |
| 手机扫发布二维码打不开 | `PUBLIC_BASE_URL` 不能是 `127.0.0.1/localhost`；必须公网 HTTPS 且证书有效；检查防火墙与 Nginx |
| 真实上传失败 | 检查发布页 checklist、上传密钥路径与权限、IP 白名单、AppID、`miniprogram-ci` 是否安装；查看发布日志/错误 |
| 看门狗不停告警 | 查看运维页指标与阈值；磁盘达到 85%/93% 属真实水位，需清理/扩容；可在 `.env` 调整阈值后重启 |
| 数据库被锁 `SQLITE_BUSY` | 单实例运行；检查是否有外部 sqlite 工具长时间写锁；`busy_timeout=5s` 已设置 |
| 备份恢复后数据不一致 | 恢复时务必删除 `xingji.db-wal/-shm` 再启动；操作前保留旧库 |
