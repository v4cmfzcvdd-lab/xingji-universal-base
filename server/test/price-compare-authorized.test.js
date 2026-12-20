import test from 'node:test';
import assert from 'node:assert/strict';

// 生产模式（非 test）下比价必须走管理员配置的授权 API；不允许回退 simulated。
process.env.NODE_ENV = 'production';
process.env.PRICE_COMPARE_ENDPOINT = 'https://price.example.test/v1/quotes';
process.env.PRICE_COMPARE_API_KEY = 'price-test-key-123';
process.env.PRICE_COMPARE_TIMEOUT_MS = '5000';

const { config } = await import('../src/config.js');
const { comparePlatformPrices } = await import('../src/services/price-compare.js');
const originalFetch = globalThis.fetch;

test('production price comparison calls authorized API, sanitizes quotes and rejects cross-brand/similar items', async () => {
  let captured = null;
  globalThis.fetch = async (url, options = {}) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      quotes: [
        { platform: '京东', platformKey: 'jd', shopName: '京东自营旗舰店', brand: '测试品牌', model: 'X1', spec: '500ml', barcode: '6901234567890', title: '测试商品', priceCents: 12990, shippingCents: 0, rating: 4.9, sales: 1200, url: 'https://item.jd.com/1.html' },
        { platform: '天猫', shopName: '天猫官方旗舰店', brand: '测试品牌', model: 'X1', spec: '500ml', barcode: '6901234567890', title: '测试商品', priceCents: 13990, url: 'javascript:alert(1)' },
        { platform: '拼多多', shopName: '相似款店', brand: '别家品牌', model: 'Y9', title: '相似商品', priceCents: 9980, url: 'https://example.com/cheap' },
        { platform: '京东', shopName: '不同型号店', brand: '测试品牌', model: 'X2', spec: '500ml', title: '测试商品', priceCents: 10990, url: 'https://example.com/x2' },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const comparison = await comparePlatformPrices({ title: '测试商品', brand: '测试品牌', model: 'X1', spec: '500ml', barcode: '6901234567890', category: '食品饮料', priceCents: 12900, marketPriceCents: 15000, provider: 'simulated' });
  assert.equal(comparison.source, 'authorized_api');
  assert.equal(comparison.quotes.length, 2);
  assert.equal(comparison.quotes[0].priceCents, 12990);
  assert.equal(comparison.quotes[1].url, '', 'non-http(s) URLs must be stripped');
  assert.equal(comparison.summary.platformCount, 2);
  assert.equal(captured.url, 'https://price.example.test/v1/quotes');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.Authorization, 'Bearer price-test-key-123');
  const body = JSON.parse(captured.options.body);
  assert.equal(body.title, '测试商品');
  assert.equal(body.category, '食品饮料');
  assert.equal(body.priceCents, 12900);
  assert.equal(body.marketPriceCents, 15000);
  assert.equal(body.brand, '测试品牌');
  assert.equal(body.model, 'X1');
  assert.equal(body.spec, '500ml');
  assert.equal(body.barcode, '6901234567890');
  assert.equal(comparison.matchPolicy, 'same_brand_same_product');
  assert.equal(comparison.match.acceptedCount, 2);
  assert.equal(comparison.match.rejectedCount, 2);
  assert.ok(comparison.quotes.every((quote) => quote.brand === '测试品牌' && quote.model === 'X1'));
});

test('missing authorized endpoint fails closed in production (no simulated fallback)', async () => {
  const previous = config.priceCompare.endpoint;
  config.priceCompare.endpoint = '';
  try {
    await assert.rejects(
      comparePlatformPrices({ title: '测试商品', provider: 'simulated' }),
      (error) => error.code === 'PRICE_PROVIDER_UNAVAILABLE' && /授权比价 API 尚未配置/.test(error.message),
    );
  } finally {
    config.priceCompare.endpoint = previous;
  }
});

test('authorized API errors are surfaced, not replaced by generated quotes', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'rate limit exceeded' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(
    comparePlatformPrices({ title: '测试商品' }),
    (error) => error.code === 'PRICE_PROVIDER_FAILED' && /rate limit exceeded/.test(error.message),
  );
  // 无效报价不能产出“空/假”结果
  globalThis.fetch = async () => new Response(JSON.stringify({ quotes: [{ platform: '京东', price: 'not-a-number' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(comparePlatformPrices({ title: '测试商品' }), (error) => error.code === 'PRICE_PROVIDER_FAILED');
});

test.after(() => { globalThis.fetch = originalFetch; });
