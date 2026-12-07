# dsh-bnnstatus-ui — 状态中心

跨插件观测面板 + 受限维护中心。

## 界面结构（8 个页签）

```
总览   健康灯 + 四类计数 + 运行根路径 + 采集错误
插件   插件列表 → 展开看它名下的任务（★ 精确归属）
任务   按状态分组：逾期 / 该跑 / 正常 / 从未执行 / 已禁用
钩子   按注册状态分组：任务中心 / 事件型 / 基础设施 / 需确认
日志   按目录分组 → 点开看尾部（红点=有错误行）
流水   今日执行记录 → 点格子筛选（ok/skip/fail/start）、点条目看详情
诊断   测试清单（137 个）→ 点「运行」直接跑，看结果
维护   常见问题检测 → 一键修复 + 操作记录
```

## 精确归属（2026-12-07）

`tasks.json` 的 `owner` 只有 `ext` / `plugin` 两个值 —— 那是**执行宿主**，不是插件。
面板里的「这个任务属于哪个插件」靠**扫源码**得到：

| 注册写法 | 例子 |
|---|---|
| `registerWithFallback('key')` | 扩展包最常用 |
| `registerExecutor('key')` | 直接登记 |
| `tcRegister('key')` | bnnbotbox 的维护任务包装器 |
| `const XXX_RUN_KEYS = [...]` | 数组常量（8 个 key 批量注册） |
| `const XXX_RUN_KEY = '...'` | 单值常量（bnnrealme） |

实测 37/37 任务全部精确归属：
```
bnn-custom 扩展包   28 个
dsh-bnnbotbox        8 个
dsh-bnnrealme        1 个
```

## 数据来源（只读扫描）

| 来源 | 用途 |
|---|---|
| `~/.dsh/plugins/*` | 插件清单与版本 |
| `{Bot}/任务中心/tasks.json` | 任务定义 |
| `~/.dsh/state/task-center/` | last-run + journal + lease + corrupt |
| `{Bot}/dshqqbot/extension-packs/bnn-custom/hooks/*` | 钩子清单 |
| 各 data 目录下的 `*.log` / `*.jsonl` | 诊断日志 |
| `{Bot}/维护/04-测试/*.mjs` | 可跑测试清单 |

## HTTP 端点

### 只读（GET）

| 路径 | 作用 |
|---|---|
| `GET /bnnstatus/handshake` | 换口令 |
| `GET /bnnstatus/overview` | 全量总览 |
| `GET /bnnstatus/tasks` | 任务（含精确归属） |
| `GET /bnnstatus/hooks` | 钩子 |
| `GET /bnnstatus/logs` | 日志清单 |
| `GET /bnnstatus/log?group=&file=&n=` | 单日志尾部 |
| `GET /bnnstatus/journal?date=&limit=&event=&taskId=` | 执行流水（支持筛选） |
| `GET /bnnstatus/tests` | 测试清单 |
| `GET /bnnstatus/repairs` | 维护项检测 |
| `GET /bnnstatus/repair-log?limit=` | 操作记录 |

### 受限写（POST，★ 2026-12-07 新增）

| 路径 | 作用 | 约束 |
|---|---|---|
| `POST /bnnstatus/run-test` | 跑单个测试 | 白名单 `mock-*`/`audit-*`，60s 超时 |
| `POST /bnnstatus/repair` | 执行修复 | 只清测试残留/缓存，不碰业务 |

认证：头名 `x-bnnstatus-token`。

## 流水筛选（2026-12-07 新增）

主人原话：「点那个 Skip 一下就能看到 Skip 的单独项」

- 点任意统计格子 → 只看那一类（再点取消）
- 点任意条目 → 展开完整字段（taskId/event/reason/detail/error/ms/ts）
- 筛选时自动显示**原因分布**（例如 skip 里 558 条全是 no-change）

### 修了一个数据 bug

原来 `counts` 只统计**取回来的尾部 N 条**，不是全天真实分布：

```
修复前：skip 显示 2   （只数尾部 500 条，假的）
修复后：skip 显示 558 （全天真值）
```

改法是**两遍读**：① 全文件流式统计 event；② 只保留尾部给渲染。
筛选时也改成「先过滤全量再取尾」，保证"筛选 = 真的全部"。

## 修复项（维护中心）

| id | 检查什么 | 会做什么 |
|---|---|---|
| `lease-residue` | 任务租约残留 | 删 lease 文件与陈旧 `.tmp-*`（**不会阻塞任务**，只是残留物） |
| `corrupt-snapshot` | 配置解析失败快照 | 删快照 |
| `test-tmp-dirs` | 测试工作区残留 | 删 `.tmp-*-test` / `.test-*` |
| `fake-group-dirs` | 假群号目录 | 删 `AAAAAAAA` 之类测试污染 |
| `old-path-residue` | 旧工作区路径 | ⚠️ **只报告不删**（可能有数据） |

每次操作写 `~/.dsh/data/dsh-bnnstatus-ui/state/repair-log.jsonl`。

## ⚠️ 前端 Hooks 规则（2026-12-07 真事故）

`流水` 页曾经**一点开就白屏**。

**根因**：`useMemo` 写在了 `if (state.loading) return ...` **之后**：

```js
if (state.loading) return h('div', ...);   // 第一轮早返回（0 个 hook）
const reasons = useMemo(...);              // 第二轮才执行（1 个 hook）
```

React 会抛 `Rendered more hooks than during the previous render`，组件崩溃。

**规则：所有 Hook 必须在任何条件 return 之前。**

**这类 bug `node --check` 查不出来**（语法合法），所以加了静态检查器：

```bash
node scripts/check-hooks.mjs client/settings.js
```

检查 10 个组件，输出每个组件的「早返回行 → 之后还有没有 Hook」。
**改前端后必须跑一次。**

## 设计约束

1. **写面严格收紧** —— 只有测试执行和残留清理，不碰业务数据、不重启引擎
2. **测试白名单** —— 只允许 `mock-*`/`audit-*`，拒绝路径穿越
3. **失败软降级** —— 任何采集/操作失败只标记该项，不让整个面板 500
4. **不 import 其他插件** —— 插件之间只按目录读
5. **所有写操作记账** —— repair-log.jsonl 可追溯


---

## 安装

### 方式一：作为 DSH 插件（推荐）

```bash
# 1. 放到插件目录
git clone https://github.com/Bnnforce/dsh-bnnstatus-ui.git \
  ~/.dsh/plugins/dsh-bnnstatus-ui

# 2. 在 profile 的 package.json 里登记两处
#    dependencies."dsh-bnnstatus-ui" = "link:<上面那个绝对路径>"
#    dsh.profile.bundles 数组里追加 "dsh-bnnstatus-ui"
```

⚠️ **两处都要登记。** 只建目录不登记，插件不会出现在 DSH 的插件管理界面里。

### 方式二：手动

把本仓库路径加入 `~/.dsh/profiles/web/package.json`，参考方式一的第 2 步。

## 卸载

```bash
# 1. 从 profile 的 package.json 里移除
#    - dependencies 中的 dsh-bnnstatus-ui
#    - dsh.profile.bundles 中的 dsh-bnnstatus-ui

# 2. 删插件目录
rm -rf ~/.dsh/plugins/dsh-bnnstatus-ui

# 3. 清除本插件产生的数据（令牌、操作记录）
rm -rf ~/.dsh/data/dsh-bnnstatus-ui
```

## 配置

全部通过环境变量，**没有配置文件**：

| 变量 | 用途 | 默认 |
|---|---|---|
| `DSH_HOME` | DSH 数据根 | `~/.dsh` |
| `BNN_WORKSPACE_ROOT` | 工作区根（找任务中心/扩展包用） | 从 `DSH_HOME` 推导 |

⚠️ 工作区推导不出来时，面板会在对应页签显示「未配置工作区」而不是静默空白。
如果你看到这个提示，设 `BNN_WORKSPACE_ROOT` 即可。

## 已知限制

- **只读观测**：面板不改业务数据、不触发任务、不重启引擎
- **工作区依赖**：任务/钩子/日志三个页签需要 `BNN_WORKSPACE_ROOT` 正确
- **不跨设备共享**：所有数据都在本机，不联网、不上报
- **维护中心的删除是不可逆的**：建议先用 `dryRun` 预览（见下）

## dryRun 预览（安全用法）

执行修复前先预览「将会删什么」，不动磁盘：

```js
POST /bnnstatus/repair
{ "id": "all", "dryRun": true }
// → { ok: true, data: { dryRun: true, results: [{ id, wouldFix, fixed: 0 }] } }
```

`fixed` 恒为 0 表示**没有动任何文件**。确认后再去掉 `dryRun` 真执行。

## 许可证

MIT —— 见 [LICENSE](./LICENSE)。
