import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { config } from '../config.js';
import { getDb, resolveDbPath } from '../db.js';

export const requestMetrics = {
  startedAt: Date.now(),
  total: 0,
  errors5xx: 0,
  last5xxAt: null,
  windowStart: Date.now(),
  windowTotal: 0,
  window5xx: 0,
  slowRequests: 0,
  lastRequestAt: null,
  record(statusCode, durationMs) {
    const now = Date.now();
    this.total += 1;
    this.windowTotal += 1;
    this.lastRequestAt = new Date(now).toISOString();
    if (statusCode >= 500) {
      this.errors5xx += 1;
      this.window5xx += 1;
      this.last5xxAt = this.lastRequestAt;
    }
    if (durationMs > 2000) this.slowRequests += 1;
    if (now - this.windowStart > 60_000) {
      this.windowStart = now;
      this.windowTotal = 0;
      this.window5xx = 0;
    }
  },
  snapshot() {
    return {
      total: this.total,
      errors5xx: this.errors5xx,
      errorRate5xx: this.total ? Number((this.errors5xx / this.total).toFixed(4)) : 0,
      windowTotal: this.windowTotal,
      window5xx: this.window5xx,
      recentErrorRate5xx: this.windowTotal ? Number((this.window5xx / this.windowTotal).toFixed(4)) : 0,
      last5xxAt: this.last5xxAt,
      slowRequests: this.slowRequests,
      lastRequestAt: this.lastRequestAt,
      startedAt: new Date(this.startedAt).toISOString(),
    };
  },
};

export async function getDiskUsage(target = config.dataDir) {
  try {
    const dir = fs.existsSync(target) ? target : path.dirname(target);
    const stats = await fs.promises.statfs(dir);
    const totalBytes = Number(stats.blocks) * Number(stats.bsize);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    return {
      path: dir,
      totalBytes,
      freeBytes,
      usedPct: totalBytes > 0 ? Number((((totalBytes - freeBytes) / totalBytes) * 100).toFixed(1)) : 0,
      freeGb: Number((freeBytes / 1024 ** 3).toFixed(2)),
    };
  } catch {
    return null;
  }
}

export async function collectSystemMetrics() {
  const memory = process.memoryUsage();
  const totalmem = os.totalmem();
  const heapStats = v8.getHeapStatistics();
  const heapLimitBytes = heapStats.heap_size_limit || (heapStats.total_available_size + memory.heapUsed);
  const load1 = os.loadavg()[0] || 0;
  const cores = Math.max(1, os.cpus()?.length || 1);
  let dbOk = true;
  try {
    getDb().prepare('SELECT 1').get();
  } catch {
    dbOk = false;
  }
  const dbFile = resolveDbPath();
  let dbSizeBytes = 0;
  try {
    if (dbFile !== ':memory:' && fs.existsSync(dbFile)) dbSizeBytes = fs.statSync(dbFile).size;
  } catch { /* ignore */ }
  const disk = await getDiskUsage(config.dataDir);
  return {
    timestamp: new Date().toISOString(),
    pid: process.pid,
    nodeVersion: process.version,
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    hostname: os.hostname(),
    env: config.env,
    uptimeSec: Math.round(process.uptime()),
    systemUptimeSec: Math.round(os.uptime()),
    heapUsedMb: Number((memory.heapUsed / 1024 / 1024).toFixed(1)),
    heapTotalMb: Number((memory.heapTotal / 1024 / 1024).toFixed(1)),
    heapLimitMb: Number((heapLimitBytes / 1024 / 1024).toFixed(0)),
    // 使用「已用堆 / V8 堆上限」衡量 OOM 风险；heapUsed / heapTotal 在空闲进程中也常高于 85%，不适合作为告警阈值。
    heapUsedPct: heapLimitBytes > 0 ? Number(((memory.heapUsed / heapLimitBytes) * 100).toFixed(1)) : 0,
    rssMb: Number((memory.rss / 1024 / 1024).toFixed(1)),
    rssPct: totalmem > 0 ? Number(((memory.rss / totalmem) * 100).toFixed(1)) : 0,
    systemMemUsedPct: totalmem > 0 ? Number((((totalmem - os.freemem()) / totalmem) * 100).toFixed(1)) : 0,
    load1: Number(load1.toFixed(2)),
    loadRatio: Number((load1 / cores).toFixed(2)),
    cores,
    dbOk,
    dbSizeMb: Number((dbSizeBytes / 1024 / 1024).toFixed(2)),
    diskUsedPct: disk?.usedPct ?? null,
    diskFreeGb: disk?.freeGb ?? null,
    diskPath: disk?.path ?? null,
    requests: requestMetrics.snapshot(),
  };
}
