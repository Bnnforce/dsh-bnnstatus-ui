/**
 * 状态中心（客户端）
 *
 * 在 DSH 设置页新增一页「状态中心」。
 *
 * ⚠️ id 必须**精确等于包名** dsh-bnnstatus-ui —— 模块表按包名索引。
 *
 * ── 界面结构（树形，从粗到细）────────────────────────────────────────────
 *
 *   [总览]  健康灯 + 四类计数（插件/任务/钩子/日志）
 *   [插件]  插件列表 → 点开看它的任务与钩子
 *   [任务]  按状态分组（逾期 / 该跑 / 正常 / 从未执行）
 *   [钩子]  按注册状态分组（已注册 / 事件型 / 未挂载）
 *   [日志]  按目录分组，异常标红，点开看尾部
 *   [流水]  今日执行记录（只读）
 */
window.__ModuleLoader__.load({
  id: 'dsh-bnnstatus-ui',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useMemo } = React;

    const BASE = '/bnnstatus';
    const TOKEN_GLOBAL = '__DSH_BNNSTATUS_TOKEN__';
    let handshaken = '';

    function injectedToken() {
      try {
        const v = window[TOKEN_GLOBAL];
        return typeof v === 'string' && v ? v : '';
      } catch { return ''; }
    }

    async function ensureToken(force) {
      if (!force && handshaken) return handshaken;
      const inj = injectedToken();
      if (inj && !force) { handshaken = inj; return inj; }
      const r = await fetch(BASE + '/handshake', { headers: { 'sec-fetch-site': 'same-origin' } });
      if (!r.ok) throw new Error('握手失败 HTTP ' + r.status);
      const j = await r.json();
      if (!j || !j.token) throw new Error('握手未返回令牌');
      handshaken = j.token;
      return handshaken;
    }

    async function api(path, params) {
      const qs = params ? '?' + new URLSearchParams(params).toString() : '';
      const url = BASE + path + qs;
      let t = await ensureToken(false);
      let r = await fetch(url, { headers: { 'x-bnnstatus-token': t } });
      if (r.status === 403) {
        t = await ensureToken(true);
        r = await fetch(url, { headers: { 'x-bnnstatus-token': t } });
      }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      return j;
    }

    async function apiPost(path, body) {
      const url = BASE + path;
      let t = await ensureToken(false);
      let r = await fetch(url, {
        method: 'POST',
        headers: { 'x-bnnstatus-token': t, 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      if (r.status === 403) {
        t = await ensureToken(true);
        r = await fetch(url, {
          method: 'POST',
          headers: { 'x-bnnstatus-token': t, 'content-type': 'application/json' },
          body: JSON.stringify(body || {}),
        });
      }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      return j;
    }

    // ── 样式 ────────────────────────────────────────────────────────────
    const S = {
      wrap: { padding: '4px 2px 24px', fontSize: 13, lineHeight: 1.6 },
      tabs: { display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' },
      tab: { padding: '5px 12px', borderRadius: 6, border: '1px solid #8886', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12 },
      tabOn: { padding: '5px 12px', borderRadius: 6, border: '1px solid #3b82f6', background: '#3b82f622', color: '#3b82f6', cursor: 'pointer', fontSize: 12, fontWeight: 600 },
      card: { border: '1px solid #8883', borderRadius: 8, padding: '10px 12px', marginBottom: 10 },
      h2: { fontSize: 14, fontWeight: 600, margin: '0 0 8px' },
      h3: { fontSize: 13, fontWeight: 600, margin: '10px 0 6px', color: '#888' },
      row: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid #8881', cursor: 'pointer' },
      rowFlat: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid #8881' },
      name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sub: { fontSize: 11, color: '#888', marginLeft: 2 },
      tag: { fontSize: 10, padding: '1px 6px', borderRadius: 4, background: '#8882', flexShrink: 0 },
      dot: (c) => ({ width: 8, height: 8, borderRadius: 4, background: c, flexShrink: 0 }),
      hint: { fontSize: 12, color: '#888', margin: '8px 0' },
      pre: { fontSize: 11, lineHeight: 1.45, background: '#0002', padding: 10, borderRadius: 6, overflow: 'auto', maxHeight: 320, margin: '6px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
      btn: { padding: '5px 12px', borderRadius: 6, border: '1px solid #8886', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12 },
      err: { color: '#dc2626', fontSize: 12, margin: '6px 0' },
      ok: { color: '#16a34a', fontSize: 12, margin: '6px 0' },
      warn: { color: '#d97706', fontSize: 12, margin: '6px 0' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(74px, 1fr))', gap: 8, margin: '8px 0' },
      stat: { textAlign: 'center', padding: '8px 4px', border: '1px solid #8883', borderRadius: 6 },
      statN: { fontSize: 18, fontWeight: 700, lineHeight: 1.2 },
      statL: { fontSize: 11, color: '#888' },
    };

    function fmtTime(iso) {
      if (!iso) return '-';
      try {
        const d = new Date(iso);
        return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      } catch { return iso; }
    }

    function fmtBytes(n) {
      const v = Number(n) || 0;
      if (v >= 1048576) return (v / 1048576).toFixed(1) + 'M';
      if (v >= 1024) return (v / 1024).toFixed(0) + 'K';
      return v + 'B';
    }

    const C = { ok: '#16a34a', warn: '#d97706', err: '#dc2626', idle: '#888', blue: '#3b82f6' };

    function timingColor(t) {
      if (t === 'overdue') return C.err;
      if (t === 'due') return C.warn;
      if (t === 'ok') return C.ok;
      return C.idle;
    }

    function timingLabel(t) {
      if (t === 'overdue') return '逾期';
      if (t === 'due') return '该跑';
      if (t === 'ok') return '正常';
      return '未知';
    }

    // ── 组件：可折叠分组 ────────────────────────────────────────────────
    function Group({ title, count, color, children, defaultOpen }) {
      const [open, setOpen] = useState(Boolean(defaultOpen));
      return h('div', { style: { marginBottom: 6 } },
        h('div', {
          style: { ...S.row, fontWeight: 600, cursor: 'pointer' },
          onClick: () => setOpen(!open),
        },
          h('span', { style: S.dot(color || C.idle) }),
          h('span', { style: S.name }, title),
          h('span', { style: S.tag }, String(count)),
          h('span', { style: S.sub }, open ? '▾' : '▸'),
        ),
        open && h('div', { style: { paddingLeft: 14 } }, children),
      );
    }

    // ── 页签：总览 ──────────────────────────────────────────────────────
    function Overview({ data, reload }) {
      const t = data.tasks?.summary ?? {};
      const hp = data.health ?? { level: 'ok', issues: [] };
      const healthColor = hp.level === 'error' ? C.err : hp.level === 'warn' ? C.warn : C.ok;

      return h('div', null,
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 } },
            h('span', { style: { ...S.dot(healthColor), width: 12, height: 12, borderRadius: 6 } }),
            h('span', { style: S.h2 }, '整体健康：' + (hp.level === 'ok' ? '正常' : hp.level === 'warn' ? '有警告' : '有错误')),
            h('button', { style: { ...S.btn, marginLeft: 'auto' }, onClick: reload }, '刷新'),
          ),
          hp.issues.length > 0
            ? h('div', null, hp.issues.map((x, i) => h('div', { key: i, style: S.warn }, '· ' + x)))
            : h('div', { style: S.ok }, '· 未发现问题'),
          h('div', { style: S.sub, marginTop: 6 }, '采集时间 ' + fmtTime(data.at)),
        ),

        h('div', { style: S.grid },
          h('div', { style: S.stat }, h('div', { style: S.statN }, String(data.plugins?.length ?? 0)), h('div', { style: S.statL }, '插件')),
          h('div', { style: S.stat }, h('div', { style: { ...S.statN, color: C.blue } }, String(t.enabled ?? 0)), h('div', { style: S.statL }, '启用任务')),
          h('div', { style: S.stat }, h('div', { style: { ...S.statN, color: t.overdue ? C.err : C.ok } }, String(t.overdue ?? 0)), h('div', { style: S.statL }, '逾期')),
          h('div', { style: S.stat }, h('div', { style: S.statN }, String(data.hooks?.hooks?.length ?? 0)), h('div', { style: S.statL }, '钩子')),
          h('div', { style: S.stat }, h('div', { style: { ...S.statN, color: C.ok } }, String(data.logs?.logs?.length ?? 0)), h('div', { style: S.statL }, '日志')),
        ),

        h('div', { style: S.card },
          h('div', { style: S.h3 }, '运行根路径'),
          Object.entries(data.roots || {}).map(([k, v]) =>
            h('div', { key: k, style: S.rowFlat },
              h('span', { style: { ...S.tag, minWidth: 78, textAlign: 'center' } }, k),
              h('span', { style: { ...S.name, fontSize: 11, fontFamily: 'monospace' } }, String(v)),
            )),
        ),

        (data.errors && data.errors.length > 0) && h('div', { style: S.card },
          h('div', { style: S.err }, '采集错误：'),
          data.errors.map((e, i) => h('div', { key: i, style: S.err }, '· ' + e)),
        ),
      );
    }

    // ── 页签：任务 ──────────────────────────────────────────────────────
    function Tasks({ data }) {
      const list = data.tasks?.tasks ?? [];
      const buckets = useMemo(() => ({
        overdue: list.filter((x) => x.timing === 'overdue'),
        due: list.filter((x) => x.timing === 'due'),
        ok: list.filter((x) => x.timing === 'ok'),
        never: list.filter((x) => !x.lastAt),
        off: list.filter((x) => !x.enabled),
      }), [list]);

      const Row = (x) => h('div', { key: x.id, style: S.rowFlat },
        h('span', { style: S.dot(timingColor(x.timing)) }),
        h('span', { style: S.name }, x.id),
        h('span', { style: { ...S.tag, fontSize: 10 } }, x.period),
        x.overdueText ? h('span', { style: { ...S.sub, color: C.err } }, '逾期 ' + x.overdueText) : null,
        h('span', { style: { ...S.sub, marginLeft: 'auto' } }, fmtTime(x.lastAtText)),
      );

      return h('div', null,
        h('div', { style: S.hint }, '共 ' + list.length + ' 个任务，模式 ' + (data.tasks?.summary?.mode ?? '?') +
          '，总闸 ' + (data.tasks?.summary?.masterEnabled ? '开' : '关')),
        buckets.overdue.length > 0 && h(Group, { title: '逾期', count: buckets.overdue.length, color: C.err, defaultOpen: true },
          buckets.overdue.map(Row)),
        buckets.due.length > 0 && h(Group, { title: '该跑（未超两轮）', count: buckets.due.length, color: C.warn, defaultOpen: true },
          buckets.due.map(Row)),
        h(Group, { title: '正常', count: buckets.ok.length, color: C.ok, defaultOpen: buckets.overdue.length === 0 },
          buckets.ok.map(Row)),
        buckets.never.length > 0 && h(Group, { title: '从未执行', count: buckets.never.length, color: C.idle },
          buckets.never.map(Row)),
        buckets.off.length > 0 && h(Group, { title: '已禁用', count: buckets.off.length, color: C.idle },
          buckets.off.map(Row)),
      );
    }

    // ── 页签：钩子 ──────────────────────────────────────────────────────
    function Hooks({ data }) {
      const list = data.hooks?.hooks ?? [];
      const reg = list.filter((x) => x.registered);
      const evt = list.filter((x) => !x.registered && x.eventHooked);
      // 基础设施（zz-* / session-watch-hook）：启动期跑一次，本就不进任务中心
      const infra = list.filter((x) => !x.registered && !x.eventHooked && x.infrastructure);
      // 真正需要确认的：既没注册、也没挂事件、还不是基础设施
      const orphan = list.filter((x) => !x.registered && !x.eventHooked && !x.infrastructure);

      const Row = (x) => h('div', { key: x.file, style: S.rowFlat },
        h('span', { style: S.dot(x.registered ? C.ok : x.eventHooked ? C.blue : C.warn) }),
        h('span', { style: S.name }, x.name),
        x.registered ? h('span', { style: { ...S.tag, fontSize: 10, color: C.ok } }, '任务中心') : null,
        x.eventHooked ? h('span', { style: { ...S.tag, fontSize: 10, color: C.blue } }, '事件型') : null,
        x.infrastructure ? h('span', { style: { ...S.tag, fontSize: 10, color: C.idle } }, '基础设施') : null,
        h('span', { style: { ...S.sub, marginLeft: 'auto' } }, fmtBytes(x.bytes)),
      );

      return h('div', null,
        h('div', { style: S.hint }, '扩展包 hooks/ 下共 ' + list.length + ' 个钩子'),
        h(Group, { title: '已注册进任务中心', count: reg.length, color: C.ok, defaultOpen: true }, reg.map(Row)),
        h(Group, { title: '事件型（agent/pre-step 等）', count: evt.length, color: C.blue }, evt.map(Row)),
        infra.length > 0 && h(Group, { title: '基础设施（启动期跑一次）', count: infra.length, color: C.idle },
          infra.map(Row)),
        orphan.length > 0 && h(Group, { title: '未注册也未挂事件（需确认）', count: orphan.length, color: C.warn, defaultOpen: true },
          orphan.map(Row)),
      );
    }

    // ── 页签：日志 ──────────────────────────────────────────────────────
    function Logs({ data }) {
      const list = data.logs?.logs ?? [];
      const [picked, setPicked] = useState(null);
      const [tail, setTail] = useState(null);
      const [busy, setBusy] = useState(false);

      const groups = useMemo(() => {
        const m = {};
        for (const l of list) {
          if (!m[l.group]) m[l.group] = [];
          m[l.group].push(l);
        }
        return m;
      }, [list]);

      const open = useCallback(async (l) => {
        setPicked(l);
        setBusy(true);
        setTail(null);
        try {
          const r = await api('/log', { group: l.group, file: l.file, n: 200 });
          setTail(r);
        } catch (e) {
          setTail({ ok: false, error: String(e.message || e) });
        } finally { setBusy(false); }
      }, []);

      if (picked) {
        return h('div', null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
            h('button', { style: S.btn, onClick: () => { setPicked(null); setTail(null); } }, '← 返回'),
            h('span', { style: { ...S.name, fontWeight: 600 } }, picked.group + ' / ' + picked.file),
            h('span', { style: S.sub }, fmtBytes(picked.bytes)),
          ),
          busy && h('div', { style: S.hint }, '读取中…'),
          tail && tail.ok === false && h('div', { style: S.err }, '读取失败：' + tail.error),
          tail && tail.ok && h('pre', { style: S.pre }, (tail.lines || []).join('\n')),
        );
      }

      return h('div', null,
        h('div', { style: S.hint }, '共 ' + list.length + ' 个日志文件。红点=最近有错误行，灰点=正常。'),
        Object.entries(groups).map(([g, items]) =>
          h(Group, { key: g, title: g, count: items.length, color: items.some((x) => x.health === 'warn') ? C.warn : C.ok, defaultOpen: true },
            items.map((x) => h('div', { key: x.file, style: S.row, onClick: () => open(x) },
              h('span', { style: S.dot(x.health === 'warn' ? C.err : C.ok) }),
              h('span', { style: S.name }, x.file),
              x.errorCount > 0 ? h('span', { style: { ...S.tag, color: C.err, fontSize: 10 } }, x.errorCount + ' 错误') : null,
              h('span', { style: { ...S.sub, marginLeft: 'auto' } }, fmtBytes(x.bytes) + ' · ' + fmtTime(x.mtimeText)),
            )),
          ),
        ),
        list.length === 0 && h('div', { style: S.hint }, '没有找到日志文件'),
      );
    }

    // ── 页签：流水 ──────────────────────────────────────────────────────
    /**
     * 执行流水 —— ★ 2026-12-07 改成可筛选 + 可展开
     *
     * 主人原话：「点那个 Skip 一下就能看到 Skip 的单独项」
     *
     * 之前三个统计格子（ok/skip/fail）只是死数字，看不出哪些是坏的。
     * 现在：
     *   · 点任意格子 → 只看那一类（再点一次取消）
     *   · 点任意条目 → 展开看完整字段（reason / detail / error / ms）
     *   · 顶部显示当前筛选状态 + 一键清除
     */
    function Journal() {
      const [state, setState] = useState({ loading: true, data: null, error: '' });
      const [filter, setFilter] = useState('');   // '' | 'ok' | 'skip' | 'fail'
      const [openIdx, setOpenIdx] = useState(-1);

      // ★ 筛选交给后端（先过滤全量再取尾，保证"筛选=真全部"）
      const load = useCallback(async (ev) => {
        setState({ loading: true, data: null, error: '' });
        try {
          const params = { limit: 300 };
          if (ev) params.event = ev;
          const r = await api('/journal', params);
          setState({ loading: false, data: r.data, error: '' });
        } catch (e) {
          setState({ loading: false, data: null, error: String(e.message || e) });
        }
      }, []);

      useEffect(() => { load(filter || undefined); }, [load, filter]);

      /**
       * ★★ 2026-12-07 修（真 bug，面板直接白屏）：
       *
       *   上一版把 useMemo 写在了 `if (state.loading) return ...` **之后**，
       *   违反 React Hooks 规则：
       *     · 第一轮 loading=true → 早返回，useMemo 没被调用（0 个 hook）
       *     · 第二轮 loading=false → 执行到 useMemo（1 个 hook）
       *   ⇒ React 抛 "Rendered more hooks than during the previous render"
       *   ⇒ 整个组件崩溃，主面板看着就是"点进去啥都没有"。
       *
       *   教训：**所有 Hook 必须在任何条件 return 之前**。
       *   useMemo 依赖的 all/rows 从 state 里取，不依赖早返回。
       */
      const all = state.data?.rows || [];
      const c = state.data?.counts || {};
      const rows = all;

      const reasons = useMemo(() => {
        if (!filter) return [];
        const m = {};
        for (const r of rows) {
          const k = String(r.reason || '(无 reason)');
          m[k] = (m[k] || 0) + 1;
        }
        return Object.entries(m).sort((a, b) => b[1] - a[1]);
      }, [rows, filter]);

      // ── 以下才是渲染期派生值（不调用 Hook，可以在早返回之后）──
      if (state.loading) return h('div', { style: S.hint }, '读取中…');
      if (state.error) return h('div', { style: S.err }, '读取失败：' + state.error);

      const d = state.data || {};
      const tally = c;

      const cell = (key, label, color, n) => {
        const active = filter === key;
        return h('div', {
          style: {
            ...S.stat,
            cursor: 'pointer',
            borderColor: active ? color : '#8883',
            background: active ? color + '18' : 'transparent',
            outline: active ? '1px solid ' + color : 'none',
          },
          onClick: () => { setFilter(active ? '' : key); setOpenIdx(-1); },
        },
          h('div', { style: { ...S.statN, color: n ? color : C.idle } }, String(n)),
          h('div', { style: S.statL }, label),
        );
      };

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { style: S.h2 }, '执行流水 ' + (d.date || '')),
          h('button', { style: { ...S.btn, marginLeft: 'auto' }, onClick: load }, '刷新'),
        ),

        h('div', { style: S.hint }, '点格子筛选，点条目看详情（再点一次取消）'),

        h('div', { style: { ...S.grid, gridTemplateColumns: 'repeat(5, 1fr)' } },
          cell('ok', 'ok', C.ok, tally.ok),
          cell('skip', 'skip', C.warn, tally.skip),
          cell('fail', 'fail', C.err, tally.fail),
          cell('start', 'start', C.blue, tally.start),
          cell('other', '其他', C.idle, tally.other),
        ),

        filter && h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0' } },
          h('span', { style: { ...S.tag, color: C.blue } }, '筛选中：' + filter + '（' + rows.length + ' 条）'),
          h('button', { style: { ...S.btn, fontSize: 11, padding: '3px 8px' }, onClick: () => { setFilter(''); setOpenIdx(-1); } }, '清除筛选'),
        ),

        // 筛选时显示原因分布 —— 直接回答"为什么这么多 skip"
        filter && reasons.length > 1 && h('div', { style: { ...S.card, padding: '8px 10px' } },
          h('div', { style: S.h3 }, '原因分布'),
          reasons.map(([r, n]) => h('div', { key: r, style: S.rowFlat },
            h('span', { style: S.dot(C.warn) }),
            h('span', { style: S.name, fontSize: 11 }, r),
            h('span', { style: { ...S.sub, fontWeight: 600 } }, String(n)),
          )),
        ),

        h('div', { style: S.hint }, '显示 ' + Math.min(rows.length, 300) + ' / ' + rows.length + ' 条（新→旧）'),

        rows.slice(0, 300).map((r, i) => {
          const ev = String(r.event || '');
          const color = ev === 'fail' ? C.err : ev === 'skip' ? C.warn : ev === 'start' ? C.blue : C.ok;
          const open = openIdx === i;
          return h('div', { key: i, style: { borderBottom: '1px solid #8881' } },
            h('div', {
              style: { ...S.rowFlat, cursor: 'pointer', borderBottom: 'none' },
              onClick: () => setOpenIdx(open ? -1 : i),
            },
              h('span', { style: S.dot(color) }),
              h('span', { style: { ...S.name, fontSize: 11 } }, String(r.taskId || r.event || '?')),
              h('span', { style: { ...S.tag, fontSize: 10, color } }, ev),
              r.reason ? h('span', { style: { ...S.sub, fontSize: 10 } }, String(r.reason)) : null,
              h('span', { style: { ...S.sub, fontSize: 10, marginLeft: 'auto' } }, open ? '▾' : '▸'),
            ),
            open && h('div', { style: { padding: '6px 0 8px 16px' } },
              (() => {
                // 字段清单（顺序固定，便于横向对比多条记录）
                const fields = [
                  ['taskId', r.taskId],
                  ['event', r.event],
                  ['reason', r.reason],
                  ['detail', r.detail],
                  ['error', r.error],
                  ['ms', r.ms],
                  ['owner', r.owner],
                  ['run', r.run],
                  ['streak', r.streak],
                  ['ts', r.ts ? new Date(r.ts).toISOString() : null],
                ];
                return fields
                  .filter(([, v]) => v !== undefined && v !== null)
                  .map(([k, v]) => {
                    // ★ 空串对 fail 类记录是有意义的：说明"没有错误信息"，
                    //   而不是"字段缺失"。直接显示 (空) 免得看成 bug。
                    const empty = v === '';
                    return h('div', { key: k, style: { ...S.rowFlat, padding: '2px 0', borderBottom: 'none' } },
                      h('span', { style: { ...S.sub, minWidth: 60, fontSize: 10 } }, k),
                      h('span', {
                        style: {
                          fontSize: 11,
                          fontFamily: 'monospace',
                          wordBreak: 'break-all',
                          color: empty ? C.idle : 'inherit',
                        },
                      }, empty ? '(空)' : String(v)),
                    );
                  });
              })(),
            ),
          );
        }),
      );
    }

    // ── 页签：诊断（跑测试）────────────────────────────────────────────
    function Diagnostics() {
      const [state, setState] = useState({ loading: true, tests: [], error: '' });
      const [running, setRunning] = useState('');
      const [result, setResult] = useState(null);

      const load = useCallback(async () => {
        setState({ loading: true, tests: [], error: '' });
        try {
          const r = await api('/tests');
          setState({ loading: false, tests: r.data?.tests || [], error: '' });
        } catch (e) {
          setState({ loading: false, tests: [], error: String(e.message || e) });
        }
      }, []);

      useEffect(() => { load(); }, [load]);

      const run = useCallback(async (file) => {
        setRunning(file);
        setResult(null);
        try {
          const r = await apiPost('/run-test', { file, timeoutMs: 60000 });
          setResult(r.data);
        } catch (e) {
          setResult({ ok: false, file, error: String(e.message || e), out: '' });
        } finally {
          setRunning('');
        }
      }, []);

      const groups = useMemo(() => {
        const m = {};
        for (const t of state.tests) {
          if (!m[t.group]) m[t.group] = [];
          m[t.group].push(t);
        }
        return m;
      }, [state.tests]);

      if (state.loading) return h('div', { style: S.hint }, '读取测试清单…');
      if (state.error) return h('div', { style: S.err }, '读取失败：' + state.error);

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { style: S.h2 }, '测试诊断'),
          h('span', { style: { ...S.sub, marginLeft: 'auto' } }, state.tests.length + ' 个可跑测试'),
          h('button', { style: S.btn, onClick: load }, '刷新'),
        ),
        h('div', { style: S.hint }, '点任意测试直接跑，60 秒超时。只允许 mock-* / audit-*。'),

        result && h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: S.dot(result.ok ? C.ok : C.err) }),
            h('span', { style: { fontWeight: 600 } }, result.file),
            h('span', { style: { ...S.tag, color: result.ok ? C.ok : C.err } }, result.ok ? 'PASS' : 'FAIL'),
            h('span', { style: { ...S.sub, marginLeft: 'auto' } }, (result.ms || 0) + 'ms'),
          ),
          result.error && h('div', { style: S.err }, result.error),
          h('pre', { style: S.pre }, String(result.out || '(无输出)').split('\n').slice(-40).join('\n')),
        ),

        Object.entries(groups).map(([g, items]) =>
          h(Group, { key: g, title: g, count: items.length, color: C.blue, defaultOpen: false },
            items.map((t) => h('div', { key: t.file, style: S.rowFlat },
              h('span', { style: S.name, fontSize: 11 }, t.name),
              h('span', { style: { ...S.sub, fontSize: 10 } }, (t.bytes / 1024).toFixed(0) + 'K'),
              h('button', {
                style: { ...S.btn, fontSize: 11, padding: '3px 10px' },
                disabled: Boolean(running),
                onClick: () => run(t.file),
              }, running === t.file ? '跑…' : '运行'),
            )),
          ),
        ),
      );
    }

    // ── 页签：维护（常见问题修复）──────────────────────────────────────
    function Maintenance() {
      const [state, setState] = useState({ loading: true, items: [], error: '' });
      const [busy, setBusy] = useState('');
      const [last, setLast] = useState(null);
      const [logRows, setLogRows] = useState([]);

      const load = useCallback(async () => {
        setState({ loading: true, items: [], error: '' });
        try {
          const r = await api('/repairs');
          setState({ loading: false, items: r.data?.items || [], error: '' });
          const lg = await api('/repair-log', { limit: 20 });
          setLogRows(lg.data?.rows || []);
        } catch (e) {
          setState({ loading: false, items: [], error: String(e.message || e) });
        }
      }, []);

      useEffect(() => { load(); }, [load]);

      const fix = useCallback(async (id) => {
        setBusy(id);
        setLast(null);
        try {
          const r = await apiPost('/repair', { id });
          setLast(r.data);
          await load();
        } catch (e) {
          setLast({ ok: false, error: String(e.message || e) });
        } finally {
          setBusy('');
        }
      }, [load]);

      if (state.loading) return h('div', { style: S.hint }, '检测中…');
      if (state.error) return h('div', { style: S.err }, '检测失败：' + state.error);

      const dirty = state.items.filter((x) => x.found > 0);

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { style: S.h2 }, '维护中心'),
          h('span', { style: { ...S.sub, marginLeft: 'auto' } }, state.items.length + ' 项检查'),
          h('button', { style: S.btn, onClick: load }, '重检'),
        ),
        h('div', { style: S.hint }, '只清测试残留 / 缓存，不碰业务数据。每次操作都记账。'),

        last && h('div', { style: S.card },
          h('div', { style: { fontWeight: 600, marginBottom: 4 } }, '修复结果'),
          (last.results || []).map((x, i) => h('div', { key: i, style: S.rowFlat },
            h('span', { style: S.dot(x.error ? C.err : C.ok) }),
            h('span', { style: S.name, fontSize: 12 }, x.title),
            h('span', { style: { ...S.sub, fontSize: 11 } }, x.detail),
          )),
          last.error && h('div', { style: S.err }, last.error),
        ),

        h('div', { style: S.card },
          h('div', { style: S.h3 }, '检查项'),
          state.items.map((x) => h('div', { key: x.id, style: S.rowFlat },
            h('span', { style: S.dot(x.found > 0 ? C.warn : C.ok) }),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontSize: 12 } }, x.title),
              h('div', { style: { ...S.sub, fontSize: 10 } }, x.desc),
              x.found > 0 && h('div', { style: { ...S.sub, fontSize: 10, color: C.warn } }, '· ' + x.detail),
            ),
            x.found > 0 && h('button', {
              style: { ...S.btn, fontSize: 11, padding: '3px 10px' },
              disabled: Boolean(busy),
              onClick: () => fix(x.id),
            }, busy === x.id ? '处理…' : '修复'),
          )),
          dirty.length > 1 && h('div', { style: { marginTop: 8 } },
            h('button', {
              style: { ...S.btn, width: '100%' },
              disabled: Boolean(busy),
              onClick: () => fix('all'),
            }, busy === 'all' ? '批量处理中…' : '一键修复全部（' + dirty.length + ' 项）'),
          ),
        ),

        logRows.length > 0 && h('div', { style: S.card },
          h('div', { style: S.h3 }, '操作记录（最近 ' + logRows.length + ' 条）'),
          logRows.map((r, i) => h('div', { key: i, style: S.rowFlat },
            h('span', { style: S.dot(r.ok ? C.ok : C.err) }),
            h('span', { style: { ...S.name, fontSize: 11 } }, r.action + ' · ' + r.detail),
            h('span', { style: { ...S.sub, fontSize: 10 } }, fmtTime(r.at)),
          )),
        ),
      );
    }

    // ── 页签：插件 ──────────────────────────────────────────────────────
    function Plugins({ data }) {
      const plugins = data.plugins ?? [];
      const tasks = data.tasks?.tasks ?? [];
      const hooks = data.hooks?.hooks ?? [];

      // ★ 2026-12-07：精确归属 —— 用后端扫描源码得到的真实注册者
      const byPlugin = (id) => tasks.filter((t) => t.plugin === id);
      // 扩展包不是"插件"（不在 ~/.dsh/plugins 下），单独归一类
      const packTasks = tasks.filter((t) => t.plugin === 'bnn-custom 扩展包');
      const orphans = tasks.filter((t) => !t.plugin);

      return h('div', null,
        h('div', { style: S.hint }, '共 ' + plugins.length + ' 个已安装插件 + 1 个扩展包'),
        plugins.map((p) => {
          const mine = byPlugin(p.id);
          return h('div', { key: p.id, style: S.card },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('span', { style: { fontWeight: 600 } }, p.id),
              h('span', { style: S.tag }, 'v' + p.version),
              p.hasClient ? h('span', { style: { ...S.tag, fontSize: 10, color: C.blue } }, 'UI') : null,
              h('span', { style: { ...S.sub, marginLeft: 'auto' } }, mine.length ? mine.length + ' 个任务' : ''),
            ),
            p.description ? h('div', { style: { ...S.sub, marginTop: 4 } }, p.description) : null,
            mine.length > 0 && h('div', { style: { marginTop: 6 } },
              mine.map((t) => h('div', { key: t.id, style: { ...S.rowFlat, padding: '3px 0' } },
                h('span', { style: S.dot(timingColor(t.timing)) }),
                h('span', { style: { ...S.name, fontSize: 11 } }, t.id),
                h('span', { style: { ...S.sub, fontSize: 10 } }, t.period),
              )),
            ),
          );
        }),

        // 扩展包（不在 plugins 目录，但承载 28 个任务）
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontWeight: 600 } }, 'bnn-custom 扩展包'),
            h('span', { style: { ...S.tag, fontSize: 10, color: C.blue } }, '扩展'),
            h('span', { style: { ...S.sub, marginLeft: 'auto' } }, packTasks.length + ' 个任务 · ' + hooks.length + ' 个钩子'),
          ),
          h('div', { style: { ...S.sub, marginTop: 4 } }, 'QQ 机器人业务扩展（人格/日记/自主/积分等）'),
          packTasks.length > 0 && h('div', { style: { marginTop: 6 } },
            packTasks.slice(0, 12).map((t) => h('div', { key: t.id, style: { ...S.rowFlat, padding: '3px 0' } },
              h('span', { style: S.dot(timingColor(t.timing)) }),
              h('span', { style: { ...S.name, fontSize: 11 } }, t.id),
              h('span', { style: { ...S.sub, fontSize: 10 } }, t.period),
            )),
            packTasks.length > 12 && h('div', { style: { ...S.sub, fontSize: 11, paddingTop: 4 } },
              '…还有 ' + (packTasks.length - 12) + ' 个，见「任务」页'),
          ),
        ),

        orphans.length > 0 && h('div', { style: S.card },
          h('div', { style: S.h3 }, '未解析归属'),
          orphans.map((t) => h('div', { key: t.id, style: { ...S.rowFlat, padding: '3px 0' } },
            h('span', { style: { ...S.dot(C.warn) } }),
            h('span', { style: { ...S.name, fontSize: 11 } }, t.id),
            h('span', { style: { ...S.sub, fontSize: 10 } }, 'run=' + t.run),
          )),
        ),
      );
    }

    // ── 主面板 ──────────────────────────────────────────────────────────
    function Section() {
      const [tab, setTab] = useState('overview');
      const [data, setData] = useState(null);
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState('');

      const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
          const r = await api('/overview');
          setData(r.data);
        } catch (e) {
          setError(String(e.message || e));
        } finally { setLoading(false); }
      }, []);

      useEffect(() => { load(); }, [load]);

      const tabs = [
        ['overview', '总览'],
        ['plugins', '插件'],
        ['tasks', '任务'],
        ['hooks', '钩子'],
        ['logs', '日志'],
        ['journal', '流水'],
        ['diagnostics', '诊断'],
        ['maintenance', '维护'],
      ];

      return h('div', { style: S.wrap },
        h('div', { style: S.tabs },
          tabs.map(([k, label]) =>
            h('button', {
              key: k,
              style: tab === k ? S.tabOn : S.tab,
              onClick: () => setTab(k),
            }, label)),
        ),
        loading && h('div', { style: S.hint }, '采集状态中…'),
        error && h('div', { style: S.err }, '采集失败：' + error),
        !loading && !error && data && (
          tab === 'overview' ? h(Overview, { data, reload: load })
          : tab === 'plugins' ? h(Plugins, { data })
          : tab === 'tasks' ? h(Tasks, { data })
          : tab === 'hooks' ? h(Hooks, { data })
          : tab === 'logs' ? h(Logs, { data })
          : tab === 'diagnostics' ? h(Diagnostics)
          : tab === 'maintenance' ? h(Maintenance)
          : h(Journal)
        ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'bnnstatus',
          order: 32,
          label: () => '状态中心',
        }, Section));
      },
    };
  },
});
