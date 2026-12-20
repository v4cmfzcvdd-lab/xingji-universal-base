# 活动插件开发指南（新增裂变玩法）

活动中心的目标是「不断增新的裂变模式」：**后端插件化 + 统一抽奖/发奖/次数/库存引擎 + 管理端动态类型 + 通用参与结果展示**。新增玩法通常只需要新增一个后端插件文件，并在前台补充该玩法特有的交互页面（如需要）。

## 1. 插件契约

每个插件位于 `server/src/activities/plugins/<type>.js`，默认导出一个对象：

```js
export default {
  type: 'wheel',                 // 唯一标识（与数据库 activities.type、URL、前端分支对应）
  name: '幸运大转盘',             // 管理后台与前台显示名称
  emoji: '🎡',
  description: '一句话介绍',
  defaultTheme: { primary: '#FF6B4A', accent: '#FFC93C', soft: '#FFF3E6', dark: '#3B1F1A' },
  defaultConfig: { /* 新建活动时的默认配置（必须能通过 validateConfig） */ },

  // 校验并归一化配置；非法时 throw appError('...')（HTTP 400）。必须返回完整配置。
  validateConfig(input = {}) { return normalizedConfig; },

  // 用户参与。ctx = { db, user, activity, dailyUsed, now }，activity = { id, type, name, config, theme, ... }
  // 必须返回 { kind, result, noEvent? }：
  //   kind: 写入 activity_events.kind（如 'draw' / 'queue' / 'custom'）
  //   result: 返回给前端并落库（JSON）
  //   noEvent: true 时不新增 activity_event（如排队重复取号）
  join(ctx) { return { kind: 'custom', result: { ... } }; },
};
```

注册：在 `server/src/activities/plugins/index.js` 中 `import` 并加入 `activityPlugins` 数组即可。`getPlugin(type)`、`listPlugins()`、管理端类型列表、配置校验、活动创建/更新、公开列表、活动详情、通用参与入口会自动识别。

> 若新玩法需要专属的后台操作（例如排队插队、补发奖励），可在插件对象上添加自定义方法（参考 `queue.js` 的 `adminAdvance(activityId)`），并在 `server/src/routes/admin.js` 中加受管理员鉴权的路由调用；不要绕过引擎的角色校验与审计。

## 2. 共享引擎能力（`server/src/activities/helpers.js`）

| 函数 | 说明 |
|---|---|
| `sanitizePrizePool(prizes, {min,max,wheel})` | 奖池校验/归一化：`id,name,emoji,type,value,weight,stock,shortName,minSpendCents`；校验重复 id、权重、库存、类型、金额等；返回规范化数组 |
| `drawFromPool({user, activityId, activityName, config, prizes, dailyUsed, baseDailyLimit, source})` | **抽奖核心**：校验可用次数（免费+额外余额）、按权重用密码学随机抽取、扣库存并持久化配置、消费次数（免费优先/额外余额）、发奖（积分/券/折扣券/免邮券/实物/谢谢参与）、返回 `{ prize, prizeIndex, reward, usedBonusSpin }` |
| `availableSpins({userId, activityId, baseDailyLimit})` | 返回 `{dailyUsed, bonusSpins, freeSpins, availableSpins, baseDailyLimit}`（转盘/抽奖使用） |
| `addBonusSpins(userId, activityId, amount)` / `getBonusBalance` | 额外抽奖余额（推三返一不再使用） |
| `ensureReferralQualification(userId, activity)` | 按已支付订单中的指定商品生成购买资格（`referral_qualifications`） |
| `pickPrize(prizes, seedText)` / `awardPrize(...)` | 满额抽奖按权重抽取奖品、扣库存与发奖 |
| `awardPrize({user, activityId, prize, source, activityName})` | 单独发奖（排队幸运号等）；实物奖品写入后台待寄出通知；返回统一奖励描述 |
| `queueOverview(activityId, userId)` / `advanceQueue(activityId)` | 排队视图/叫号 |
| `getReferralProgress(userId, activityId)` / `settleReferralRewardsForUser(userId)` / `syncReferralLotteryQueues(activityId)` | 推三返一购买资格/推荐进度/阶梯返还/抽奖排队轮次与幂等结算 |
| `appError(message, status, code)` | 抛出带 HTTP 状态与可选业务 code 的错误 |
| `saveActivityConfig(activityId, config)` | 扣减奖品库存后写回活动配置（会更新 updated_at，转盘图片缓存随之失效） |

### 参与流程（`engine.joinActivity`）
1. 校验活动存在、状态 `active`、在 `starts_at`–`ends_at` 窗口内。
2. 在 SQLite 事务中：取最新用户 → 计算今日抽奖次数 → 调用 `plugin.join(ctx)`。
3. 如插件未返回 `noEvent`，写入 `activity_events(activity_id, user_id, kind, result, created_at)`。
4. 事务提交后重新读取活动视图（`state`、`myEvents`）并返回 `{ ok, result, eventId, activity, user: {points, walletCents} }`。
5. 错误统一返回 `{error}`；活动暂停时返回 `INACTIVE`，次数用尽为 400 `NO_SPINS`，库存不足 409 `NO_PRIZE`。

**重要**：插件 `join` 内必须只做同步数据库操作（利于事务）；不要发网络请求、不要 `await`。

## 3. 新增一个玩法：示例「签到裂变」

目标：连续签到 2 天 + 邀请 1 位好友即可抽奖；演示插件骨架。

`server/src/activities/plugins/streak.js`：
```js
import { appError, drawFromPool, sanitizePrizePool, sanitizeStringArray, getBonusBalance } from '../helpers.js';
import { getDb } from '../../db.js';
import { nowIso } from '../../utils/time.js';

export default {
  type: 'streak',
  name: '连续签到裂变',
  emoji: '📅',
  description: '连续签到并邀请好友，解锁抽奖机会。',
  defaultTheme: { primary: '#2F8F6B', accent: '#FFC93C', soft: '#F0F7E9', dark: '#1F3D31' },
  defaultConfig: {
    dailyLimit: 1,
    requiredStreakDays: 2,
    bonusSpins: 1,
    rules: ['连续签到 2 天且邀请 1 位好友完成首单，即可获得 1 次抽奖机会'],
    prizes: [
      { id: 'p1', name: '5元券', emoji: '🎫', type: 'coupon', value: 500, weight: 30, stock: 200 },
      { id: 'p2', name: '100积分', emoji: '💎', type: 'points', value: 100, weight: 30, stock: -1 },
      { id: 'p3', name: '谢谢参与', emoji: '🍀', type: 'thanks', value: 0, weight: 40, stock: -1 },
    ],
  },
  validateConfig(input = {}) {
    const required = Math.max(1, Math.min(30, Math.floor(Number(input.requiredStreakDays) || 2)));
    const pool = sanitizePrizePool(input.prizes, { min: 1, max: 12 });
    return {
      dailyLimit: 1,
      requiredStreakDays: required,
      bonusSpins: Math.max(0, Math.min(10, Math.floor(Number(input.bonusSpins) || 0))),
      description: String(input.description || '').slice(0, 300),
      rules: sanitizeStringArray(input.rules, 8, 140),
      prizes: pool,
    };
  },
  join(ctx) {
    const { user, activity, dailyUsed } = ctx;
    if (activity.status !== 'active') throw appError('活动暂未开放', 400, 'INACTIVE');
    const config = activity.config;
    // 业务资格校验（示例）：演示中通过活动页“签到领取”动作发放额外抽奖机会后，再调用抽奖。
    // 你应在这里根据自己维护的表/字段判断资格，再决定是否允许抽奖。
    const draw = drawFromPool({
      user, activityId: activity.id, activityName: activity.name, config,
      prizes: config.prizes, dailyUsed, baseDailyLimit: 0, // 额外机会抽奖
      source: 'streak',
    });
    return { kind: 'draw', result: { ...draw, type: 'streak', message: draw.reward.message, title: draw.reward.title, label: draw.reward.label, emoji: draw.reward.emoji } };
  },
};
```
在 `plugins/index.js` 中注册：
```js
import streak from './streak.js';
export const activityPlugins = [wheel, lottery, queue, referral, streak];
```

### 配套需要做的事
1. **配置校验**：使用 `sanitizePrizePool`、`sanitizeStringArray`、明确数值范围；新字段补默认值。
2. **管理后台**：`/admin/activities` 的新建类型下拉来自 `/api/admin/activity-types`，自动出现；`AdminActivities.tsx` 的「配置提示」可按需补一条 `type` 分支（不加也能用 JSON 模板）。
3. **H5**：`pages/shop/ActivityPage.tsx` 目前内置 wheel/lottery/queue/referral 的前端交互；未知类型会落入通用参与区（显示插件名 + 立即参与按钮，调用同一 `/join`，结果统一用抽奖结果弹窗展示）。如新玩法需要专属界面（如签到日历/拼团列表），在活动页增加分支并按返回的 `result` 渲染；`DrawResult` 字段（`emoji/title/message/type`）可直接兼容。
4. **小程序**：`pages/activity/activity` 同理；需要专属界面时增加 `wx:if="{{type === 'streak'}}"` 区块，并参考 `spinLottery` 的调用方式。
5. **Bot**：如需 Bot 支持新玩法指令，在 `bot.js` 的 `findActivityByHint` 别名表和意图正则中追加关键词；管理仍可通过通用「暂停/开启活动 + 名称」操作。
6. **测试**：在 `server/test` 添加：配置校验（非法/合法）、参与成功/失败、次数/库存扣减、持久化与查询视图。
7. **文档**：更新本文件与 README 玩法列表。

## 4. 设计约束与建议
- **幂等与事务**：所有写操作同步执行，由引擎事务包裹；需要幂等唯一约束（如 `referral_rewards` 唯一键）请自行建表并加唯一索引。
- **次数**：用 `dailyUsed`（今日、该活动、`kind='draw'` 的 `activity_events` 数）+ 额外余额模型；不要另起一套互不兼容的计数。
- **奖品库存**：优先使用 `drawFromPool` 以复用库存扣减/更新与发奖逻辑；若用自定义池，请沿用 `sanitizePrizePool` 结构与 `awardPrize`。
- **奖励到账**：积分、优惠券、免邮券、实物（待寄出）与「谢谢参与」已有统一发放；新的权益类型（如余额、成长值）可在 `awardPrize` 中扩展 `type` 分支，同时更新 `sanitizePrizePool` 允许列表、前端类型文案（`format.ts` 的 `prizeTypeLabel` 与后端 `prizeTypeLabel`）和配置提示。
- **活动生命周期**：`status: active/paused/ended`；`starts_at/ends_at` 可选。公开接口只返回 active 且在当前窗口内的活动。
- **前端返回约定**：抽奖类 `result` 建议包含 `{ prize:{id,name,emoji,type,value}, prizeIndex?, reward, message, title, label, emoji, type }`，通用结果弹窗可直接使用；非抽奖类可自定义 `result` 并在专属界面渲染。
- **演示模拟**：如提供演示按钮，务必以配置开关（如 `demoSimulation`）控制，并在后台配置说明中提醒正式上线关闭；不要默认对所有人都开放无限制模拟。
- **安全**：不要把「是否中奖」的判断放到前端；抽奖结果由服务端决定。不要在插件中信任 `ctx` 以外的客户端数据。
- **活动类型不可变更**：活动创建后 `type` 不允许修改（引擎校验），避免历史事件语义错乱。
- **扩展前端动态化**：若希望新玩法无需改前端，可把结果页做成通用字段（emoji/title/message/actionText…）；本项目已对未知类型提供通用参与区兜底。

## 5. 现有插件速查
| type | 关键配置 | 说明 |
|---|---|---|
| `wheel` | `dailyLimit`, `prizes`(2-8) | 转盘扇区顺序 = prizes 顺序；`prizeIndex` 用于前端旋转定位；转盘 PNG 由 `wheel-art.js` 生成（含 `shortName`） |
| `lottery` | `dailyLimit`, `prizes`(1-12) | 即点即抽；H5/小程序有高亮动画 |
| `queue` | `minutesPerPerson`, `luckyPositions`, `maxPerDay`, `luckyReward` | 每人每天一个号；1 号等幸运号取号即得奖励；管理端可叫号；前台刷新同步状态；不依赖抽奖次数 |
| `referral` | `requireDesignatedProduct`（默认 true，是否必须购买指定商品）, `minCumulativePaidCents`（默认 50000 = ¥500，0 为不限制；按全部已支付订单累计实付）, `qualifyingProductIds`, `requiredInvites`, `rewardTiers`（长度=requiredInvites；每档 `{rewardType: percent|fixed,rewardPercent,fixedRewardCents}`）, `drawThreshold`, `prizePublic`, `poolIncrementCents`, `poolCapCents`, `demoSimulation`, `drawPool` | 购买指定商品才有推荐资格；好友购买指定商品且晚于邀请人获得资格才计数；每成功推荐 1 位到账一档阶梯奖励，全部到账后获得抽奖资格并自动进入当前轮排队；本轮人数达到 `drawThreshold`（默认 500）后开始 24 小时倒计时，倒计时结束后本轮资格用户可手动抽奖一次；本轮开奖后新资格用户自动进入下一轮。公开模式展示实时奖金池（默认 +¥100/人，封顶 ¥50,000）与奖品，不公开时不展示奖品价值/奖金池（人数与倒计时仍展示） |
