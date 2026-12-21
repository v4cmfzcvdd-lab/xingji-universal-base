# 星集通用行业应用底座 v0.1.1 + AI 定制开发助手

发布日期：2026-12-21  
完整差异：<https://github.com/v4cmfzcvdd-lab/xingji-universal-base/compare/v0.1.0...v0.1.1>

v0.1.1 是 v0.1.0 之后的安全与依赖基线更新，没有新增业务功能，也没有数据库迁移。它包含了公开首日的安全加固、依赖清理和文档升级。

## 安全与稳定

- 启用 Helmet 内容安全策略（CSP），限制脚本 / 图片来源和连接目标。
- 公共 API、管理 API、Bot 回调加入每 IP 每分钟 600 次的通用限流；登录等严格限流保留。
- Bot 回调解密 / 解析失败返回通用错误；5xx 日志使用静态格式字符串。
- MCP token 解析去除正则；AI 定制开发在 Windows 下固定调用 `cmd.exe`。

## 依赖与 CI

- **`miniprogram-ci` 不再随默认安装**：它只用于真实微信小程序 CI 上传。需要时按 [docs/WECHAT_SETUP.md](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/blob/main/docs/WECHAT_SETUP.md) 单独安装 `miniprogram-ci@2.1.48`；不需要上传时完全不用安装。
- 移除其旧版传递依赖，升级 `vite` 至 6.4.6、`terser` 至 5.51.4，npm lockfile 更新；`npm audit` 0 vulnerabilities。
- `actions/checkout`、`actions/setup-node` 更新到 v7；CI / CodeQL 通过。
- 65 项后端测试全部通过，Web 构建通过。

## 文档与体验

- README 首屏重写：一句话定位、30 秒看懂、徽章、真实界面截图和「5 分钟本地体验」。
- 无需微信凭据的本地演示：

```bash
npm ci
cp .env.example .env
npm run build
NODE_ENV=test SEED_DEMO=true H5_GUEST_ACCESS=true npm start
```

> 这三个开关只用于本机演示，切勿用于公网生产环境。

- 英文 README、部署 / 微信接入 / 安全文档同步更新。

## 从 v0.1.0 升级

```bash
git fetch --tags
git checkout v0.1.1
npm ci
npm run build
# 按原部署方式重启服务
```

- 因为依赖和 lockfile 有变更，请重新执行 `npm ci` 和构建。
- 如果你使用真实小程序 CI 上传，升级后需要单独安装 `miniprogram-ci@2.1.48`。
- 启用 CSP 后，如果你的二次开发加载了额外外部脚本或字体，需要调整 `server/src/app.js` 中的 CSP 策略。
- 微信登录 / 支付 / 小程序 CI / AI 模型 / 授权比价 / 企业微信 Bot 仍需你自备真实凭据并联调；本项目不提供真实的商户凭据。

## 链接

- 仓库：<https://github.com/v4cmfzcvdd-lab/xingji-universal-base>
- 文档：<https://github.com/v4cmfzcvdd-lab/xingji-universal-base/tree/main/docs>
- 安全问题：按 [SECURITY.md](https://github.com/v4cmfzcvdd-lab/xingji-universal-base/blob/main/SECURITY.md) 私下报告，请勿公开提交漏洞细节。
