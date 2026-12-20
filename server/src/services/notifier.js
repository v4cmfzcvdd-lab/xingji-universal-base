import { config } from '../config.js';
import { getDb } from '../db.js';
import { nowIso } from '../utils/time.js';
import { sendWecomMarkdown, wecomFileConfigured } from './wecom.js';
import { sendWecomBotProactive } from './wecom-bot.js';

function recordNotification({ channel, recipient, kind, title, content, status, error }) {
  const result = getDb().prepare(`
    INSERT INTO notifications (channel, recipient, kind, title, content, status, error, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(channel, recipient || null, kind, title, content, status, error || null, nowIso());
  return getDb().prepare('SELECT * FROM notifications WHERE id = ?').get(result.lastInsertRowid);
}

async function sendWebhook({ title, content, kind }) {
  if (!config.bot.webhookUrl) throw new Error('未配置 BOT_WEBHOOK_URL');
  const full = `### ${title}\n${content}`;
  const response = await fetch(config.bot.webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.bot.webhookToken ? { Authorization: `Bearer ${config.bot.webhookToken}` } : {}),
    },
    body: JSON.stringify({
      msgtype: 'markdown',
      markdown: { content: full.slice(0, 3800) },
      title,
      content: full.slice(0, 3800),
      kind,
      source: 'xingji-mall',
      sentAt: nowIso(),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Webhook 返回 ${response.status} ${text.slice(0, 120)}`);
  }
}

/**
 * 向老板 / 管理员推送通知：优先企业微信应用消息，其次智能机器人长连接主动推送、
 * 通用 Bot Webhook；都未配置/失败时以 simulated 状态落库，供后台「消息中心」查看。
 * 注意：智能机器人长连接的主动推送要求老板先在该单聊会话里给机器人发过消息（官方限制）。
 */
export async function notifyOwner({ kind = 'info', title, content, channel = 'auto' }) {
  const attempts = [];
  let delivered = null;
  const tryClawbot = channel === 'auto' || channel === 'wechat_clawbot';
  const tryWecom = channel === 'auto' || channel === 'wecom';
  const tryWecomBot = channel === 'auto' || channel === 'wecom_bot';
  const tryWebhook = channel === 'auto' || channel === 'webhook';
  // 微信 ClawBot 优先：管理员在 Bot 助理扫码绑定后，紧急告警直接通过微信主动发送。
  if (tryClawbot) {
    try {
      const clawbot = await import('./wechat-clawbot.js');
      const account = clawbot.getWechatClawbotAccount();
      if (account?.userId) {
        attempts.push({ channel: 'wechat_clawbot', recipient: '管理员微信（ClawBot）' });
        try {
          await clawbot.sendWechatClawbotText({
            toUserId: account.userId,
            text: `【${title}】\n${content}`.slice(0, 3500),
            account,
          });
          delivered = { channel: 'wechat_clawbot', recipient: '管理员微信（ClawBot）', status: 'sent', error: null };
        } catch (error) {
          attempts[attempts.length - 1].error = error.message;
        }
      }
    } catch (error) {
      attempts.push({ channel: 'wechat_clawbot', recipient: '管理员微信（ClawBot）', error: error.message });
    }
  }
  if (!delivered && tryWecom && wecomFileConfigured()) {
    attempts.push({ channel: 'wecom', recipient: config.wecom.toUser });
    try {
      await sendWecomMarkdown(`**${title}**\n${content}`);
      delivered = { channel: 'wecom', recipient: config.wecom.toUser, status: 'sent', error: null };
    } catch (error) {
      attempts[attempts.length - 1].error = error.message;
    }
  }
  if (!delivered && tryWecomBot && config.wecomBot.longConnectionConfigured) {
    const recipient = '老板企业微信（智能机器人）';
    attempts.push({ channel: 'wecom_bot', recipient });
    try {
      await sendWecomBotProactive({ title: `星集优选 · ${title}`, content });
      delivered = { channel: 'wecom_bot', recipient, status: 'sent', error: null };
    } catch (error) {
      attempts[attempts.length - 1].error = error.message;
    }
  }
  if (!delivered && tryWebhook && config.bot.webhookUrl) {
    attempts.push({ channel: 'webhook', recipient: config.bot.webhookUrl });
    try {
      await sendWebhook({ title, content, kind });
      delivered = { channel: 'webhook', recipient: config.bot.webhookUrl, status: 'sent', error: null };
    } catch (error) {
      attempts[attempts.length - 1].error = error.message;
    }
  }
  if (!delivered) {
    const failedAttempt = attempts.find((a) => a.error);
    if (failedAttempt) {
      delivered = {
        channel: failedAttempt.channel,
        recipient: failedAttempt.recipient,
        status: 'failed',
        error: attempts.map((a) => a.error).filter(Boolean).join('；').slice(0, 500),
      };
    } else if (config.env === 'test') {
      delivered = { channel: 'simulated', recipient: '本地消息中心', status: 'simulated', error: null };
    } else {
      delivered = { channel: 'unconfigured', recipient: '未配置通知通道', status: 'failed', error: '未配置真实通知通道：请配置企业微信机器人/通知 Webhook，或使用后台系统设置开启长连接主动推送' };
    }
  }
  const saved = recordNotification({
    channel: delivered.channel,
    recipient: delivered.recipient,
    kind,
    title,
    content,
    status: delivered.status,
    error: delivered.error,
  });
  return {
    id: saved.id,
    channel: saved.channel,
    recipient: saved.recipient,
    kind: saved.kind,
    title: saved.title,
    content: saved.content,
    status: saved.status,
    error: saved.error,
    createdAt: saved.created_at,
    simulated: saved.status === 'simulated',
  };
}

export async function notifyAdmin(kind, title, content) {
  // 后台站内消息，不推送到老板微信（如：实物中奖待发货）。
  const saved = recordNotification({ channel: 'admin', recipient: '后台', kind, title, content, status: 'pending', error: null });
  return { id: saved.id, status: saved.status };
}

export function listNotifications({ limit = 20 } = {}) {
  return getDb().prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(Math.min(100, Math.max(1, Number(limit) || 20))).map((row) => ({
    id: row.id, channel: row.channel, recipient: row.recipient, kind: row.kind, title: row.title,
    content: row.content, status: row.status, error: row.error, createdAt: row.created_at,
  }));
}
