import { config, DEFAULT_ADMIN_PASSWORD, DEFAULT_JWT_SECRET } from './config.js';
import { initDb, getDb, closeDb } from './db.js';
import { seedDatabase } from './seed.js';
import { createApp } from './app.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';
import { startWecomBotLongConnection, stopWecomBotLongConnection } from './services/wecom-bot.js';
import { startWechatClawbotMonitor } from './services/wechat-clawbot.js';

function assertProductionConfig() {
  if (config.env !== 'production') return;
  if (!config.jwtSecret || config.jwtSecret === DEFAULT_JWT_SECRET || String(config.jwtSecret).length < 32) {
    console.error('[security] 生产环境拒绝启动：JWT_SECRET 未配置、仍为默认值或长度不足 32 位。请在部署环境设置随机 JWT_SECRET 后重启。');
    process.exit(1);
  }
  if (!process.env.ADMIN_PASSWORD || config.adminPassword === DEFAULT_ADMIN_PASSWORD || String(config.adminPassword).length < 12) {
    console.error('[security] 生产环境拒绝启动：ADMIN_PASSWORD 未配置、仍为默认值或长度不足 12 位。请在部署环境设置独立的管理员密码后重启。');
    process.exit(1);
  }
}

async function main() {
  assertProductionConfig();
  initDb();
  const seeded = await seedDatabase();
  if (seeded === 'demo') console.log('[seed] 已写入演示数据（商品、活动、演示订单与管理员账号）');
  else if (seeded === 'admin') console.log('[seed] 已创建管理员账号（未写入演示数据）');
  const app = createApp();
  if (config.jwtSecret === DEFAULT_JWT_SECRET) {
    console.warn('[security] 正在使用默认 JWT_SECRET，请尽快在 .env 中配置随机密钥！');
  }

  const server = app.listen(config.port, config.host, () => {
    console.log('');
    console.log('  星集优选 · AI 管理运营商城 已启动');
    console.log(`  H5 商城 / 管理后台： http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`);
    console.log(`  健康检查：           http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}/api/health`);
    console.log(`  运行环境：${config.env} · AI：${config.aiConfigured ? '真实大模型' : '未配置（AI 上架需配置）'} · 发布：${config.release.mode} · 支付：微信支付 JSAPI`);
    console.log('');
    startScheduler();
    startWechatClawbotMonitor();
    if (config.wecomBot.longConnectionConfigured) {
      console.log(`  AI 店长 Bot：企业微信智能机器人长连接（BotID=${config.wecomBot.botId}）`);
      startWecomBotLongConnection();
    } else if (config.wecomBot.urlCallbackConfigured) {
      console.log('  AI 店长 Bot：企业微信智能机器人 URL 回调（/api/bot/wecom-bot）');
    }
  });

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const shutdown = (signal) => {
    console.log(`\n[shutdown] 收到 ${signal}，正在优雅退出…`);
    stopScheduler();
    stopWecomBotLongConnection();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason);
  });
  process.on('uncaughtException', (error) => {
    console.error('[uncaughtException]', error);
  });
}

main().catch((error) => {
  console.error('[startup] 启动失败：', error);
  process.exit(1);
});
