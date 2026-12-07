#!/usr/bin/env node
/**
 * check-hooks — 前端 Hooks 规则静态检查（2026-12-07，防白屏复发）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么需要这个（真事故）
 *
 *   2026-12-07 状态中心「流水」页一点开就白屏，全无内容。
 *   根因：把 `useMemo` 写在了 `if (state.loading) return ...` **之后**。
 *
 *     · 第一轮 loading=true → 早返回，useMemo 没执行（0 个 hook）
 *     · 第二轮 loading=false → 执行到 useMemo（1 个 hook）
 *     ⇒ React 抛 "Rendered more hooks than during the previous render"
 *     ⇒ 组件崩溃，面板空白
 *
 *   这类 bug **语法检查查不出来**（`node --check` 通过），
 *   而 Node 环境又没有 react 可跑真渲染。
 *   ⇒ 只能静态扫：**任何 Hook 都必须在条件 return 之前**。
 *
 * ── 检查规则 ─────────────────────────────────────────────────────────────
 *
 *   对每个 `function Xxx(` 组件：
 *     ① 找到最早的"条件 return"（`if (...) return`）
 *     ② 找该行之后是否还有 Hook 调用（useState / useMemo 等）
 *     ③ 有 → 报错
 *
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('用法: node check-hooks.mjs <file.js>'); process.exit(2); }

const src = readFileSync(file, 'utf8');
const lines = src.split('\n');

const HOOK_RE = /\buse(State|Effect|Callback|Memo|Ref|Reducer|LayoutEffect|ImperativeHandle|Context|Id)\s*\(/;

// 找所有函数定义（组件）
const fnStarts = [];
lines.forEach((l, i) => {
  const m = l.match(/^\s*function\s+([A-Z][A-Za-z0-9_]*)\s*\(/);
  if (m) fnStarts.push({ name: m[1], line: i });
});

if (!fnStarts.length) {
  console.log('（未找到组件函数，跳过）');
  process.exit(0);
}

let errors = 0;
let checked = 0;

for (let k = 0; k < fnStarts.length; k++) {
  const { name, line: start } = fnStarts[k];
  const end = k + 1 < fnStarts.length ? fnStarts[k + 1].line : lines.length;
  const body = lines.slice(start, end);
  checked++;

  let earlyReturn = -1;
  let violation = -1;
  let badHook = '';

  for (let i = 0; i < body.length; i++) {
    const t = body[i];
    // 条件 return（含 if (...) { return ... } 同行写法）
    if (earlyReturn < 0 && /\bif\s*\(/.test(t) && /\breturn\b/.test(t) && !/^\s*(\/\/|\*)/.test(t)) {
      earlyReturn = i;
      continue;
    }
    if (earlyReturn >= 0 && violation < 0) {
      const hm = t.match(HOOK_RE);
      if (hm) { violation = i; badHook = 'use' + hm[1]; }
    }
  }

  if (violation >= 0) {
    errors++;
    console.log(`  ❌ ${name}: 早返回在 L${start + earlyReturn + 1}，但 L${start + violation + 1} 还有 Hook(${badHook})`);
  } else if (earlyReturn >= 0) {
    console.log(`  ✓ ${name}: 早返回 L${start + earlyReturn + 1} 之后无 Hook`);
  } else {
    console.log(`  ✓ ${name}: 无条件早返回`);
  }
}

console.log(`\n检查 ${checked} 个组件，${errors === 0 ? '✅ 全部合规' : '❌ ' + errors + ' 个违规'}`);
process.exit(errors === 0 ? 0 : 1);
