// PM2 进程配置示例（与 systemd 二选一）。服务器上:
//   pm2 start deploy/ecosystem.config.cjs --env production
// 应用会从仓库根目录的 .env 读取配置；请将 cwd 改成实际部署路径。
module.exports = {
  apps: [
    {
      name: 'xingji-mall',
      cwd: '/opt/xingji-mall',
      script: 'server/src/index.js',
      instances: 1,              // 必须单实例：定时任务与看门狗在进程内
      exec_mode: 'fork',
      watch: false,
      env: { NODE_ENV: 'production' },
      max_memory_restart: '900M',
      kill_timeout: 20000,
      listen_timeout: 10000,
      out_file: '/var/log/xingji/mall-out.log',
      error_file: '/var/log/xingji/mall-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
