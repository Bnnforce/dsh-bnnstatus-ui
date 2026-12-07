/**
 * dsh-bnnstatus-ui — 状态中心（入口）
 *
 * 只做一件事：把 /bnnstatus/* 端点挂上。
 *
 * **只读插件**：不写业务数据、不触发任务、不重启引擎。
 * 它是仪表盘，不是方向盘。
 *
 * 数据来源（全部只读扫描）：
 *   · ~/.dsh/plugins/*              插件清单与版本
 *   · {Bot}/任务中心/tasks.json      任务定义
 *   · ~/.dsh/state/task-center/      last-run + journal
 *   · {Bot}/dshqqbot/extension-packs/bnn-custom/hooks/*  钩子
 *   · 各 data 目录下的 *.log / *.jsonl  诊断日志
 */
import { installStatusRoute, settingsToken, ROUTES } from './status-route.js';
import {
  collectAll, collectTasks, collectHooks, collectLogs,
  readLogTail, collectJournal, listPlugins, buildRunKeyRegistry,
} from './status-collect.js';
import {
  listTests, runTest, checkRepairs, runRepair, readRepairLog,
} from './status-repair.js';

export const name = 'bnnstatus-ui';
export const inject = [];

let installed = false;

export function apply(ctx) {
  if (installed) return;
  installed = true;

  const logger = ctx?.logger ?? console;

  try {
    installStatusRoute(ctx, logger);
    logger.info?.('[bnnstatus-ui] 状态中心已挂载');
    try {
      const all = collectAll();
      logger.info?.(('[bnnstatus-ui] 首次采集：插件 %d / 任务 %d / 钩子 %d / 日志 %d｜健康 %s')
        .replace('%d', all.plugins.length)
        .replace('%d', all.tasks.tasks?.length ?? 0)
        .replace('%d', all.hooks.hooks?.length ?? 0)
        .replace('%d', all.logs.logs?.length ?? 0)
        .replace('%s', all.health.level));
    } catch { /* 采集失败不影响挂载 */ }
  } catch (err) {
    installed = false;
    logger.warn?.('[bnnstatus-ui] 挂载失败: ' + (err instanceof Error ? err.message : String(err)));
  }
}

export {
  collectAll, collectTasks, collectHooks, collectLogs,
  readLogTail, collectJournal, listPlugins, buildRunKeyRegistry,
  listTests, runTest, checkRepairs, runRepair, readRepairLog,
  settingsToken, ROUTES,
};

export default {
  name,
  inject,
  apply,
  collectAll, collectTasks, collectHooks, collectLogs, readLogTail, collectJournal, listPlugins,
  buildRunKeyRegistry, listTests, runTest, checkRepairs, runRepair, readRepairLog,
};
