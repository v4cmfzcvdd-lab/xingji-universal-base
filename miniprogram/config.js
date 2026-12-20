// 星集优选小程序配置
// BASE_URL 由后台系统设置「小程序 API 地址 / 对外访问地址」在真实 CI 发布时自动写入 config.runtime.js。
// 本地调试：可在 config.runtime.js 中填入 http://127.0.0.1:8787，并在开发者工具勾选「不校验合法域名」。
// 真机 / 上线：后台填写公网 HTTPS 域名，并在微信公众平台 → 开发管理 → 开发设置 → 服务器域名中
// 把该域名加入 request、uploadFile、downloadFile 合法域名。
const runtime = require('./config.runtime.js');

module.exports = {
  BASE_URL: (runtime && runtime.BASE_URL) || 'http://127.0.0.1:8787',
  BRAND: '星集优选',
  VERSION: '0.1.0',
};
