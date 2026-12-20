# 截图说明

本目录共 **33 张**真实产品界面截图（PNG，非占位图）：31 张来自**原星集优选 AI 商城完整源码的演示环境**（2026-12-16 / 2026-12-17，随本次完整底座抽离一并保留），另有 2 张为 v0.1.0 新增的 **AI 定制开发** 页面（2026-12-19，见下方最后一节）。

> **来源与时效**：前 31 张截图展示的是原完整 AI 商城界面（H5 商城、管理后台、活动），为 v0.1.0 之前的历史基线；部分文案 / 布局 / 测试数 / 设置分组与当前代码有小幅差异（如旧截图仍显示旧测试数、旧设置分组或“模拟发布模式”文案），仅作历史真实界面与 UI 参考，请以当前版本的源码与实际页面为准。最后 2 张是 v0.1.0 新增的「AI 定制开发」页（本地 UI 测试环境实拍，顶部「模型 / 发布目标」信息做过脱敏改写为通用文字，不含真实域名 / 路径）。对外使用前请以当前版本实际页面为准。

## 截图分组

### 移动端 H5 商城（860 宽）

| 文件 | 页面 |
|---|---|
| `home.png` | 商城首页（AI 店长、活动中心、今日精选） |
| `product.png` | 商品详情（详情页设计渲染） |
| `cart.png` / `cart-empty.png` | 购物车 / 空购物车 |
| `checkout.png` | 结算页 |
| `orders.png` | 我的订单 |
| `profile.png` / `profile-after-referral.png` | 我的（邀请 / 推荐关系） |
| `activities.png` | 活动中心 |
| `activity-wheel.png` / `activity-wheel-result.png` | 幸运大转盘中奖前 / 中奖结果 |
| `activity-lottery.png` | 整点幸运抽奖 |
| `activity-queue.png` | 排队活动 |
| `activity-referral.png` | 推三返一 + 满额抽奖进度 |

### 管理后台（1440 宽）

| 文件 | 页面 |
|---|---|
| `admin-login.png` | 管理员登录 |
| `admin-dashboard.png` | 驾驶舱（经营指标、趋势、AI 洞察） |
| `admin-listing.png` / `admin-listing-draft.png` / `admin-listing-preview.png` / `admin-listing-published.png` | AI 上架：入口 / 草稿 / 预览 / 已发布 |
| `admin-products.png` | 商品管理 |
| `admin-activities.png` | 活动中心配置（可视化表单） |
| `admin-orders.png` | 订单管理 |
| `admin-bot.png` | Bot 助理（ClawBot / 企微 Bot / 身份绑定） |
| `admin-ops.png` / `admin-ops-after-audit.png` | 运维安全 / 巡检后 |
| `admin-releases.png` / `admin-releases-qr.png` / `admin-releases-live.png` | 小程序发布：列表 / 扫码确认 / 已上线 |
| `admin-settings.png` | 系统设置中心 |
| `release-confirm.png` | 发布确认页 |

### v0.1.0 新增：AI 定制开发（2 张，2026-12-19）

| 文件 | 页面 |
|---|---|
| `ai-dev-plan.png` | AI 定制开发页：待确认计划（需求理解 / 实施步骤 / 涉及文件 / 验收标准 / 风险提示；确认前不改源码） |
| `ai-dev-review.png` | AI 定制开发页：验证通过、待确认发布（改动文件、`npm test` / `npm run build` 校验结果、代码改动 diff、确认发布 / 取消） |

- 这两张是 v0.1.0 新增页面的本地 UI 测试环境实拍（真实页面，非设计稿 / 占位图）；顶部模型与发布目标文字做过脱敏改写，截图中的需求 / 文件为测试夹具内容。
- 其余 31 张见上文分组（原完整星集优选 AI 商城界面）。

## 使用约定

- 截图中的商品、订单、会员、活动均为演示数据，不含真实客户信息。
- 截图随本项目一起按根目录 `LICENSE`（Apache-2.0）提供，仅用于项目展示。
- 截图均来自真实运行页面；v0.1.0 新增的 AI 定制开发页配了 2 张（见上）。
