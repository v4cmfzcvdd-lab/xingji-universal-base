import { api, guestToken } from './api';

export interface WechatJsapiParams {
  appId: string;
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
}

interface PrepayResponse {
  orderId: number;
  orderNo: string;
  channel: 'h5';
  paymentId?: number | null;
  payParams: WechatJsapiParams;
}

interface WeixinJSBridgeLike {
  invoke: (name: string, params: Record<string, string>, callback: (result: { err_msg?: string }) => void) => void;
}

declare global {
  interface Window {
    WeixinJSBridge?: WeixinJSBridgeLike;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * H5 微信内 JSAPI 支付：向后台创建微信支付预下单，调起 WeixinJSBridge，
 * 成功后轮询订单状态（以微信支付回调结算为准）。只在微信内 H5 使用。
 */
export async function payOrderWithWechat(orderId: number): Promise<{ paid: boolean; pending: boolean }> {
  if (!/micromessenger/i.test(navigator.userAgent || '')) throw new Error('请在微信内打开商城并使用微信支付');
  const prepay = await api<PrepayResponse>('/payments/wechat/prepay', {
    method: 'POST', token: guestToken(), body: { orderId, channel: 'h5' },
  });
  await invokeWechatJsapiPay(prepay.payParams);
  const paid = await waitForOrderPaid(orderId);
  return { paid, pending: !paid };
}

function invokeWechatJsapiPay(params: WechatJsapiParams): Promise<void> {
  return new Promise((resolve, reject) => {
    const invoke = () => {
      try {
        window.WeixinJSBridge!.invoke('getBrandWCPayRequest', params as unknown as Record<string, string>, (res) => {
          const msg = res?.err_msg || '';
          if (msg === 'get_brand_wcpay_request:ok') { resolve(); return; }
          if (msg === 'get_brand_wcpay_request:cancel') {
            reject(Object.assign(new Error('已取消支付'), { code: 'CANCELLED' }));
            return;
          }
          reject(new Error(`微信支付未完成：${msg || '未知错误'}`));
        });
      } catch (error: any) {
        reject(new Error(error?.message || '调起微信支付失败'));
      }
    };
    if (window.WeixinJSBridge) { invoke(); return; }
    const onReady = () => { document.removeEventListener('WeixinJSBridgeReady', onReady); invoke(); };
    document.addEventListener('WeixinJSBridgeReady', onReady);
    window.setTimeout(() => {
      document.removeEventListener('WeixinJSBridgeReady', onReady);
      if (!window.WeixinJSBridge) reject(new Error('微信支付组件未就绪，请稍后重试'));
    }, 8000);
  });
}

async function waitForOrderPaid(orderId: number, attempts = 8, intervalMs = 700): Promise<boolean> {
  let synced = false;
  for (let i = 0; i < attempts; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const res = await api<{ order: { status: string } }>(`/orders/${orderId}`, { token: guestToken() }).catch(() => null);
    if (res?.order?.status === 'paid') return true;
    // 回调偶尔延迟：主动让服务端向微信查单一次，仍以订单最终状态为准。
    if (i >= 1 && !synced) {
      synced = true;
      // eslint-disable-next-line no-await-in-loop
      const sync = await api<{ paid?: boolean }>('/payments/wechat/sync', { method: 'POST', token: guestToken(), body: { orderId } }).catch(() => null);
      if (sync?.paid) return true;
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(intervalMs);
  }
  return false;
}
