# 授权比价 API 接入契约

生产/开发环境的多平台比价固定走真实授权 API（`authorized_http`），**不会生成模拟行情或兜底报价**。只有 `NODE_ENV=test` 的自动化测试使用 `simulated` provider。

比价规则：**只比较同品牌、同产品（同型号/规格）**。跨品牌、相似款、不同规格的报价会被剔除；找不到同款时不展示比价，绝不用相似商品价格替代。

## 1. 后台配置

后台 → 系统设置 → **AI 与比价**：

| 字段 | 说明 |
|---|---|
| 授权比价 API 地址 | `POST` JSON 接口地址，公网 HTTPS |
| 授权比价 API Key | 通过 `Authorization: Bearer <Key>` 发送；数据源不鉴权可留空（只写不读） |
| 比价 API 超时（毫秒） | 1–60 秒，默认 10000 |
| 比价来源标识 | 商品页/后台展示的来源名称，例如「XX 授权比价」 |

对应环境变量（仅初始默认值/兜底）：`PRICE_COMPARE_ENDPOINT`、`PRICE_COMPARE_API_KEY`、`PRICE_COMPARE_TIMEOUT_MS`、`PRICE_SOURCE_LABEL`。

## 2. 请求

```http
POST <授权比价 API 地址>
Authorization: Bearer <API Key>
Content-Type: application/json
Accept: application/json
```

```json
{
  "title": "安踏健身握力环",
  "brand": "安踏",
  "model": "可选，型号/货号",
  "spec": "40-50LB",
  "barcode": "可选，EAN/条形码",
  "category": "家居生活",
  "priceCents": 2465,
  "marketPriceCents": 0
}
```

- `priceCents` / `marketPriceCents` 为人民币「分」的整数；以本站商品资料为查询线索。
- `brand` / `spec` / `barcode` 由商品资料自动带入；`model` 目前可由 API 调用方传入。数据源必须返回同品牌、同型号/规格的报价，并尽量带 `brand`、`title`、`model`、`spec`、`barcode`。
- 比价服务应返回各平台的公开/授权报价。请勿使用未授权爬虫抓取用户端价格。

## 3. 响应

接受两种形式：

```json
[ { "platform": "京东", "shopName": "京东自营旗舰店", "priceCents": 4590, "shippingCents": 0, "rating": 4.9, "sales": 1200, "url": "https://item.jd.com/xxx.html" } ]
```

```json
{ "quotes": [ { "...": "同上" } ] }
```

也可放在 `{ "data": { "quotes": [...] } }` 中。

Quote 字段：

| 字段 | 必填 | 说明 |
|---|---|---|
| `platform` | 是 | 平台名称（如京东/天猫/拼多多/抖音商城） |
| `shopName` | 建议 | 店铺名；缺省用平台名 |
| `brand` | 是* | 品牌；必须和商品品牌一致，否则该报价被剔除 |
| `title` | 是* | 平台商品标题；用于同名/同款校验 |
| `model` | 建议 | 型号/货号；同品牌但型号冲突则剔除 |
| `spec` | 建议 | 规格/容量/力度/版本；非通用规格冲突则剔除 |
| `barcode` | 建议 | 条形码/EAN；与目标冲突则剔除 |
| `priceCents` | 是 | 平台售价（分，正整数） |
| `platformKey` | 否 | 平台标识；缺省按 platform 生成 |
| `shippingCents` | 否 | 运费（分） |
| `rating` / `sales` | 否 | 评分/销量，没有可省略 |
| `url` | 否 | 商品链接；**只接受 http(s) URL**，其他协议会被丢弃 |

- 最多取前 30 条有效报价。
- 无有效报价 / HTTP 非 2xx / 超时都会返回明确错误，不会生成假数据。
- **同款过滤**：先要求同品牌；`barcode`/`model` 若双方都有且不一致则剔除；`spec` 若双方都有且不是「标准款/标准版/通用」等通用项、且不一致则剔除；否则用去掉品牌、营销词、标点后的标题做二元字符相似度，需达到 0.62，或 `model`/`barcode` 完全一致则判定同款。
- 经过滤没有相同商品报价时，返回 `PRICE_NO_SAME_PRODUCT`（HTTP 404），不展示任何比价行情；AI 上架只写 warning，不阻断草稿。
- 后端会按价格升序排序，计算最低/最高/均价/中位数与建议上架价（中位数 × 0.97，向下取整到 ¥x9 价格带）。

## 4. 当前实现位置

- `server/src/services/price-compare.js`：`authorizedHttpProvider` 与聚合逻辑；`PRICE_PROVIDERS.authorized_http`。
- `server/src/services/ai-listing.js`：AI 上架会自动调用比价；比价数据源未接入或请求失败时只写 warning 并跳过比价，不阻断 AI 草稿生成。
- 后台比价弹窗的「重新比价」会调用 `/api/admin/ai/listing/compare`，数据源未配置/不可用时直接报错。

## 5. 与你的 API 文档对齐

目前未收到你的授权数据源文档，因此以上是本系统约定的适配契约。拿到文档（接口地址、鉴权方式、请求/响应字段、限价、示例响应）后，只需修改 `authorizedHttpProvider` 中的请求体与 `normalizeAuthorizedQuote` 字段映射，无需改动上层和前端。**请勿在聊天中粘贴生产 Key**；Key 在后台「授权比价 API Key」中填写即可。

## 6. 验证

`server/test/price-compare-authorized.test.js`（生产模式下）验证：

- 生产环境调用授权 API，并把 Authorization/请求体发对；
- 非 http(s) 的商品链接被清洗；
- 未配置 endpoint 时抛出 `PRICE_PROVIDER_UNAVAILABLE`，不回退模拟；
- 上游非 2xx/无效报价时抛出 `PRICE_PROVIDER_FAILED`。
