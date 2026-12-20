import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  Bot, Send, Smartphone, Radio, BellRing, RefreshCw, CheckCircle2, AlertTriangle, Clock3, ShieldCheck, Link2,
  UserCheck, Trash2, UserPlus, Wifi, WifiOff, QrCode,
} from 'lucide-react';
import { adminToken, api } from '../../lib/api';
import { useFetch, usePolling } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { timeAgo } from '../../lib/format';
import type { BotPendingIdentity, BotStatus, NotificationItem, WechatClawbotLogin } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { ErrorBlock, RichText, Spinner } from '../../components/ui';

interface ChatMessage { id: number; role: 'user' | 'bot'; text: string; intent?: string; time: string }

const QUICK_COMMANDS = [
  '今日日报', '服务器状态', '安全巡检', '库存预警', '活动效果', '查看告警',
  '上架 白桃乌龙冷泡茶 价格 49.9 库存 80', '调价 秋日桂花乌龙茶 到 49.9', '暂停活动 大转盘', '开启活动 大转盘', '处理告警 1',
];

const CHANNEL_LABELS: { key: keyof BotStatus['channels']; label: string; hint: string }[] = [
  { key: 'wecomBotLongConnection', label: '智能机器人 · 长连接', hint: '推荐：WECOM_BOT_ID / WECOM_BOT_SECRET，无需公网' },
  { key: 'wecomBotUrlCallback', label: '智能机器人 · URL 回调', hint: '/api/bot/wecom-bot · WECOM_BOT_TOKEN / AESKEY' },
  { key: 'wecomCallback', label: '自建应用回调（可选）', hint: '/api/bot/wecom · 旧式 XML 加密回调' },
  { key: 'wecomSend', label: '自建应用消息（主动推送）', hint: 'WECOM_CORP_ID / AGENT_ID / SECRET' },
  { key: 'relay', label: '通用 Bot 中继', hint: 'POST /api/bot/relay · BOT_RELAY_TOKEN' },
  { key: 'wechatClawbot', label: '微信 ClawBot（iLink）', hint: '微信个人号官方 Bot · 管理员扫码直接绑定' },
  { key: 'webhook', label: '通知 Webhook', hint: 'BOT_WEBHOOK_URL' },
  { key: 'aiChat', label: '大模型自由问答', hint: 'AI_API_KEY' },
];

const EXTERNAL_CHANNELS = [
  'wecomBotLongConnection', 'wecomBotUrlCallback', 'wecomCallback', 'wecomSend', 'relay', 'wechatClawbot', 'webhook',
] as (keyof BotStatus['channels'])[];

const CHANNEL_NAMES: Record<string, string> = {
  wecom_bot: '企业微信智能机器人', wecom: '企业微信自建应用', relay: 'Bot 中继', wechat_clawbot: '微信 ClawBot',
};

const MODE_LABELS: Record<string, string> = {
  long_connection: '长连接', url_callback: 'URL 回调', none: '未配置',
};

const CONNECTION_LABELS: Record<string, string> = {
  disabled: '未启用', connecting: '连接中', connected: '已连接', authenticated: '已认证',
  reconnecting: '重连中', disconnected: '已断开', error: '连接异常', stopped: '已停止',
};

function notificationIcon(n: NotificationItem) {
  if (n.status === 'failed') return <AlertTriangle size={15} />;
  if (n.channel === 'simulated') return <Clock3 size={15} />;
  return <CheckCircle2 size={15} />;
}

export default function AdminBot() {
  const { adminUser } = useAuth();
  const statusFeed = useFetch<BotStatus>(() => api('/admin/bot/status', { token: adminToken() }), []);
  const status = statusFeed.data;
  usePolling(() => statusFeed.reload(), 8000, true);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1, role: 'bot', intent: 'welcome', time: new Date().toISOString(),
      text: '老板好，我是**星集 AI 店长**，全天候在线。\n\n你可以直接问我「今日日报」「服务器状态」「库存预警」「活动效果」，也可以直接下指令：「上架 白桃乌龙冷泡茶 价格 49.9 库存 80」「调价 山茶花精华油 到 119」「暂停活动 大转盘」。\n\n企业微信身份首次使用时管理员在右侧确认；微信 ClawBot 直接在本页右侧扫码绑定，管理员微信扫码后即可直接向我发指令。',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pendingBusy, setPendingBusy] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [clawbotLogin, setClawbotLogin] = useState<WechatClawbotLogin | null>(null);
  const [clawbotQrImage, setClawbotQrImage] = useState('');
  const [clawbotBusy, setClawbotBusy] = useState(false);
  const [clawbotVerifyCode, setClawbotVerifyCode] = useState('');
  const seqRef = useRef(2);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, sending]);

  const pushBot = (text: string, intent?: string) => {
    setMessages((prev) => [...prev, { id: seqRef.current++, role: 'bot', text, intent, time: new Date().toISOString() }]);
  };

  const send = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || sending) return;
    if (text.length > 500) { toast('指令请控制在 500 字以内', 'error'); return; }
    setMessages((prev) => [...prev, { id: seqRef.current++, role: 'user', text, time: new Date().toISOString() }]);
    setInput('');
    setSending(true);
    try {
      const res = await api<{ reply: string; intent: string }>('/admin/bot/simulate', { method: 'POST', token: adminToken(), body: { text } });
      pushBot(res.reply, res.intent);
      statusFeed.reload();
    } catch (error: any) {
      pushBot(`⚠️ 处理失败：${error?.message || '请稍后再试'}`, 'error');
    } finally {
      setSending(false);
    }
  };

  const testNotification = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const res = await api<{ notification: NotificationItem }>('/admin/ops/notifications/test', { method: 'POST', token: adminToken(), body: {} });
      const n = res.notification;
      toast(n.status === 'sent' ? `测试通知已发送（${n.channel}）` : n.status === 'failed' ? '测试通知发送失败，请检查通道配置' : '未配置外部通道，测试通知已保存到消息中心', n.status === 'sent' ? 'success' : n.status === 'failed' ? 'error' : 'info');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '发送失败', 'error');
    } finally {
      setTesting(false);
    }
  };

  const pushReport = async () => {
    if (pushing) return;
    setPushing(true);
    try {
      const res = await api<{ notification: NotificationItem }>('/admin/ops/report/send', { method: 'POST', token: adminToken(), body: {} });
      const n = res.notification;
      toast(n.status === 'sent' ? `今日日报已推送（${n.channel}）` : n.status === 'failed' ? '日报推送失败，已记录在消息中心' : '日报已生成并保存到消息中心（未配置外部通道）', n.status === 'sent' ? 'success' : n.status === 'failed' ? 'error' : 'info');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '推送失败', 'error');
    } finally {
      setPushing(false);
    }
  };

  const confirmBind = async (p: BotPendingIdentity) => {
    const key = `${p.channel}:${p.externalId}:bind`;
    if (pendingBusy) return;
    setPendingBusy(key);
    try {
      await api('/admin/bot/bind', { method: 'POST', token: adminToken(), body: { channel: p.channel, externalId: p.externalId } });
      toast('已确认绑定该微信/企业微信身份', 'success');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '绑定失败', 'error');
    } finally {
      setPendingBusy('');
    }
  };

  const dismissPending = async (p: BotPendingIdentity) => {
    const key = `${p.channel}:${p.externalId}:dismiss`;
    if (pendingBusy) return;
    setPendingBusy(key);
    try {
      await api('/admin/bot/pending/dismiss', { method: 'POST', token: adminToken(), body: { channel: p.channel, externalId: p.externalId } });
      toast('已忽略该待确认身份', 'info');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '操作失败', 'error');
    } finally {
      setPendingBusy('');
    }
  };

  const unbind = async (b: { channel: string; externalId: string; name: string }) => {
    if (!window.confirm(`确定解除 ${b.name} 的微信身份绑定（${CHANNEL_NAMES[b.channel] || b.channel} · ${b.externalId}）吗？`)) return;
    const key = `${b.channel}:${b.externalId}:unbind`;
    if (pendingBusy) return;
    setPendingBusy(key);
    try {
      await api('/admin/bot/unbind', { method: 'POST', token: adminToken(), body: { channel: b.channel, externalId: b.externalId } });
      toast('已解除绑定', 'success');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '解绑失败', 'error');
    } finally {
      setPendingBusy('');
    }
  };

  const simulateInbound = async () => {
    if (simBusy) return;
    setSimBusy(true);
    try {
      const res = await api<{ ok: boolean; result: { intent: string; bound: boolean; reply: string } }>('/admin/bot/simulate-inbound', {
        method: 'POST', token: adminToken(),
        body: { channel: 'wecom_bot', externalId: 'demo-owner', text: '帮助' },
      });
      if (res.result?.intent === 'unbound') toast('已模拟一条未绑定身份消息，请在下方「待确认身份」中确认', 'success');
      else toast('该演示身份已绑定，消息已按已有身份处理', 'info');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '模拟失败', 'error');
    } finally {
      setSimBusy(false);
    }
  };

  const channelSummary = useMemo(() => {
    if (!status) return { configured: 0, total: EXTERNAL_CHANNELS.length };
    const configured = EXTERNAL_CHANNELS.filter((key) => Boolean(status.channels?.[key])).length;
    return { configured, total: EXTERNAL_CHANNELS.length };
  }, [status]);

  const realChatConfigured = Boolean(status?.channels?.wecomBotLongConnection || status?.channels?.wecomBotUrlCallback || status?.channels?.wecomCallback || status?.channels?.wecomSend || status?.channels?.wechatClawbot);
  const clawbotStatus = status?.wechatClawbot;
  const clawbotConnected = Boolean(clawbotStatus?.connected);
  const clawbotLoginActive = Boolean(clawbotLogin && ['wait', 'scaned', 'need_verifycode'].includes(clawbotLogin.status));

  useEffect(() => {
    if (!clawbotLoginActive) return undefined;
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const res = await api<BotStatus['wechatClawbot']>('/admin/bot/wechat-clawbot/status', { token: adminToken() });
        if (cancelled) return;
        const login = res.login || null;
        setClawbotLogin(login);
        if (res.connected || login?.status === 'confirmed') {
          setClawbotQrImage('');
          statusFeed.reload();
          toast('微信 ClawBot 已连接，管理员微信身份已直接绑定', 'success');
          return;
        }
      } catch { /* 继续轮询 */ }
      if (!cancelled) timer = window.setTimeout(poll, 2000);
    };
    timer = window.setTimeout(poll, 1500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [clawbotLoginActive, clawbotLogin?.status]);

  const startClawbotBind = async () => {
    if (clawbotBusy) return;
    setClawbotBusy(true);
    try {
      const res = await api<BotStatus['wechatClawbot'] & { login: WechatClawbotLogin | null }>('/admin/bot/wechat-clawbot/qr', {
        method: 'POST', token: adminToken(), body: {},
      });
      setClawbotLogin(res.login || null);
      if (res.login?.qrcodeUrl) {
        const dataUrl = await QRCode.toDataURL(res.login.qrcodeUrl, {
          width: 560, margin: 1, errorCorrectionLevel: 'M',
          color: { dark: '#1E1B2E', light: '#FFFFFF' },
        });
        setClawbotQrImage(dataUrl);
      }
      toast('微信 ClawBot 二维码已生成，请用管理员微信扫码确认', 'success');
      statusFeed.reload();
    } catch (error: any) {
      toast(error?.message || '生成微信 ClawBot 二维码失败', 'error');
    } finally {
      setClawbotBusy(false);
    }
  };

  const submitClawbotVerifyCode = async () => {
    if (clawbotBusy) return;
    const code = clawbotVerifyCode.trim();
    if (!/^\d{4,8}$/.test(code)) { toast('请输入手机微信里显示的数字验证码', 'error'); return; }
    setClawbotBusy(true);
    try {
      const res = await api<BotStatus['wechatClawbot']>('/admin/bot/wechat-clawbot/verify-code', {
        method: 'POST', token: adminToken(), body: { code },
      });
      setClawbotLogin(res.login || null);
      setClawbotVerifyCode('');
    } catch (error: any) {
      toast(error?.message || '提交验证码失败', 'error');
    } finally {
      setClawbotBusy(false);
    }
  };

  const disconnectClawbot = async () => {
    if (!window.confirm('确定断开微信 ClawBot 吗？断开后微信里将不再回复经营指令，需要重新扫码绑定。')) return;
    setClawbotBusy(true);
    try {
      await api('/admin/bot/wechat-clawbot/logout', { method: 'POST', token: adminToken(), body: {} });
      setClawbotLogin(null);
      setClawbotQrImage('');
      statusFeed.reload();
      toast('已断开微信 ClawBot，并解除管理员微信身份绑定', 'success');
    } catch (error: any) {
      toast(error?.message || '断开失败', 'error');
    } finally {
      setClawbotBusy(false);
    }
  };

  const botMeta = status?.wecomBot;
  const longConn = botMeta?.longConnection;
  const pending = status?.pendingIdentities || [];
  const bindings = status?.bindings || [];

  return (
    <div className="admin-page bot-page">
      <AdminPageHeader kicker="WECHAT COPILOT" title="Bot 助理" subtitle="老板在微信里就能了解经营状态、管理商城：查日报、看库存、调价格、上架新品、开关活动、收安全告警。">
        <Link to="/admin/settings?group=bot" className="btn btn-ghost">去系统设置配置通道</Link>
        <button type="button" className="btn btn-ghost" onClick={() => statusFeed.reload()} disabled={statusFeed.loading}>{statusFeed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新通道状态</button>
      </AdminPageHeader>

      {statusFeed.error && !status ? <ErrorBlock message={statusFeed.error} onRetry={statusFeed.reload} /> : (
        <div className={`bot-layout ${status?.simulatorAvailable ? '' : 'bot-layout--single'}`}>
          <section className="panel chat-panel">
            <header className="chat-head">
              <div className="chat-head__identity">
                <span className="bot-avatar bot-avatar--lg"><Bot size={22} /></span>
                <div><strong>星集 AI 店长 <i className="online-dot" /></strong><span>经营汇报 · 指令执行 · 安全值守 · 7×24 在线</span></div>
              </div>
              <div className="chat-head__chips">
                <span className="admin-chip admin-chip--green">后台模拟器</span>
                <span className="admin-chip admin-chip--blue">当前身份：{adminUser?.name}</span>
              </div>
            </header>

            <div className="chat-messages" ref={listRef}>
              {messages.map((message) => (
                <div className={`chat-row chat-row--${message.role}`} key={message.id}>
                  {message.role === 'bot' ? <span className="bot-avatar"><Bot size={17} /></span> : <span className="user-avatar">{adminUser?.name?.slice(0, 1) || '老'}</span>}
                  <div className="chat-bubble">
                    {message.role === 'bot' ? <RichText text={message.text} /> : <p>{message.text}</p>}
                    <time>{timeAgo(message.time)}</time>
                  </div>
                </div>
              ))}
              {sending ? (
                <div className="chat-row chat-row--bot">
                  <span className="bot-avatar"><Bot size={17} /></span>
                  <div className="chat-bubble chat-bubble--typing"><span /><span /><span /> AI 店长正在处理…</div>
                </div>
              ) : null}
            </div>

            <div className="chat-quick">
              <span>常用指令</span>
              <div>
                {QUICK_COMMANDS.map((command) => (
                  <button type="button" key={command} className="quick-command" disabled={sending} onClick={() => send(command)}>{command}</button>
                ))}
              </div>
            </div>

            <div className="chat-input-bar">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder="对 AI 店长说点什么… 例如：上架 白桃乌龙冷泡茶 价格 49.9 库存 80"
                maxLength={500}
                aria-label="输入给 AI 店长的消息"
              />
              <button type="button" className="btn btn-primary chat-send" disabled={sending || !input.trim()} onClick={() => send()}>
                {sending ? <Spinner light size={17} /> : <Send size={17} />} 发送
              </button>
            </div>
            <p className="chat-footnote"><ShieldCheck size={13} /> 后台模拟器直接以当前管理员身份执行，无需绑定。真实微信/企业微信由平台签名提供发送者身份；首次使用请管理员在右侧「微信身份绑定」中确认官方身份（不需要发送绑定码）。所有上架、调价、活动开关操作都会写入审计日志。</p>
          </section>

          <div className="bot-side">
            <section className="panel bot-side-card">
              <div className="panel-head"><div><p className="panel-kicker">WECHAT CLAWBOT · iLink</p><h2>微信 ClawBot 扫码绑定</h2></div><span className={`admin-chip ${clawbotConnected ? 'admin-chip--green' : 'admin-chip--warm'}`}>{clawbotConnected ? '已连接' : '未连接'}</span></div>
              {clawbotConnected ? (
                <>
                  <div className="bind-howto"><p><strong>微信 ClawBot 已连接。</strong> 管理员微信 <code>{clawbotStatus?.userId || '—'}</code> 已直接绑定为「{clawbotStatus?.adminName || '管理员'}」，机器人标识 <code>{clawbotStatus?.botId || '—'}</code>。</p></div>
                  <p className="bind-tip">在微信里进入「微信 ClawBot」单聊，直接给星集 AI 店长发送「今日日报」「库存预警」「活动效果」等经营指令即可。连接时间：{clawbotStatus?.connectedAt ? timeAgo(clawbotStatus.connectedAt) : '—'}。</p>
                  <button type="button" className="btn btn-ghost btn-block" onClick={disconnectClawbot} disabled={clawbotBusy}>{clawbotBusy ? <><Spinner size={15} /> 处理中…</> : '断开连接'}</button>
                </>
              ) : (
                <>
                  <div className="bind-howto">
                    <p><strong>管理员扫码直接绑定。</strong> 点击生成二维码，用当前管理员微信扫描并确认登录；成功后该微信身份自动绑定为管理员，无需后台确认，也不需要填 APPID / Token / AESKey。</p>
                  </div>
                  {clawbotLogin?.qrcodeUrl ? (
                    <div className="wechat-dialog-qr">
                      <img src={clawbotQrImage} alt="微信 ClawBot 管理员绑定二维码" width={220} height={220} />
                      <p><strong>{clawbotLogin.status === 'wait' ? '等待扫码' : clawbotLogin.status === 'scaned' ? '已扫码，请在微信中确认' : clawbotLogin.status === 'need_verifycode' ? '请输入手机微信显示的数字验证码' : clawbotLogin.status === 'expired' ? '二维码已过期，请重新生成' : clawbotLogin.status === 'verify_code_blocked' ? '验证码多次错误，请重新生成二维码' : clawbotLogin.status === 'binded_redirect' ? '该微信 ClawBot 已经绑定过' : clawbotLogin.status === 'confirmed' ? '已确认，正在完成连接…' : (clawbotLogin.message || '请用微信扫码')}</strong></p>
                      {clawbotLogin.status === 'need_verifycode' ? (
                        <div className="row" style={{ gap: 8 }}>
                          <input className="input" value={clawbotVerifyCode} onChange={(event) => setClawbotVerifyCode(event.target.value)} placeholder="手机微信显示的数字" inputMode="numeric" />
                          <button type="button" className="btn btn-primary" disabled={clawbotBusy} onClick={submitClawbotVerifyCode}>提交验证码</button>
                        </div>
                      ) : null}
                      <p>{clawbotLogin.message || '请用管理员微信扫码，并在微信中确认登录。'}</p>
                    </div>
                  ) : null}
                  <button type="button" className="btn btn-primary btn-block" disabled={clawbotBusy} onClick={startClawbotBind}>
                    {clawbotBusy ? <><Spinner light size={15} /> 正在生成二维码…</> : <><QrCode size={17} /> {clawbotQrImage ? '重新生成绑定二维码' : '生成微信 ClawBot 绑定二维码'}</>}
                  </button>
                </>
              )}
              <div className="bot-side-note"><Link2 size={14} /><span>微信 ClawBot 是微信个人号的官方 Bot 通道（腾讯 iLink 协议 <code>ilinkai.weixin.qq.com</code>），与上方企业微信 Bot 不是同一产品，也不需要企业微信凭据。扫码后由本系统直接通过 iLink <code>getupdates</code> 长轮询接收消息、<code>sendmessage</code> 回复。</span></div>
              {status?.opsAgent ? (
                <div className="bot-side-note"><ShieldCheck size={14} /><span>内置运维 Agent：{status.opsAgent.configured ? `已启用 · 模型 ${status.opsAgent.model} · ${status.opsAgent.toolCount} 个系统工具` : '未配置大模型 API Key，暂时只能使用固定关键词指令。'} 可在 <Link to="/admin/settings?group=ai" className="text-link">系统设置 → AI 与比价</Link> 配置。</span></div>
              ) : null}
            </section>

            {botMeta && botMeta.mode !== 'none' ? (
              <div className={`bot-conn bot-conn--${longConn?.status || 'disabled'}`}>
                <span className="bot-conn__icon">{longConn?.authenticated && longConn?.wsConnected ? <Wifi size={17} /> : <WifiOff size={17} />}</span>
                <div>
                  <strong>企业微信智能机器人 · {MODE_LABELS[botMeta.mode] || botMeta.mode}</strong>
                  <span>
                    {botMeta.mode === 'long_connection'
                      ? `连接：${CONNECTION_LABELS[longConn?.status || 'disabled'] || longConn?.status}${longConn?.botId ? ` · BotID ${longConn.botId}` : ''} · 已处理 ${longConn?.messagesHandled ?? 0} 条`
                      : '接收地址 /api/bot/wecom-bot · receiveid 为空 · 加密 JSON stream 回复'}
                  </span>
                  {longConn?.lastError ? <em>{longConn.lastError}</em> : null}
                </div>
              </div>
            ) : null}

            <section className="panel bot-side-card">
              <div className="panel-head"><div><p className="panel-kicker">BOT CHANNELS</p><h2>消息通道</h2></div><span className={`admin-chip ${channelSummary.configured > 0 ? 'admin-chip--green' : 'admin-chip--warm'}`}>{channelSummary.configured}/{channelSummary.total} 已配置</span></div>
              <div className="channel-list">
                {CHANNEL_LABELS.map((channel) => {
                  const enabled = Boolean(status?.channels?.[channel.key]);
                  return (
                    <div className="channel-row" key={channel.key}>
                      <span className={`channel-dot ${enabled ? 'is-on' : ''}`} />
                      <div><strong>{channel.label}</strong><em>{channel.hint}</em></div>
                      <span className={`channel-state ${enabled ? 'is-on' : ''}`}>{enabled ? '已启用' : '未配置'}</span>
                    </div>
                  );
                })}
              </div>
              {status && !realChatConfigured ? (
                <p className="bot-config-empty">当前还没有可用的对话通道。请到 <Link to="/admin/settings?group=bot" className="text-link">系统设置 → 企业微信 Bot 与通知</Link> 配置企业微信通道；微信 ClawBot 直接在本页右侧扫码绑定。两者是不同产品，凭据互不通用。</p>
              ) : null}
              <div className="bot-side-note"><Link2 size={14} /><span>智能机器人长连接：<code>WECOM_BOT_ID</code> + <code>WECOM_BOT_SECRET</code>（推荐，无需公网）；URL 回调：<code>/api/bot/wecom-bot</code>。自建应用（可选）：<code>/api/bot/wecom</code>；中继：<code>POST /api/bot/relay</code>。完整步骤见 docs/WECHAT_SETUP.md。</span></div>
            </section>

            <section className="panel bot-side-card">
              <div className="panel-head"><div><p className="panel-kicker">IDENTITY BINDING</p><h2>微信身份绑定</h2></div></div>
              <div className="bind-howto">
                <p><strong>身份来自平台签名，不来自对话内容。</strong> 企业微信智能机器人不会下发「绑定码」；系统以回调 / 长连接中的 <code>from.userid</code> 为准（超管创建的机器人返回明文 userid，成员创建的返回加密 open_userid）。</p>
                <ol>
                  <li>老板先在微信 / 企业微信里给机器人发任意消息（如「帮助」）。</li>
                  <li>管理员刷新本页，在下方「待确认身份」中找到刚才的官方身份。</li>
                  <li>点击「确认绑定」，该身份即可向机器人下达经营指令。</li>
                </ol>
              </div>
              {status?.simulatorAvailable ? (
                <div className="bind-sim-row">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={simBusy} onClick={simulateInbound}>{simBusy ? <Spinner size={14} /> : <UserPlus size={14} />} 演示：模拟一条新身份消息</button>
                  <span>本地演示 / 联调用，不调用微信接口</span>
                </div>
              ) : null}

              <div className="pending-list">
                <strong>待确认身份 <small>{pending.length}</small></strong>
                {pending.length ? pending.map((p) => (
                  <div className="pending-row" key={`${p.channel}:${p.externalId}`}>
                    <span className="pending-row__icon"><Smartphone size={15} /></span>
                    <div className="pending-row__main">
                      <strong>{p.channelName}</strong>
                      <em title={p.externalId}>{p.externalId}{p.userId && p.userId !== p.externalId ? ` → ${p.userId}` : ''}</em>
                      <p>「{p.lastText || '（非文字消息）'}」· {p.messageCount} 条 · {timeAgo(p.lastSeenAt)}</p>
                    </div>
                    <div className="pending-row__actions">
                      <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(pendingBusy)} onClick={() => confirmBind(p)}>
                        {pendingBusy === `${p.channel}:${p.externalId}:bind` ? <Spinner light size={13} /> : <UserCheck size={13} />} 确认绑定
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(pendingBusy)} onClick={() => dismissPending(p)}>忽略</button>
                    </div>
                  </div>
                )) : <p className="muted-text">暂无。真实微信 / 企业微信里的未授权账号发来消息后会出现在这里；也可以先用上面的演示按钮体验流程。</p>}
              </div>

              <div className="binding-list">
                <strong>已绑定身份 <small>{bindings.length}</small></strong>
                {bindings.length ? bindings.map((b) => (
                  <div className="binding-row" key={`${b.channel}-${b.externalId}`}>
                    <span className="binding-row__icon"><Radio size={14} /></span>
                    <div><strong>{b.name} <small>{b.role === 'owner' ? '老板' : '管理员'}</small></strong><em>{CHANNEL_NAMES[b.channel] || b.channel} · {b.externalId}</em></div>
                    <div className="binding-row__side">
                      <span>{timeAgo(b.createdAt)}</span>
                      <button type="button" className="binding-remove" title="解除绑定" aria-label="解除绑定" disabled={Boolean(pendingBusy)} onClick={() => unbind(b)}><Trash2 size={13} /></button>
                    </div>
                  </div>
                )) : <p className="muted-text">尚未确认任何微信身份。确认后，只有已绑定的管理员可以执行写操作。</p>}
              </div>
              <p className="bind-tip">可选自动授权：环境变量 <code>WECOM_OWNER_USERID</code>（老板明文 userid）、<code>WECOM_OWNER_OPEN_USERID</code>（加密 open_userid）或 <code>BOT_RELAY_OWNER_ID</code>（中继身份）；配置后该身份首次发消息即自动绑定。</p>
            </section>

            <section className="panel bot-side-card">
              <div className="panel-head"><div><p className="panel-kicker">NOTIFICATIONS</p><h2>通知与推送</h2></div></div>
              <div className="notify-actions">
                <button type="button" className="btn btn-ghost" disabled={pushing} onClick={pushReport}>{pushing ? <Spinner size={15} /> : <Send size={15} />} 立即推送今日日报</button>
                <button type="button" className="btn btn-ghost" disabled={testing} onClick={testNotification}>{testing ? <Spinner size={15} /> : <BellRing size={15} />} 测试通知通道</button>
              </div>
              <div className="notification-list">
                {(status?.recentNotifications || []).slice(0, 7).map((n) => (
                  <div className="notification-row" key={n.id}>
                    <span className={`notification-status notification-status--${n.status}`}>{notificationIcon(n)}</span>
                    <div><strong>{n.title}</strong><em>{n.channel === 'simulated' ? '消息中心（未配置外部通道）' : n.channel} · {timeAgo(n.createdAt)}</em></div>
                    <span className={`notify-pill notify-pill--${n.status}`}>{n.status === 'sent' ? '已发送' : n.status === 'failed' ? '发送失败' : n.status === 'pending' ? '待处理' : n.status === 'delivered' ? '已送达' : '已留存'}</span>
                  </div>
                ))}
                {!status?.recentNotifications?.length ? <p className="muted-text">还没有通知记录。每日 09:00 的 AI 经营日报、安全巡检提醒与看门狗预警都会出现在这里。</p> : null}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
