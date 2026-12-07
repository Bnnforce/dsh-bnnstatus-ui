/**
 * status-repair — 受限维护操作（测试执行 + 常见问题修复）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ⚠️ 这是本插件**唯一会写东西**的部分。设计上做了严格收紧：
 *
 *   ① **白名单**：只能跑 维护/04-测试/ 下的 .mjs，且必须过前缀检查
 *   ② **超时**：每次测试最多 60 秒，超时 kill
 *   ③ **只读修复**：修复动作只清「测试残留 / 缓存 / 临时目录」，
 *      绝不改业务数据、不重启引擎、不动人格与任务配置
 *   ④ **每次操作都记账**：写 repair-log.jsonl，可追溯
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ── 为什么要有这块（主人 2026-12-07 提的）────────────────────────────────
 *
 *   「状态中心里面添加进入测试诊断的一些按钮」
 *   「我们之前做过的常见问题 可以做一个自动恢复 就是做一个临时的维护中心」
 *
 *   于是把两类操作收进来：
 *     · **诊断**：跑单个测试，立刻看结果（不用去开终端）
 *     · **修复**：一键清掉已知的常见残留（lease/corrupt/测试目录/旧路径）
 *
 *   这些都写进日志，出问题能翻。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, appendFileSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';

function dshHome() {
  return String(process.env.DSH_HOME ?? '').trim() || join(homedir(), '.dsh');
}

function logFile() {
  return join(dshHome(), 'data', 'dsh-bnnstatus-ui', 'state', 'repair-log.jsonl');
}

function record(action, detail, ok, extra) {
  try {
    const f = logFile();
    mkdirSync(join(f, '..'), { recursive: true });
    appendFileSync(f, JSON.stringify({
      at: new Date().toISOString(),
      action, ok, detail: String(detail).slice(0, 500), ...(extra || {}),
    }) + '\n', 'utf8');
  } catch { /* 记账失败不影响操作 */ }
}

/**
 * 从 DSH profile 配置读 qqbot dataRoot（与 status-collect.js 同一套逻辑）。
 *
 * ★★ 2026-12-07 二次修：上一版从 DSH_HOME 猜同级目录，但 DSH_HOME
 *   （应用私有目录）与工作区（共享存储）不在一个文件树上，必然失败。
 *   改为读用户已配好的 qqbotDataRoot 反推。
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

      const m = txt.match(/^\s*qqbotDataRoot:\s*(.+)$/m);
      if (!m) continue;

      const val = m[1].trim().replace(/^["']|["']$/g, '').split('\s+#')[0].trim();
      if (val && existsSync(val)) return val;
    }
  } catch { /* 兜底 */ }
  return '';
}

/**
 * Bot 根。推导顺序：环境变量 → profile 配置反推 → 空串。
 * 未配置时返回空串，调用方须判空并给出明确提示。
 */
function botRoot() {
  const envWs = String(process.env.BNN_WORKSPACE_ROOT ?? '').trim();
  if (envWs) {
    for (const c of [join(envWs, '01-运行时', 'Bot'), join(envWs, 'Bot'), envWs]) {
      if (existsSync(c) && existsSync(join(c, 'dshqqbot'))) return c;
    }
    return join(envWs, '01-运行时', 'Bot');
  }

  const dataRoot = qqbotDataRootFromConfig();
  if (dataRoot) {
    const bot = dirname(dataRoot);
    if (existsSync(bot)) return bot;
  }
  return '';
}

/** 工作区根（Bot 根的上级；分区布局下再上一级）。 */
function wsRoot() {
  const bot = botRoot();
  if (!bot) return '';
  if (basename(bot) === 'Bot' && basename(dirname(bot)) === '01-运行时') {
    return dirname(dirname(bot));
  }
  return dirname(bot);
}

function testDir() {
  return join(botRoot(), '维护', '04-测试');
}

// ═══════════════════════════════════════════════════════════════════════════
// 一、测试清单与执行
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 给测试文件分类（前端分组用）。
 *
 * 2026-12-07 实测 137 个可跑测试，原来的粗分类把 100 个扔进"其他"，
 * 面板上全是散的。这里按前缀细分成可用的几组。
 *
 * @param {string} f 文件名
 * @returns {string}
 */
function classifyTest(f) {
  if (f.startsWith('audit-')) return '审计';
  if (f.startsWith('mock-central')) return '任务中心';
  if (/^mock-(r4|r8|r9|r10)-/.test(f)) return 'R 系列（人格内核）';
  if (/^mock-r1r2-|^mock-r7-e2e/.test(f)) return 'R 系列（人格内核）';
  if (/^mock-persona|^mock-card|^mock-master/.test(f)) return '人格与卡片';
  if (/^mock-diary|^mock-memoir|^mock-chronicle/.test(f)) return '记忆与日记';
  if (/^mock-points|^mock-slang|^mock-birthday|^mock-calendar/.test(f)) return '积分与玩法';
  if (/^mock-game|^mock-wake-lottery|^mock-rps|^mock-dice/.test(f)) return '群玩法';
  if (/^mock-memory|^mock-overlay|^mock-pair|^mock-recall|^mock-memcheck/.test(f)) return '记忆召回';
  if (/^mock-msg|^mock-error|^mock-privacy|^mock-face|^mock-wake|^mock-leak/.test(f)) return '出站与安全';
  if (/^mock-command|^mock-inbound|^mock-outlet|^mock-at-|^mock-skip/.test(f)) return '入站与命令';
  if (/^mock-mood/.test(f)) return '情绪系统';
  if (/^mock-(her-taste|hint-bridge|life-stream|assoc|directions|curiosity)/.test(f)) return '提示注入';
  if (/^mock-(image|file|media|sticker)/.test(f)) return '媒体处理';
  if (/^mock-(lease|journal|version|model-default|timing|session)/.test(f)) return '系统设施';
  return '其他';
}

/**
 * 列出可跑的测试。
 *
 * 只收 `mock-*.mjs` 和 `audit-*.mjs` —— 它们是无副作用的回归测试。
 * 排除 `e2e-*`（可能开浏览器）、`probe-*`（探测用）、`test-*`（未知副作用）。
 */
export function listTests() {
  const dir = testDir();
  if (!existsSync(dir)) return { ok: false, tests: [], error: '测试目录不存在' };

  const tests = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.mjs')) continue;
    if (!/^(mock|audit)-/.test(f)) continue;
    const p = join(dir, f);
    let st;
    try { st = statSync(p); } catch { continue; }
    tests.push({
      file: f,
      name: f.replace(/\.mjs$/, ''),
      bytes: st.size,
      mtime: st.mtimeMs,
      mtimeText: new Date(st.mtimeMs).toISOString(),
      // 分类（前端按这个分组，2026-12-07 细化）
      group: classifyTest(f),
    });
  }

  return { ok: true, tests: tests.sort((a, b) => a.name.localeCompare(b.name)) };
}

/**
 * 跑一个测试，返回结果。
 *
 * @param {string} file 测试文件名（必须在白名单内）
 * @param {number} [timeoutMs=60000]
 * @returns {{ok:boolean, file:string, code:number|null, ms:number, out:string, error?:string}}
 */
export function runTest(file, timeoutMs = 60_000) {
  const name = String(file ?? '').trim();

  // ① 白名单校验：只允许测试目录下的 mock-/audit- 前缀
  if (!/^(mock|audit)-[A-Za-z0-9._-]+\.mjs$/.test(name)) {
    record('run-test', name, false, { reason: 'illegal-name' });
    return { ok: false, file: name, code: null, ms: 0, out: '', error: '非法测试名（只允许 mock-*/audit-*）' };
  }
  if (name.includes('..') || name.includes('/')) {
    record('run-test', name, false, { reason: 'traversal' });
    return { ok: false, file: name, code: null, ms: 0, out: '', error: '非法路径' };
  }

  const abs = join(testDir(), name);
  if (!existsSync(abs)) {
    return { ok: false, file: name, code: null, ms: 0, out: '', error: '测试文件不存在' };
  }

  const started = Date.now();
  const tmo = Math.min(Math.max(Number(timeoutMs) || 60_000, 5_000), 120_000);

  // node 可执行文件：Android 上 process.execPath 是 linker64，必须用 argv0
  const nodeBin = process.argv0 && process.argv0.includes('node') ? process.argv0 : 'node';

  const r = spawnSync(nodeBin, [abs], {
    cwd: botRoot(),
    encoding: 'utf8',
    timeout: tmo,
    env: { ...process.env, DSH_HOME: dshHome() },
  });

  const ms = Date.now() - started;
  const out = String((r.stdout || '') + (r.stderr || '')).slice(-4000);
  const ok = r.status === 0;

  record('run-test', name, ok, { ms, code: r.status, timedOut: r.error?.code === 'ETIMEDOUT' });

  return {
    ok,
    file: name,
    code: r.status,
    ms,
    out,
    ...(r.error ? { error: r.error.message } : {}),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 二、常见问题自动恢复（维护中心）
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 常见问题清单 + 检测 + 修复。
 *
 * 每项：
 *   id      稳定标识
 *   title   人话标题
 *   desc    为什么会有这个问题
 *   check() 返回 { found: number, detail: string }
 *   fix()   执行修复，返回 { fixed: number, detail: string }
 *
 * ⚠️ 全部只清「测试残留 / 缓存 / 临时物」，不碰业务数据。
 */
export const REPAIRS = [
  {
    id: 'lease-residue',
    title: '任务租约残留',
    // ★ 2026-12-07 修（真机误报）：原描述「会阻塞任务执行 10 分钟」不准确。
    //   实测：真租约过期/持锁进程已死时，调度器的 acquireLease 会直接覆盖，
    //   sweepStaleLeases 启动时也会清 —— 不会阻塞。这里只提醒「残留物可清」。
    desc: '进程被杀后留下的租约文件与写入中间文件（.tmp-*），可以直接清掉。',
    check() {
      const dir = join(dshHome(), 'state', 'task-center', 'lease');
      if (!existsSync(dir)) return { found: 0, detail: '无租约目录' };
      // ★ 2026-12-07 修：原来把整个目录的文件数当残留数，`.tmp-*` 写入中间文件
      //   也被算进去（进程被杀时必然留下），于是永久报红且修不干净。
      //   只把「能解析出 taskId 的正式租约」和「陈旧临时文件」算作残留。
      const now = Date.now();
      const residue = [];
      for (const f of readdirSync(dir)) {
        if (f.endsWith('.json')) { residue.push(f); continue; }
        const m = /\.tmp-\d+-([0-9a-z]+)$/.exec(f);
        if (!m) continue;
        const ts = parseInt(m[1], 36);
        if (Number.isFinite(ts) && now - ts > 5 * 60 * 1000) residue.push(f);
      }
      return { found: residue.length, detail: residue.length ? residue.join(', ') : '干净' };
    },
    fix() {
      const dir = join(dshHome(), 'state', 'task-center', 'lease');
      if (!existsSync(dir)) return { fixed: 0, detail: '无租约目录' };
      const now = Date.now();
      let n = 0;
      for (const f of readdirSync(dir)) {
        // 与 check() 同口径：只删正式租约和陈旧临时文件，新鲜的先不动（可能正在写）
        const isLease = f.endsWith('.json');
        let isStaleTmp = false;
        if (!isLease) {
          const m = /\.tmp-\d+-([0-9a-z]+)$/.exec(f);
          if (m) {
            const ts = parseInt(m[1], 36);
            isStaleTmp = Number.isFinite(ts) && now - ts > 5 * 60 * 1000;
          }
        }
        if (!isLease && !isStaleTmp) continue;
        try { rmSync(join(dir, f), { force: true }); n++; } catch { /* ignore */ }
      }
      return { fixed: n, detail: '删了 ' + n + ' 个残留文件' };
    },
  },
  {
    id: 'corrupt-snapshot',
    title: '配置解析失败快照',
    desc: 'tasks.json 曾经解析失败时的快照，排查完就没用了。',
    check() {
      const dir = join(dshHome(), 'state', 'task-center', 'corrupt');
      if (!existsSync(dir)) return { found: 0, detail: '无快照目录' };
      const files = readdirSync(dir);
      return { found: files.length, detail: files.length ? files.join(', ') : '干净' };
    },
    fix() {
      const dir = join(dshHome(), 'state', 'task-center', 'corrupt');
      if (!existsSync(dir)) return { fixed: 0, detail: '无快照目录' };
      let n = 0;
      for (const f of readdirSync(dir)) {
        try { rmSync(join(dir, f), { force: true }); n++; } catch { /* ignore */ }
      }
      return { fixed: n, detail: '删了 ' + n + ' 个快照' };
    },
  },
  {
    id: 'test-tmp-dirs',
    title: '测试工作区残留',
    desc: '测试跑完没清干净的工作区残留（.tmp-*-test / .test-*，如 .test-selthink）。',
    check() {
      const ws = wsRoot();
      if (!ws) return { found: 0, detail: '未配置工作区（BNN_WORKSPACE_ROOT）' };
      let ents = [];
      try { ents = readdirSync(ws); } catch { return { found: 1, detail: '工作区读不到' }; }
      const hit = ents.filter((e) => /^\.(tmp-.+-test|test-.+)$/.test(e));
      return { found: hit.length, detail: hit.length ? hit.join(', ') : '干净' };
    },
    fix(opts) {
      const ws = wsRoot();
      if (!ws) return { fixed: 0, detail: '未配置工作区（BNN_WORKSPACE_ROOT）' };
      let ents = [];
      try { ents = readdirSync(ws); } catch { return { fixed: 0, detail: '工作区读不到' }; }
      const hit = ents.filter((e) => /^\.(tmp-.+-test|test-.+)$/.test(e));
      let n = 0;
      for (const d of hit) {
        try { rmSync(join(ws, d), { recursive: true, force: true }); n++; } catch { /* ignore */ }
      }
      return { fixed: n, detail: n ? '删了 ' + hit.join(', ') : '无可删' };
    },
  },
  {
    id: 'fake-group-dirs',
    title: '假群号目录',
    desc: '测试用 AAAAAAAA / BBBBBBBB 之类假群号写进了生产目录。',
    check() {
      const BOT = botRoot();
      const roots = [
        join(BOT, '人格', '日记', '爱莉希雅'),
        join(BOT, '人格', '黑话本'),
        join(BOT, 'dshqqbot', '.qqbot-extensions', 'data', 'msg-archive'),
      ];
      const hits = [];
      for (const r of roots) {
        if (!existsSync(r)) continue;
        try {
          for (const e of readdirSync(r)) {
            if (/^(A{8}|B{8}|TEST_?\d*|[A-Z]{8})$/.test(e)) hits.push(join(r.replace(BOT, ''), e));
          }
        } catch { /* ignore */ }
      }
      return { found: hits.length, detail: hits.length ? hits.join(', ') : '干净' };
    },
    fix() {
      const BOT = botRoot();
      const roots = [
        join(BOT, '人格', '日记', '爱莉希雅'),
        join(BOT, '人格', '黑话本'),
      ];
      let n = 0;
      const removed = [];
      for (const r of roots) {
        if (!existsSync(r)) continue;
        try {
          for (const e of readdirSync(r)) {
            if (/^(A{8}|B{8}|TEST_?\d*|[A-Z]{8})$/.test(e)) {
              try { rmSync(join(r, e), { recursive: true, force: true }); n++; removed.push(e); } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ }
      }
      return { fixed: n, detail: n ? '删了 ' + removed.join(', ') : '无可删' };
    },
  },
  {
    id: 'old-path-residue',
    title: '旧工作区路径',
    desc: '工作区重构前的老路径 {工作区}/Bot，被某段代码重新创建了。',
    check() {
      const ws = wsRoot();
      if (!ws) return { found: 0, detail: '未配置工作区（BNN_WORKSPACE_ROOT）' };
      const p = join(ws, 'Bot');
      // 新版布局下 Bot 应该在 01-运行时/Bot；根目录直接出现 Bot 才是残留
      const legacy = existsSync(p);
      return { found: legacy ? 1 : 0, detail: legacy ? '旧路径存在（有代码在重建它）' : '干净' };
    },
    fix() {
      // ⚠️ 不自动删 —— 旧路径里可能有东西。只报告，让人决定。
      const ws = wsRoot();
      if (!ws) return { fixed: 0, detail: '未配置工作区（BNN_WORKSPACE_ROOT）' };
      const p = join(ws, 'Bot');
      if (!existsSync(p)) return { fixed: 0, detail: '无需处理' };
      let n = 0;
      try { n = readdirSync(p).length; } catch { /* ignore */ }
      return { fixed: 0, detail: '旧路径有 ' + n + ' 项，**不自动删**（可能有数据）——请人工确认后处理' };
    },
  },
];

/**
 * 跑全部检测（不修复）。
 * @returns {{items:Array<{id,title,desc,found,detail}>}}
 */
export function checkRepairs() {
  const items = [];
  for (const r of REPAIRS) {
    let found = 0, detail = '';
    try {
      const c = r.check();
      found = c.found; detail = c.detail;
    } catch (e) {
      detail = '检测失败: ' + (e instanceof Error ? e.message : String(e));
    }
    items.push({ id: r.id, title: r.title, desc: r.desc, found, detail });
  }
  return { items };
}

/**
 * 执行一个修复（或全部）。
 *
 * @param {string} id 修复项 id；传 'all' 跑全部（除 old-path-residue）
 * @returns {{ok:boolean, results:Array}}
 */
/**
 * 执行修复。
 *
 * ★ 2026-12-07（开源上架）：新增 `opts.dryRun` —— 只列出「将会删什么」，不动磁盘。
 *   作为对外发布的插件，让用户点一下就能删文件风险太大；
 *   调用方（路由/面板）应先 dryRun 预览，确认后再真执行。
 *
 * @param {string} id 修复项 id 或 'all'
 * @param {{dryRun?:boolean}} [opts]
 */
export function runRepair(id, opts) {
  const which = String(id ?? '').trim();
  const dryRun = opts?.dryRun === true;
  if (!which) return { ok: false, results: [], error: '缺少 id', dryRun };

  const targets = which === 'all'
    ? REPAIRS.filter((r) => r.id !== 'old-path-residue')  // 旧路径不自动删
    : REPAIRS.filter((r) => r.id === which);

  if (!targets.length) return { ok: false, results: [], error: '未知修复项' };

  const results = [];
  for (const r of targets) {
    let out = { id: r.id, title: r.title, fixed: 0, detail: '' };
    try {
      // dryRun：只跑 check 报「将会处理什么」，绝不调 fix()
      if (dryRun) {
        const c = typeof r.check === 'function' ? r.check() : { found: 0, detail: '无检查' };
        out.detail = c.detail;
        out.wouldFix = c.found;
        results.push(out);
        continue;
      }
      const f = r.fix();
      out.fixed = f.fixed; out.detail = f.detail;
    } catch (e) {
      out.error = e instanceof Error ? e.message : String(e);
    }
    if (!dryRun) record('repair', r.id, !out.error, { fixed: out.fixed, detail: out.detail });
    results.push(out);
  }

  return { ok: true, dryRun, results };
}

/** 读维护操作日志（最近 N 条）。 */
export function readRepairLog(limit = 100) {
  const f = logFile();
  if (!existsSync(f)) return { ok: true, rows: [] };
  try {
    const lines = readFileSync(f, 'utf8').trim().split('\n');
    const rows = [];
    for (const l of lines.slice(-Math.min(Math.max(Number(limit) || 100, 1), 500))) {
      try { rows.push(JSON.parse(l)); } catch { /* skip */ }
    }
    return { ok: true, rows: rows.reverse() };
  } catch {
    return { ok: true, rows: [] };
  }
}

export default { listTests, runTest, checkRepairs, runRepair, readRepairLog, REPAIRS };
