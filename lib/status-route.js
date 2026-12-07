/**
 * status-route — 状态中心的 HTTP 端点（宿主侧）
 *
 * 端点（全部 GET，本插件无任何写操作）：
 *   GET /bnnstatus/handshake   换口令
 *   GET /bnnstatus/overview    全量总览
 *   GET /bnnstatus/tasks       任务
 *   GET /bnnstatus/hooks       钩子
 *   GET /bnnstatus/logs        日志清单
 *   GET /bnnstatus/log         单日志尾部
 *   GET /bnnstatus/journal     执行流水
 *
 * 注册方式照 dsh-bnntasks-ui（2026-12-05 踩过）：
 *   必须 webCtx.effect(() => register(...)) 包一层 + 传 { kind, path, handler }。
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

import {
  collectAll, collectTasks, collectHooks, collectLogs,
  readLogTail, collectJournal,
} from './status-collect.js';
import { listTests, runTest, checkRepairs, runRepair, readRepairLog } from './status-repair.js';

const TOKEN_SLOT = Symbol.for('dsh-bnnstatus-ui.token');
const TOKEN_GLOBAL = '__DSH_BNNSTATUS_TOKEN__';
const BASE = '/bnnstatus';

export const ROUTES = {
  handshake: BASE + '/handshake',
  overview: BASE + '/overview',
  tasks: BASE + '/tasks',
  hooks: BASE + '/hooks',
  logs: BASE + '/logs',
  log: BASE + '/log',
  journal: BASE + '/journal',
  // 诊断与维护（★ 2026-12-07 新增，含写操作，全 POST）
  tests: BASE + '/tests',
  runTest: BASE + '/run-test',
  repairs: BASE + '/repairs',
  repair: BASE + '/repair',
  repairLog: BASE + '/repair-log',
};

function dshHome() {
  return String(process.env.DSH_HOME ?? '').trim() || join(homedir(), '.dsh');
}

function tokenFilePath() {
  return join(dshHome(), 'data', 'dsh-bnnstatus-ui', 'state', 'token.txt');
}

export function settingsToken() {
  const cached = globalThis[TOKEN_SLOT];
  if (cached) return cached;

  const p = tokenFilePath();
  try {
    if (existsSync(p)) {
      const t = readFileSync(p, 'utf8').trim();
      if (t) { globalThis[TOKEN_SLOT] = t; return t; }
    }
  } catch { /* ignore */ }

  const fresh = randomUUID();
  try {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, fresh + '\n', { mode: 0o600 });
  } catch { /* ignore */ }
  globalThis[TOKEN_SLOT] = fresh;
  return fresh;
}

function isLoopback(address) {
  const a = String(address ?? '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a === 'localhost';
}

function isSameOriginPage(req) {
  const site = String(req?.headers?.['sec-fetch-site'] ?? '').toLowerCase();
  if (site === 'same-origin' || site === 'none') return true;
  const ref = String(req?.headers?.referer ?? '');
  if (!ref) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(ref);
}

function sendJson(res, code, body) {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function guarded(fn) {
  return async (req, res) => {
    try {
      if (!isLoopback(req.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'only loopback' });
      if (!isSameOriginPage(req)) return sendJson(res, 403, { ok: false, error: 'bad origin' });
      const given = String(req.headers?.['x-bnnstatus-token'] ?? '');
      if (given !== settingsToken()) return sendJson(res, 403, { ok: false, error: '缺少有效令牌' });
      await fn(req, res);
    } catch (e) {
      sendJson(res, 200, { ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
}

/** 读 JSON body（限 8KB，防大包）。 */
function readBody(req, limit = 8192) {
  return new Promise((resolve) => {
    let buf = '';
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { resolve({}); req.destroy(); return; }
      buf += c;
    });
    req.on('end', () => {
      try { resolve(JSON.parse(buf || '{}')); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

/** POST 专用守卫：令牌 + 起源 + loopback，额外要求必须是 POST。 */
function guardedPost(fn) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
      if (!isLoopback(req.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'only loopback' });
      if (!isSameOriginPage(req)) return sendJson(res, 403, { ok: false, error: 'bad origin' });
      const given = String(req.headers?.['x-bnnstatus-token'] ?? '');
      if (given !== settingsToken()) return sendJson(res, 403, { ok: false, error: '缺少有效令牌' });
      const body = await readBody(req);
      await fn(req, res, body);
    } catch (e) {
      sendJson(res, 200, { ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
}

function queryOf(req) {
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    return u.searchParams;
  } catch { return new URLSearchParams(); }
}

export function installStatusRoute(ctx, logger) {
  const token = settingsToken();

  try {
    if (typeof ctx?.on === 'function') {
      ctx.on('webserver/index-inject', (table) => {
        try {
          if (table && typeof table === 'object') table[TOKEN_GLOBAL] = JSON.stringify(token);
        } catch { /* ignore */ }
      });
    }
  } catch { /* ignore */ }

  ctx.inject(['webServer'], (webCtx) => {
    if (typeof webCtx?.webServer?.register !== 'function') {
      logger?.warn?.('[bnnstatus-ui] webServer 不可用，端点未挂载');
      return;
    }

    webCtx.effect(() => {
      if (typeof webCtx?.webServer?.register !== 'function') return;
      const offs = [];

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.handshake,
        handler: (req, res) => {
          if (!isLoopback(req.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'only loopback' });
          if (!isSameOriginPage(req)) return sendJson(res, 403, { ok: false, error: 'bad origin' });
          sendJson(res, 200, { ok: true, token });
        },
      }));

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.overview,
        handler: guarded(async (req, res) => {
          sendJson(res, 200, { ok: true, data: collectAll() });
        }),
      }));

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.tasks,
        handler: guarded(async (req, res) => {
          sendJson(res, 200, { ok: true, data: collectTasks() });
        }),
      }));

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.hooks,
        handler: guarded(async (req, res) => {
          sendJson(res, 200, { ok: true, data: collectHooks() });
        }),
      }));

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.logs,
        handler: guarded(async (req, res) => {
          sendJson(res, 200, { ok: true, data: collectLogs() });
        }),
      }));

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.log,
        handler: guarded(async (req, res) => {
          const q = queryOf(req);
          const r = readLogTail(q.get('group') ?? '', q.get('file') ?? '', Number(q.get('n')) || 200);
          sendJson(res, 200, r);
        }),
      }));

      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.journal,
        handler: guarded(async (req, res) => {
          const q = queryOf(req);
          const r = collectJournal(
            q.get('date') || undefined,
            Number(q.get('limit')) || 200,
            { event: q.get('event') || '', taskId: q.get('taskId') || '' },
          );
          sendJson(res, 200, { ok: true, data: r });
        }),
      }));

      // ═══════════════════════════════════════════════════════════════════
      // 诊断与维护（★ 2026-12-07 新增）
      // ⚠️ 这是本插件唯一的写面，全部 POST + 令牌 + 白名单
      // ═══════════════════════════════════════════════════════════════════

      // 测试清单
      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.tests,
        handler: guarded(async (req, res) => {
          sendJson(res, 200, { ok: true, data: listTests() });
        }),
      }));

      // 跑单个测试（POST）
      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.runTest,
        handler: guardedPost(async (req, res, body) => {
          const file = String(body?.file ?? '');
          const timeout = Number(body?.timeoutMs) || 60_000;
          const r = runTest(file, timeout);
          sendJson(res, 200, { ok: true, data: r });
        }),
      }));

      // 维护项检测
      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.repairs,
        handler: guarded(async (req, res) => {
          sendJson(res, 200, { ok: true, data: checkRepairs() });
        }),
      }));

      // 执行修复（POST）
      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.repair,
        handler: guardedPost(async (req, res, body) => {
          const id = String(body?.id ?? '');
          // ★ 2026-12-07：支持 dryRun —— body 里传 { id, dryRun: true } 只预览不删。
          const dryRun = body?.dryRun === true;
          const r = runRepair(id, { dryRun });
          sendJson(res, 200, { ok: true, data: r });
        }),
      }));

      // 维护操作日志
      offs.push(webCtx.webServer.register({
        kind: 'exact',
        path: ROUTES.repairLog,
        handler: guarded(async (req, res) => {
          const q = queryOf(req);
          sendJson(res, 200, { ok: true, data: readRepairLog(Number(q.get('limit')) || 100) });
        }),
      }));

      return () => {
        for (const off of offs) {
          try { if (typeof off === 'function') off(); } catch { /* ignore */ }
        }
      };
    });
  });
}

export default { name: 'status-route', ROUTES, settingsToken, installStatusRoute };
