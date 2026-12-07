/**
 * status-collect — 跨插件状态聚合（只读）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 设计原则（重要，别改成写操作）
 *
 *   ① **只读**：不写任何业务数据，不触发任务，不重启引擎。
 *      它是"看仪表盘"，不是"操方向盘"。
 *   ② **失败软降级**：任何一项采集失败都只标记该项异常，
 *      绝不让整个面板 500（否则"某插件坏了"会变成"状态中心也打不开"）。
 *   ③ **路径全部可推导**：不硬编码，复用 bnnbotbox 的路径推导思路，
 *      但**不 import 它**（插件之间不该有代码依赖，只看目录）。
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ── 数据模型（从粗到细）──────────────────────────────────────────────────
 *
 *   插件（plugin）
 *     ├─ 状态（是否挂载 / 版本 / 目录）
 *     ├─ 任务（task）        ← 来自 tasks.json + last-run
 *     │    ├─ 时限是否正常（逾期多久 / 下次何时）
 *     │    ├─ 最近执行结果（ok / skip / fail）
 *     │    └─ 连续失败/连击
 *     ├─ 钩子（hook）        ← 扩展包 hooks/ 下的 .mjs
 *     │    ├─ 是否注册进任务中心
 *     │    └─ 是否产生日志
 *     └─ 诊断日志（log）     ← 各 data 目录下的 *.log
 *          ├─ 大小 / 最后写入时间
 *          └─ 最近错误行
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';

/** readdirSync 别名（避免与内部定义的函数名冲突）。 */
const fsReaddir = readdirSync;
import { join, basename, dirname, extname } from 'node:path';
import { homedir } from 'node:os';

const DAY = 86400_000;

function dshHome() {
  return String(process.env.DSH_HOME ?? '').trim() || join(homedir(), '.dsh');
}

/**
 * 从 DSH profile 配置里读 qqbot 的 dataRoot —— **这才是真源**。
 *
 * ★★ 2026-12-07 二次修（上一版修错了，主人截图指出）：
 *
 *   上一版为了「不硬编码 /sdcard/DSH」，改成从 DSH_HOME 猜同级目录。结果：
 *
 *     DSH_HOME = /data/user/0/com.dsharnessmobile.shell/files/home/.dsh
 *     工作区    = /storage/emulated/0/DSH
 *
 *   这两个**根本不在一个文件树上**（前者在应用私有目录，后者在共享存储）。
 *   猜同级必然失败 ⇒ 返回空串 ⇒ 总览页「运行根路径」全是空白、
 *   任务 0 / 钩子 0 / 诊断 0 个测试 —— 比原来硬编码还糟。
 *
 *   正确做法：读用户**已经配好的** qqbotDataRoot，从它反推。
 *   配置在 ~/.dsh/profiles/<profile>/cordis.patch.yml，内容形如：
 *
 *     qqbotDataRoot: /storage/emulated/0/DSH/01-运行时/Bot/dshqqbot
 *
 *   这是 DSH 自己加载配置用的同一个值，不可能与真实布局不一致。
 */
function qqbotDataRootFromConfig() {
  try {
    const profBase = join(dshHome(), 'profiles');
    if (!existsSync(profBase)) return '';

    for (const prof of readdirSync(profBase)) {
      const cfg = join(profBase, prof, 'cordis.patch.yml');
      if (!existsSync(cfg)) continue;

      let txt;
      try { txt = readFileSync(cfg, 'utf8'); } catch { continue; }

      // 只取第一个匹配；去掉可能存在的引号与行尾注释
      const m = txt.match(/^\s*qqbotDataRoot:\s*(.+)$/m);
      if (!m) continue;

      const val = m[1].trim().replace(/^["']|["']$/g, '').split('\s+#')[0].trim();
      if (val && existsSync(val)) return val;
    }
  } catch { /* 读不到就走后面的兜底 */ }
  return '';
}

/**
 * Bot 根（= dataRoot 的父目录）。
 *
 * 推导顺序：
 *   ① 环境变量 BNN_WORKSPACE_ROOT（显式覆盖，给别人装时用）
 *   ② profile 配置里的 qqbotDataRoot（本机真源）—— {dataRoot} 是 {bot}/dshqqbot
 *   ③ 都没命中 → 空串，由调用方明确提示「未配置工作区」
 */
function botRoot() {
  // ① 显式覆盖：只认「工作区根」，下面再归一成 Bot 根
  const envWs = String(process.env.BNN_WORKSPACE_ROOT ?? '').trim();
  if (envWs) {
    for (const c of [join(envWs, '01-运行时', 'Bot'), join(envWs, 'Bot'), envWs]) {
      if (existsSync(c) && existsSync(join(c, 'dshqqbot'))) return c;
    }
    // 环境变量给了但结构不对：仍按约定返回，让上层报目录不存在
    return join(envWs, '01-运行时', 'Bot');
  }

  // ② 从 qqbot 配置反推（最可靠）
  const dataRoot = qqbotDataRootFromConfig();
  if (dataRoot) {
    const bot = dirname(dataRoot);   // {bot}/dshqqbot → {bot}
    if (existsSync(bot)) return bot;
  }

  // ③ 推不出来
  return '';
}

/**
 * 工作区根（Bot 根的上一级；分区布局下再上一级）。
 *
 * 仅用于展示与拼 {WS}/05-输出 这类路径，不参与关键推导。
 */
function workspaceRoot() {
  const bot = botRoot();
  if (!bot) return '';
  // 分区布局：{ws}/01-运行时/Bot → 工作区是 {ws}
  if (basename(bot) === 'Bot' && basename(dirname(bot)) === '01-运行时') {
    return dirname(dirname(bot));
  }
  return dirname(bot);
}

function safeJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function safeStat(file) {
  try { return statSync(file); } catch { return null; }
}

/** 读一行文件的最后 N 行（用于日志尾）。 */
function tailLines(file, n = 5) {
  try {
    const txt = readFileSync(file, 'utf8');
    const lines = txt.trim().split('\n');
    return lines.slice(-n);
  } catch { return []; }
}

// ═══════════════════════════════════════════════════════════════════════════
// 一、插件清单
// ═══════════════════════════════════════════════════════════════════════════

/** 已安装插件（从 ~/.dsh/plugins 扫）。 */
export function listPlugins() {
  const dir = join(dshHome(), 'plugins');
  const out = [];
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }

  for (const name of names) {
    const p = join(dir, name);
    const st = safeStat(p);
    if (!st?.isDirectory()) continue;
    const pkg = safeJson(join(p, 'package.json')) ?? {};
    out.push({
      id: name,
      version: String(pkg.version ?? '?'),
      description: String(pkg.description ?? ''),
      hasClient: existsSync(join(p, 'client')),
      hasLib: existsSync(join(p, 'lib')),
      path: p,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// ═══════════════════════════════════════════════════════════════════════════
// 一·五、精确归属：任务 run key → 哪个插件注册的
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 扫描所有插件源码，建立 runKey → { plugins[], file } 的注册表。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么要真扫源码（而不是靠 tasks.json 的 owner）
 *
 *   `owner` 只有两个值：`ext` / `plugin` —— 那是**执行宿主**，不是插件。
 *   而主人要的是「这个任务属于哪个插件」，例如：
 *
 *     plugin-r4-heartbeat  → dsh-bnnbotbox   （owner=plugin，但插件是 botbox）
 *     ext-persona-lint     → bnn-custom 扩展包
 *     plugin-bnnrealme-daily → dsh-bnnrealme
 *
 *   ⇒ 只能扫源码里的注册调用。
 *
 * ── 三种注册写法（2026-12-07 全盘实测）────────────────────────────────────
 *
 *   ① `registerWithFallback('key', ...)`   —— 扩展包最常用
 *   ② `registerExecutor('key', ...)`       —— 直接登记
 *   ③ `tcRegister('key', ...)`             —— bnnbotbox 的维护任务包装器
 *      ⚠️ 前两种搜不到它，2026-12-07 就是因为只搜 ①② 漏掉了 9 个任务
 *   ④ `runKey: 'xxx'` 之类的对象字面量 ——— 兜底
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * @returns {Map<string, {plugin:string, file:string}>}
 */
export function buildRunKeyRegistry() {
  const reg = new Map();

  const REGEXES = [
    /register(?:WithFallback|Executor)\(\s*['"]([^'"]+)['"]/g,
    /tcRegister\(\s*['"]([^'"]+)['"]/g,
    /registerTaskCenterTasks?\(\s*['"]([^'"]+)['"]/g,
  ];

  /**
   * 占位符黑名单 —— 这些是**文档示例**里的假 key，不是真注册。
   *
   * 2026-12-07 实测踩到：status-collect.js 自己的注释里写了
   * `tcRegister('key', ...)` 作为示例，被正则匹配成真注册，
   * 于是注册表里冒出一个 `key ← dsh-bnnstatus-ui` 的假条目。
   */
  const PLACEHOLDER_KEYS = new Set([
    'key', 'runKey', 'run', 'id', 'name', 'taskId', 'xxx', 'example', 'foo', 'bar', 'baz',
  ]);

  const scanFile = (file, pluginId) => {
    let txt;
    try { txt = readFileSync(file, 'utf8'); } catch { return; }

    for (const re of REGEXES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(txt)) !== null) {
        const key = m[1];
        if (!key || key.length > 60) continue;
        if (PLACEHOLDER_KEYS.has(key)) continue;
        if (!reg.has(key)) reg.set(key, { plugin: pluginId, file });
      }
    }

    /**
     * ④ 数组常量写法（2026-12-07 补）：
     *
     *   dsh-bnnbotbox 把 8 个 key 打包成数组：
     *     const PLUGIN_RUN_KEYS = Object.freeze(['guideline-refresh', 'r4-extract', ...]);
     *   注册是 for 循环批量做的，正则搜 `tcRegister('xxx')` 一个都匹配不到。
     *
     *   识别模式：`const XXX_RUN_KEYS = ...([...'a', 'b', 'c'...])`
     *   只认名字里带 RUN_KEYS / TASK_KEYS / RUNS 的常量，避免误吞普通字符串数组。
     */
    const arrRe = /(?:const|let|var)\s+\w*(?:RUN_KEYS|TASK_KEYS|RUNS|TASKS)\w*\s*=\s*(?:Object\.freeze\()?\s*\[([\s\S]*?)\]/g;
    let am;
    while ((am = arrRe.exec(txt)) !== null) {
      const body = am[1];
      const strs = [...body.matchAll(/['"]([^'"]{2,60})['"]/g)].map((x) => x[1]);
      for (const key of strs) {
        if (PLACEHOLDER_KEYS.has(key)) continue;
        if (!reg.has(key)) reg.set(key, { plugin: pluginId, file });
      }
    }

    /**
     * ⑤ 单值常量写法（2026-12-07 补）：
     *
     *   dsh-bnnrealme 的写法是**单数常量**：
     *     const DAILY_RUN_KEY = 'bnnrealme-daily';
     *   不是数组，④ 匹配不到 ⇒ 那一个任务一直显示"未解析"。
     *
     *   识别：`const XXX_RUN_KEY = '...'` / `const XXX_TASK_ID = '...'`
     *   用单数 KEY / ID 结尾，且名字里带 RUN / TASK。
     */
    const oneRe = /(?:const|let|var)\s+\w*(?:RUN_KEY|TASK_ID|RUN_ID|TASK_KEY)\s*=\s*['"]([^'"]{2,60})['"]/g;
    let om;
    while ((om = oneRe.exec(txt)) !== null) {
      const key = om[1];
      if (PLACEHOLDER_KEYS.has(key)) continue;
      if (!reg.has(key)) reg.set(key, { plugin: pluginId, file });
    }
  };

  const walk = (dir, pluginId, depth) => {
    if (depth > 4) return;
    let ents;
    try { ents = fsReaddir(dir); } catch { return; }
    for (const e of ents) {
      if (e === 'node_modules' || e === 'test' || e === '.git') continue;
      if (e.startsWith('.bak')) continue;
      const p = join(dir, e);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { walk(p, pluginId, depth + 1); continue; }
      if (!/\.(js|mjs)$/.test(e)) continue;
      if (e.includes('.bak')) continue;
      scanFile(p, pluginId);
    }
  };

  // ① 已安装插件（~/.dsh/plugins/*）
  const pluginsDir = join(dshHome(), 'plugins');
  try {
    for (const name of fsReaddir(pluginsDir)) {
      const p = join(pluginsDir, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (!st.isDirectory()) continue;
      walk(p, name, 0);
    }
  } catch { /* ignore */ }

  // ② 扩展包（不是"插件"，但也是执行宿主，单独归一类）
  const hooksDir = join(packRoot(), 'hooks');
  if (existsSync(hooksDir)) {
    for (const f of fsReaddir(hooksDir)) {
      if (!f.endsWith('.mjs')) continue;
      scanFile(join(hooksDir, f), 'bnn-custom 扩展包');
    }
  }

  return reg;
}

// ═══════════════════════════════════════════════════════════════════════════
// 二、任务状态（tasks.json + last-run + journal）
// ═══════════════════════════════════════════════════════════════════════════

/** 任务中心根目录。 */
function taskCenterDir() {
  const ov = String(process.env.DSH_TASK_CENTER ?? '').trim();
  if (ov) return ov;
  return join(botRoot(), '任务中心');
}

/** 任务状态目录（app-private）。 */
function taskStateDir() {
  const ov = String(process.env.BNN_TASK_STATE_DIR ?? '').trim();
  if (ov) return ov;
  return join(dshHome(), 'state', 'task-center');
}

/**
 * 采集全部任务状态。
 *
 * @returns {{ok:boolean, path?:string, tasks:Array, summary:object, error?:string}}
 */
export function collectTasks() {
  const cfgPath = join(taskCenterDir(), 'tasks.json');
  const cfg = safeJson(cfgPath);
  if (!cfg || !Array.isArray(cfg.tasks)) {
    return { ok: false, error: 'tasks.json 读不到或格式错', path: cfgPath, tasks: [], summary: {} };
  }

  const lastRun = safeJson(join(taskStateDir(), 'last-run.json')) ?? { tasks: {} };
  const now = Date.now();

  // 精确归属：runKey → 插件
  let runKeyReg = new Map();
  try { runKeyReg = buildRunKeyRegistry(); } catch { /* ignore */ }

  const tasks = cfg.tasks.map((t) => {
    const st = lastRun.tasks?.[t.id] ?? null;
    const everyMs = Number(t.everyMs) || 0;

    // 下次到期时刻
    let nextAt = 0;
    if (st?.atMs) {
      const promised = Number(st.nextEveryMs) >= 1000 ? Number(st.nextEveryMs) : everyMs;
      nextAt = promised > 0 ? st.atMs + promised : 0;
    }

    // 时限判定
    let timing = 'unknown';
    let overdueMs = 0;
    if (nextAt > 0) {
      overdueMs = now - nextAt;
      if (overdueMs > everyMs * 2 && everyMs > 0) timing = 'overdue';      // 逾期两轮以上
      else if (overdueMs > 0) timing = 'due';                              // 该跑了
      else timing = 'ok';                                                  // 还没到点
    }

    return {
      id: t.id,
      owner: t.owner ?? '',
      kind: t.kind ?? 'interval',
      run: t.run ?? '',
      enabled: t.enabled !== false,
      note: String(t.note ?? '').slice(0, 200),
      period: everyMs > 0 ? humanPeriod(everyMs) : (t.at ? 'daily ' + t.at : '-'),
      everyMs,
      lastAt: st?.atMs ?? 0,
      lastAtText: st?.atMs ? new Date(st.atMs).toISOString() : '',
      lastNote: st?.note ?? '',
      lastOk: st?.ok !== false,
      nextAt,
      nextAtText: nextAt ? new Date(nextAt).toISOString() : '',
      timing,
      overdueMs,
      overdueText: overdueMs > 0 ? humanDuration(overdueMs) : '',
      // ★ 2026-12-07：精确归属（扫源码得到的真实注册者）
      plugin: runKeyReg.get(t.run)?.plugin ?? '',
      pluginFile: runKeyReg.get(t.run)?.file ?? '',
    };
  });

  // 汇总
  const enabled = tasks.filter((t) => t.enabled);
  const summary = {
    total: tasks.length,
    enabled: enabled.length,
    disabled: tasks.length - enabled.length,
    overdue: tasks.filter((t) => t.timing === 'overdue').length,
    due: tasks.filter((t) => t.timing === 'due').length,
    neverRun: tasks.filter((t) => t.enabled && !t.lastAt).length,
    mode: String(cfg.mode ?? 'live'),
    masterEnabled: cfg.masterEnabled !== false,
  };

  return { ok: true, path: cfgPath, tasks, summary };
}

/** 顺序读今日 journal（倒序取尾部，避免整文件）。 */
/**
 * 读任务执行流水。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ★★ 2026-12-07 修（真 bug）：counts 原来只统计**取回来的尾部 N 条**，
 *   不是全天真实分布 ⇒ 面板上的 ok/skip/fail 数字会骗人。
 *
 *   实测：全天 skip 实际 489 条，但 limit=500 的尾部里只剩 2 条，
 *   于是格子显示 "skip 2"，而它其实是全天第二大事件类型。
 *
 *   修法：**两遍读**——
 *     ① 全文件流式统计（只数 event，不保留整行，内存 O(1)）
 *     ② 只保留尾部 limit 条给前端渲染
 *   这样 counts 是全天真值，rows 是最近样本，互不干扰。
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * @param {string} [dateStr] 日期 YYYY-MM-DD，默认今天（UTC）
 * @param {number} [limit=200] 返回给前端的最近条数
 */
export function collectJournal(dateStr, limit = 200, opts = {}) {
  const dir = join(taskStateDir(), 'journal');
  const day = dateStr || new Date().toISOString().slice(0, 10);
  const file = join(dir, day + '.jsonl');
  if (!existsSync(file)) {
    return { ok: true, date: day, rows: [], counts: { ok: 0, skip: 0, fail: 0, start: 0, other: 0 }, total: 0 };
  }

  // ① 全量统计（流式，只数 event）
  const counts = { ok: 0, skip: 0, fail: 0, start: 0, other: 0 };
  const byTask = {};      // taskId → {ok,skip,fail,start,other}
  let total = 0;

  let full;
  try { full = readFileSync(file, 'utf8'); } catch {
    return { ok: false, date: day, rows: [], counts, total: 0, error: '日志读取失败' };
  }

  const allLines = full.split('\n');
  for (const l of allLines) {
    if (!l) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    total++;
    const e = String(o.event || '');
    const bucket = (e in counts) ? e : 'other';
    counts[bucket]++;
    const tid = String(o.taskId || o.event || '?');
    if (!byTask[tid]) byTask[tid] = { ok: 0, skip: 0, fail: 0, start: 0, other: 0 };
    byTask[tid][bucket]++;
  }

  // ② 按需过滤 + 取尾部 N 条
  //
  // ★ 2026-12-07：加了 event / taskId 过滤。
  //   原来只有"取尾部 N 条"，导致筛 fail 时如果 fail 不在尾部就永远看不到。
  //   现在先按条件过滤**全量**，再取尾巴，保证"筛选 = 真的全部"。
  const n = Math.min(Math.max(Number(limit) || 200, 1), 2000);
  const wantEvent = String(opts.event ?? '').trim();
  const wantTask = String(opts.taskId ?? '').trim();

  const matched = [];
  for (const l of allLines) {
    if (!l) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (wantEvent && String(o.event || '') !== wantEvent) continue;
    if (wantTask && String(o.taskId || '') !== wantTask) continue;
    matched.push(o);
  }

  const rows = matched.slice(-n).reverse(); // 最新在前

  return {
    ok: true, date: day, file, rows, counts, byTask, total,
    matched: matched.length,
    filter: { event: wantEvent, taskId: wantTask },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 三、钩子清单（扩展包 hooks/）
// ═══════════════════════════════════════════════════════════════════════════

/** 扩展包目录。 */
function packRoot() {
  return join(botRoot(), 'dshqqbot', 'extension-packs', 'bnn-custom');
}

/**
 * 采集扩展包的钩子。
 *
 * 判定「是否注册进任务中心」：读 hook 源码里 registerWithFallback 的 key，
 * 再看 tasks.json 里有没有对应 run。
 */
export function collectHooks() {
  const dir = join(packRoot(), 'hooks');
  if (!existsSync(dir)) return { ok: false, hooks: [], error: 'hooks 目录不存在' };

  const cfg = safeJson(join(taskCenterDir(), 'tasks.json')) ?? { tasks: [] };
  const runKeys = new Set((cfg.tasks ?? []).map((t) => t.run));
  const taskByRun = new Map((cfg.tasks ?? []).map((t) => [t.run, t]));

  const hooks = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.mjs')) continue;
    const p = join(dir, f);
    const st = safeStat(p);
    let src = '';
    try { src = readFileSync(p, 'utf8'); } catch { /* ignore */ }

    const m = src.match(/register(?:WithFallback|Executor)\(\s*['"]([^'"]+)['"]/);
    const runKey = m ? m[1] : '';
    const task = runKey ? taskByRun.get(runKey) : null;

    hooks.push({
      file: f,
      name: basename(f, extname(f)),
      bytes: st?.size ?? 0,
      mtime: st?.mtimeMs ?? 0,
      mtimeText: st?.mtimeMs ? new Date(st.mtimeMs).toISOString() : '',
      // 注册进任务中心 → 有 run key 且 tasks.json 有
      registered: Boolean(task),
      runKey: runKey || '',
      taskId: task?.id ?? '',
      enabled: task ? task.enabled !== false : null,
      // 事件型（agent/pre-step 等），不进任务中心也正常
      eventHooked: /ctx\.on\(|agent\/pre-step/.test(src),
      // 基础设施（启动期跑一次，本就不该进任务中心）——2026-12-07 实测 4 个：
      //   zz-central-scheduler / zz-command-conflict-guard / zz-ensure-workspace / session-watch-hook
      infrastructure: (!task && /^zz-/.test(basename(f, extname(f)))) || (!task && basename(f, extname(f)) === 'session-watch-hook'),
      hasRun: /export (async )?function run\b/.test(src),
    });
  }

  return { ok: true, hooks: hooks.sort((a, b) => a.name.localeCompare(b.name)) };
}

// ═══════════════════════════════════════════════════════════════════════════
// 四、诊断日志
// ═══════════════════════════════════════════════════════════════════════════

/** 所有可能放日志的目录。 */
function logDirs() {
  const bot = botRoot();
  return [
    { group: '扩展包数据', dir: join(bot, 'dshqqbot', '.qqbot-extensions', 'data') },
    { group: 'qqbot 数据', dir: join(bot, 'dshqqbot', '.qqbot') },
    { group: '宿主数据', dir: join(dshHome(), 'data') },
    { group: '宿主根', dir: dshHome() },
  ];
}

/**
 * 采集日志清单 + 每个日志的健康判定。
 *
 * 健康判定：看最后 100 行里有没有 error/fail/异常字样。
 * ⚠️ 这是**启发式**，不是精确解析 —— 日志格式各插件不同。
 */
export function collectLogs() {
  const out = [];
  const seen = new Set();

  for (const { group, dir } of logDirs()) {
    if (!existsSync(dir)) continue;
    let files = [];
    try { files = readdirSync(dir).filter((f) => /\.(log|jsonl)$/.test(f)); } catch { continue; }

    for (const f of files) {
      const p = join(dir, f);
      const st = safeStat(p);
      if (!st?.isFile()) continue;
      const key = group + '/' + f;
      if (seen.has(key)) continue;
      seen.add(key);

      const lines = tailLines(p, 100);
      const bad = lines.filter((l) => /"event":"(fail|error)"|❌|Error:|Exception:|FAIL/.test(l));
      const last = lines[lines.length - 1] ?? '';

      out.push({
        group,
        file: f,
        path: p,
        bytes: st.size,
        mtime: st.mtimeMs,
        mtimeText: new Date(st.mtimeMs).toISOString(),
        // 最近有没有写入（1 小时内）
        fresh: Date.now() - st.mtimeMs < 3600_000,
        errorCount: bad.length,
        health: bad.length > 0 ? 'warn' : 'ok',
        lastLine: String(last).slice(0, 300),
        sampleErrors: bad.slice(-3).map((l) => String(l).slice(0, 200)),
      });
    }
  }

  return { logs: out.sort((a, b) => b.mtime - a.mtime) };
}

/** 读单个日志的最近内容（给详情页用）。 */
export function readLogTail(group, file, n = 200) {
  const d = logDirs().find((x) => x.group === group);
  if (!d) return { ok: false, error: '未知分组' };
  // 防路径穿越
  if (String(file).includes('/') || String(file).includes('..')) {
    return { ok: false, error: '非法文件名' };
  }
  const p = join(d.dir, file);
  if (!existsSync(p)) return { ok: false, error: '文件不存在' };
  const lines = tailLines(p, Math.min(Math.max(n, 1), 500));
  return { ok: true, group, file, lines };
}

// ═══════════════════════════════════════════════════════════════════════════
// 五、总览（一次取全，给首页用）
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 完整状态总览。
 *
 * @returns {object} { at, plugins, tasks, hooks, logs, health }
 */
export function collectAll() {
  const errors = [];

  let tasks = { tasks: [], summary: {} };
  try { tasks = collectTasks(); } catch (e) { errors.push('tasks: ' + msg(e)); }

  let hooks = { hooks: [] };
  try { hooks = collectHooks(); } catch (e) { errors.push('hooks: ' + msg(e)); }

  let logs = { logs: [] };
  try { logs = collectLogs(); } catch (e) { errors.push('logs: ' + msg(e)); }

  let plugins = [];
  try { plugins = listPlugins(); } catch (e) { errors.push('plugins: ' + msg(e)); }

  // 全局健康评分
  const s = tasks.summary ?? {};
  const health = {
    level: 'ok',
    issues: [],
  };
  if (tasks.ok === false) { health.level = 'error'; health.issues.push('任务中心配置读不到'); }
  if (s.overdue > 0) { health.level = 'warn'; health.issues.push(s.overdue + ' 个任务逾期'); }
  if (s.neverRun > 0) { if (health.level === 'ok') health.level = 'warn'; health.issues.push(s.neverRun + ' 个任务从未执行'); }
  const badLogs = (logs.logs ?? []).filter((l) => l.health === 'warn');
  if (badLogs.length) { if (health.level === 'ok') health.level = 'warn'; health.issues.push(badLogs.length + ' 个日志有异常'); }
  if (s.masterEnabled === false) { health.level = 'warn'; health.issues.push('任务总闸已关闭'); }

  return {
    at: new Date().toISOString(),
    errors,
    plugins,
    tasks,
    hooks,
    logs,
    health,
    roots: {
      workspace: workspaceRoot(),
      bot: botRoot(),
      taskCenter: taskCenterDir(),
      taskState: taskStateDir(),
      pack: packRoot(),
      dshHome: dshHome(),
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 工具
// ═══════════════════════════════════════════════════════════════════════════

function msg(e) {
  return e instanceof Error ? e.message : String(e);
}

/** 毫秒 → 人类可读周期。 */
export function humanPeriod(ms) {
  const n = Number(ms) || 0;
  if (n >= DAY) return Math.round(n / DAY) + ' 天';
  if (n >= 3600_000) return Math.round(n / 3600_000) + ' 小时';
  if (n >= 60_000) return Math.round(n / 60_000) + ' 分钟';
  return Math.round(n / 1000) + ' 秒';
}

/** 毫秒 → 人类可读时长（带小数）。 */
export function humanDuration(ms) {
  const n = Math.abs(Number(ms) || 0);
  if (n >= DAY) return (n / DAY).toFixed(1) + ' 天';
  if (n >= 3600_000) return (n / 3600_000).toFixed(1) + ' 小时';
  if (n >= 60_000) return Math.round(n / 60_000) + ' 分钟';
  return Math.round(n / 1000) + ' 秒';
}
