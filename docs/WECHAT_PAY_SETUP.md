# 真实微信登录与微信支付接入

本文对应「小程序内微信支付 + 微信内 H5（公众号 OAuth + JSAPI 支付）」真实链路。系统已移除生产路径上的模拟支付、游客登录与模拟登录；未配置凭据时相关功能会明确报错/不可用，不会再回退演示。

## 1. 必须准备的真实账号与凭据

| 模块 | 需要什么 | 在哪里配置（后台 → 系统设置 → 微信登录与支付） |
|---|---|---|
| 小程序登录 | 小程序 AppID、AppSecret；小程序需已发布/体验版可访问；服务器需请求 `api.weixin.qq.com` | 「小程序与发布」→ 小程序 AppID / AppSecret |
| H5 微信内登录 | 已认证服务号（或具备网页授权能力的公众号）AppID、AppSecret；公众号后台「网页授权域名」填写 H5 域名；`PUBLIC_BASE_URL` 为公网 HTTPS | 公众号 AppID / 公众号 AppSecret |
| 微信支付（小程序 + H5 微信内） | 微信支付商户号、32 位 APIv3 密钥、商户 API 证书序列号、商户 API 私钥 PEM、微信支付公钥/平台证书 PEM（及公钥 ID，公钥模式）；商户平台配置 JSAPI 支付授权目录/域名 | 商户号、APIv3 密钥、商户证书序列号、商户 API 私钥、微信支付公钥 ID、微信支付公钥/平台证书、支付回调地址 |
| 支付回调 | 公网 HTTPS、已备案域名，指向 `https://<你的域名>/api/payments/wechat/notify`（也可在设置中显式填写） | 支付回调地址（留空自动用对外访问地址拼接） |

> 密钥只写在后台「系统设置」中（数据库 `app_settings`），保存后接口不回显。生产环境仍可用 `.env` 作为初始默认值，但后台数据库值优先。所有支付/登录凭据都属于高敏感信息，请限制 `DATA_DIR` 与备份的访问权限。

## 2. 公众号网页授权域名与 H5 登录流程

1. 在微信公众平台 → 公众号设置 → 功能设置 → 网页授权域名，添加 H5 的域名（例如 `mall.example.com`）。
2. 将服务器 `.env` 或后台系统设置的「对外访问地址」设为 `https://mall.example.com`（必须与授权域名一致，HTTPS）。
3. 后台 → 系统设置 → 微信登录与支付：填写公众号 AppID / AppSecret。
4. 用户在微信内打开 `https://mall.example.com/#/shop`：
   - 未登录时会自动跳转到 `https://open.weixin.qq.com/connect/oauth2/authorize?...&scope=snsapi_base`；
   - 微信回调 `https://mall.example.com/api/auth/wechat/oauth/callback`；
   - 后端以 code 调用公众号 `sns/oauth2/access_token` 换取 openid，用 unionid（如有）关联小程序和公众号身份；
   - 后端签发一次性 ticket，回跳 `/#/auth/wechat?ticket=...`；前端用 `/api/auth/wechat/exchange` 换取登录 JWT；
   - 完成后回到原页面。
5. 普通浏览器打开 H5 商城会提示「请在微信内打开」；管理后台 `/admin`、发布确认页 `/release-confirm` 不受此限制。
6. 必须已在微信公众平台配置网页授权域名，否则微信会拒绝授权；本地 `127.0.0.1` 无法完成公众号 OAuth，真机联调请使用公网 HTTPS 域名。

## 3. 小程序登录

- 小程序 `miniprogram/utils/api.js` 使用 `wx.login()` 获取 code，调用 `POST /api/auth/wechat/mini`；后端用小程序 AppID/Secret 调 `sns/jscode2session` 换 openid 并建号/登录。
- 不再有 `/auth/guest` 游客兜底：未配置小程序 AppToken 或网络不通时，小程序会提示微信登录失败。`/auth/guest` 仅在 `NODE_ENV=test` 的自动化测试中存在。
- 小程序 `project.config.json` 的 AppID 与后台上架发布使用的小程序 AppID 应保持一致。

## 4. 微信支付流程（APIv3 JSAPI）

### 4.1 用户下单与支付
1. 用户确认订单 → `POST /api/orders` 创建 `pending` 订单（`pay_mode=wechat_jsapi`）。
2. 小程序/H5 调用 `POST /api/payments/wechat/prepay`，body `{ orderId, channel: 'mini' | 'h5' }`：
   - 后端校验订单归属、pending 状态、渠道对应微信身份（mini openid / 公众号 openid）；
   - 调用 `POST https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi`（商户 APIv3 签名）；
   - 返回 `payParams`（appId/timeStamp/nonceStr/package/signType=RSA/paySign）。
3. 小程序：`wx.requestPayment(payParams)`；H5 微信内：`WeixinJSBridge.invoke('getBrandWCPayRequest', payParams, ...)`。
4. 微信支付成功 → 微信服务器回调 `POST /api/payments/wechat/notify`：
   - 验证 `Wechatpay-Timestamp/Nonce/Signature/Serial`（微信支付公钥或平台证书）与时间戳窗口；
   - AES-256-GCM 解密 `resource`（APIv3 密钥）；
   - 校验商户号、AppID、金额、订单号；
   - 在 SQLite 事务内完成：订单置 paid、扣库存、核销优惠券、发放积分、推三返一结算、`payments` 记录置 paid/transaction_id；
   - 重复通知幂等；金额/签名异常返回非 2xx，微信会重试。
5. 前端在支付完成后轮询 `GET /api/orders/:id`，仅以订单状态 `paid` 为准；轮询期间会调用一次 `POST /api/payments/wechat/sync`，由服务端主动请求微信「查询订单」接口（`GET /v3/pay/transactions/out-trade-no/{订单号}?mchid=...`）并复核金额/商户号/AppID，回调延迟时也可完成真实结算。查单失败不影响继续轮询；仍以最终订单状态为准。

### 4.2 同单不重复支付
- `out_trade_no` 固定使用订单号，`payments` 表每单一条记录；90 分钟内重试复用同一 `prepay_id`；超时重新预下单前会先调用微信关单接口。
- 仍可能存在的边界：库存/优惠券在“下单→支付回调”之间发生变化导致结算失败；当前会返回错误并依赖微信重试/人工处理，**上线前建议进一步做支付前库存预占与自动退款/对账**（见第 7 节）。

### 4.3 支付相关接口
| 方法 & 路径 | 认证 | 说明 |
|---|---|---|
| POST `/api/payments/wechat/prepay` | 会员 JWT | 创建/复用预下单并返回 JSAPI 支付参数；`channel=mini` 或 `h5` |
| POST `/api/payments/wechat/notify` | 微信支付回调验签（无管理员 JWT） | 支付成功通知，验签解密并结算订单 |
| POST `/api/payments/wechat/sync` | 会员 JWT | 主动向微信查询该订单支付状态并兜底结算（已支付幂等） |
| POST `/api/auth/wechat/mini` | 无 | 小程序 code 登录 |
| GET `/api/auth/wechat/oauth/start`、`GET /api/auth/wechat/oauth/callback`、POST `/api/auth/wechat/exchange` | 无 | H5 公众号 OAuth 登录 |

### 4.4 配置检查与联调
- 在后台「系统设置 → 微信登录与支付」保存时，服务端会校验：APIv3 密钥必须为 32 位；商户私钥必须是可解析的 PEM 私钥；微信支付公钥/平台证书必须是可解析的 PEM 公钥或 X.509 证书。格式错误会直接拒绝保存。
- 填完参数后，`GET /api/meta` 的 `payment.configured / payment.channels.{mini,h5} / auth.h5.configured` 会反映配置状态；保存后立即热应用（`admin settings center` 测试覆盖保存、meta 生效、密钥不回显、恢复）。
- 生产支付必须使用真实商户号；不要用测试密钥上线。支付回调 URL 必须是公网 HTTPS，且不能被 Nginx 缓存/改写。
- 自动化测试（`server/test/wechat-auth-pay.test.js`）用本地生成的 RSA 密钥、AES-256-GCM 和 stub 的微信 REST 响应验证了：预下单请求签名、paySign、回调验签/解密、金额校验、结算幂等、H5 公众号身份关联。**这不等同于真实微信环境联调**；真实商户号/公众号/小程序必须按本节完成线上联调。

## 5. 系统设置字段清单（微信登录与支付分组）
- 公众号 AppID、公众号 AppSecret
- 商户号（mchid）、APIv3 密钥、商户证书序列号、商户 API 私钥（PEM）
- 微信支付公钥 ID（可选，PUB_KEY_ID_ 模式）、微信支付公钥/平台证书（PEM）
- 支付回调地址（可选，留空自动拼接）
- 小程序 AppID/AppSecret 位于「小程序与发布」分组

## 6. 本地/测试说明
- 只有 `NODE_ENV=test` 时，`/api/auth/guest`、`/api/orders/:id/pay`、比价模拟数据、Bot 模拟器、活动模拟好友、发布 mock 才存在，供自动化测试使用；生产/开发环境（`NODE_ENV!==test`）不会暴露。
- `npm test` 会运行真实签名/验签/解密/结算代码（仅微信 REST 接口被 stub），不代表真实微信账号已联通；上线前必须用真实凭据完成一次 0.01 元实付联调与退款验证。
- 当前未实现：微信支付退款、账单下载/对账、分账、支付前库存预占与自动退款。需要在上线前补齐或有对应人工流程。

## 7. 上线前支付检查清单
- [ ] 后台系统设置填好公众号、小程序、商户号、APIv3 密钥、证书序列号、商户私钥、微信支付公钥、回调地址，且 `GET /api/meta` 的配置标记为 true。
- [ ] `PUBLIC_BASE_URL` 为公网 HTTPS 且与网页授权域名、支付授权目录/回调域名一致。
- [ ] 公众号网页授权域名已配置；小程序 AppID 与发布配置一致。
- [ ] 用真实微信在 H5（微信内）与小程序内各完成一笔 0.01 元实付；核对订单状态、库存、优惠券、积分、推三返一与 `payments.transaction_id`。
- [ ] 关闭/超时未支付订单可重新发起支付，不重复扣款；重复回调不重复扣库存/积分（已有自动化验证）。
- [ ] 准备退款/对账/客服流程；当前系统未内置退款。
- [ ] 确认 `DATA_DIR` 与备份权限仅运行用户可读，密钥不出现在日志中。
