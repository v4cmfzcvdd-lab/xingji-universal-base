import wheel from './wheel.js';
import lottery from './lottery.js';
import queue from './queue.js';
import referral from './referral.js';

/**
 * 活动插件注册表。
 * 新增裂变玩法：在本目录添加一个导出契约对象的文件，并在这里 import + 加入数组即可；
 * 后台活动类型列表、配置校验、抽奖引擎与 H5/小程序通用抽奖结果展示会自动识别。
 */
export const activityPlugins = [wheel, lottery, queue, referral];

export const pluginMap = new Map(activityPlugins.map((plugin) => [plugin.type, plugin]));

export function getPlugin(type) {
  return pluginMap.get(type) || null;
}
