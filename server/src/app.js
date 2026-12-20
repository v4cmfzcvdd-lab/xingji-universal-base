import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { config } from './config.js';
import { requestMetrics } from './services/system.js';
import publicRoutes from './routes/public.js';
import adminRoutes from './routes/admin.js';
import aiDevRoutes from './routes/ai-dev.js';
import mcpRoutes from './routes/mcp.js';
import { initAiDev } from './services/ai-dev.js';
import botRoutes from './routes/bot.js';
import { loadAppSettings } from './services/app-settings.js';

export function createApp() {
  // 将后台「系统设置」写入的数据库配置应用到运行时 config（环境变量仅作默认值）。
  loadAppSettings();
  // AI 定制开发助手：建表并把上次进程中断的 implementing/validating 任务标为失败。
  try { initAiDev(); } catch (error) { console.warn('[ai-dev] 初始化失败：', error.message); }
  const app = express();
  app.disable('x-powered-by');
  if (config.env === 'production') app.set('trust proxy', 1);

  app.use(helmet({
    // Keep Helmet's default CSP, but allow the app's image previews (blob:) and
    // product photos (https:), plus the Vite dev websocket during development.
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'blob:', 'https:'],
        'connect-src': ["'self'", 'ws:', 'wss:'],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
  }));
  app.use(compression());

  // 性能与 5xx 统计（供看门狗与巡检使用）
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      requestMetrics.record(res.statusCode, ms);
    });
    next();
  });

  app.use(express.json({
    limit: '1mb',
    // 微信支付回调验签需要原始请求体（JSON 解析后无法还原空格与字段顺序）。
    verify: (req, res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith('/api/payments/wechat/notify')) req.rawBody = buf.toString('utf8');
    },
  }));

  // 可选跨域白名单（前后端同域部署时不需要；拆分域名/H5 独立部署时配置 CORS_ORIGINS）
  if (config.corsOrigins.length) {
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      const wildcard = config.corsOrigins.includes('*');
      if (origin && (wildcard || config.corsOrigins.includes(origin))) {
        res.setHeader('Access-Control-Allow-Origin', wildcard ? '*' : origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        if (req.method === 'OPTIONS') return res.status(204).end();
      }
      return next();
    });
  }

  // 静态资源：商品图与用户上传
  app.use('/static', express.static(config.publicDir, {
    index: false, dotfiles: 'deny', maxAge: '7d',
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  }));
  app.use('/uploads', express.static(config.uploadDir, {
    index: false, dotfiles: 'deny', maxAge: '7d', fallthrough: true,
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  }));

  // API
  // 必须先于 /api/admin 挂载，避免被 admin 路由通配/兜底吞掉。
  app.use('/mcp', mcpRoutes);
  app.use('/api/admin/ai-dev', aiDevRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/bot', botRoutes);
  app.use('/api', publicRoutes);

  app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));

  // H5 静态站点（HashRouter，无需服务端路由匹配）
  const indexHtml = path.join(config.webDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(config.webDist, {
      index: false, maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }));
    app.get('*', (req, res) => {
      if (req.method !== 'GET') return res.status(404).json({ error: '资源不存在' });
      return res.setHeader('Cache-Control', 'no-cache').sendFile(indexHtml);
    });
  } else {
    app.get('/', (req, res) => res.status(200).type('html').send(
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>星集优选</title><style>body{font-family:system-ui;background:#fff8f2;color:#221d2e;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:560px;padding:32px;background:#fff;border-radius:24px;box-shadow:0 20px 60px rgba(60,30,20,.12)}code{background:#fff0e8;padding:2px 8px;border-radius:6px}</style></head><body><main><h1>星集优选 · AI 管理运营商城</h1><p>后端已启动，但 H5 前端尚未构建。</p><p>请在项目根目录执行 <code>npm run build</code> 后刷新本页；或执行 <code>npm run dev</code> 访问 Vite 开发服务。</p><p>API 健康检查：<a href="/api/health">/api/health</a></p></main></body></html>',
    ));
  }

  // 统一错误处理
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    let status = Number(error.status) || 500;
    let message = error.message || '服务器内部错误';
    if (error.code === 'LIMIT_FILE_SIZE') { status = 413; message = '图片大小不能超过 8MB'; }
    else if (error instanceof SyntaxError && error.type === 'entity.parse.failed') { status = 400; message = '请求数据格式不正确'; }
    else if (error.type === 'entity.too.large') { status = 413; message = '请求数据过大'; }
    else if (error.code === 'SQLITE_BUSY') { status = 503; message = '系统繁忙，请稍后再试'; }
    if (status >= 500) {
      // eslint-disable-next-line no-console
      console.error('[error] %s %s -> %s:', req.method, req.originalUrl, status, error.message);
      if (config.isProd) message = '服务器开小差了，请稍后再试';
    }
    if (res.headersSent) return next(error);
    return res.status(status).json({ error: message });
  });

  return app;
}

export default createApp;
