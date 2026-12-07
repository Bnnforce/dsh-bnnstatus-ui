# Changelog

本插件所有重要变更记录在此。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [1.1.1] - 2026-12-07

### 修复 — 1.1.0 把「不硬编码路径」改错了，导致全盘空白

**症状**（主人截图）：

- 总览页「整体健康：有错误 —— 任务中心配置读不到」
- 运行根路径：`workspace` 空白、`bot` 空白、`taskCenter` 只显示「任务中心」
- 启用任务 **0**、钩子 **0**、诊断 **0 个可跑测试**

**根因**：1.1.0 为了不硬编码 `/sdcard/DSH`，改成「从 `DSH_HOME` 猜同级目录」。
但这两个路径**根本不在一个文件树上**：

```
DSH_HOME = /data/user/0/com.dsharnessmobile.shell/files/home/.dsh   ← 应用私有目录
工作区    = /storage/emulated/0/DSH                                  ← 共享存储
```

猜同级必然失败 ⇒ `workspaceRoot()` 返回空串 ⇒ 所有派生路径变成相对路径
（`join('', '任务中心')` = `'任务中心'`）⇒ 全盘空白。

**修复**：改从 **profile 配置里的 `qqbotDataRoot`** 反推 —— 那是 DSH 自己加载配置用的
同一个值，不可能与真实布局不一致：

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
qqbotDataRoot: /storage/emulated/0/DSH/01-运行时/Bot/dshqqbot
```

推导链：

```
qqbotDataRoot  →  dirname()  →  Bot 根
Bot 根         →  上一级      →  工作区根（分区布局下再上一级）
```

**验证**（实测）：

```
workspace  : /storage/emulated/0/DSH
bot        : /storage/emulated/0/DSH/01-运行时/Bot
taskCenter : /storage/emulated/0/DSH/01-运行时/Bot/任务中心
health     : { level: "ok", issues: [] }
任务数     : 37
测试数     : 137
```

### 修复 — 同样的推导逻辑同步到 status-repair.js

`botRoot()` / `wsRoot()` 同步改用配置反推，否则「维护」与「诊断」两个页签仍会空白。

### 教训

**「不硬编码」不等于「瞎猜」。** 有可靠配置源时必须读配置，
不能靠路径形状猜测 —— 猜错的代价是从「本机可用」退化成「全本机不可用」。

---

## [1.1.0] - 2026-12-07

### Added
- LICENSE / PRIVACY.md / CHANGELOG.md / .gitignore —— 开源上架合规补齐
- `package.json` 补全 `author` / `repository` / `homepage` / `bugs` / `keywords` / `engines`

### Fixed
- **「任务租约残留」永久误报**：原检查把整个 lease 目录的文件数当残留数，
  进程被杀时留下的 `.tmp-*` 写入中间文件也被算进去，于是永远报红且修不干净。
  现在只把「正式租约」和「陈旧临时文件」算作残留，并与 `sweepStaleLeases()` 同口径。
- 该检查项的文案「会阻塞任务执行 10 分钟」不准确 —— 实测真租约过期或持锁进程已死时，
  调度器会直接覆盖，不会阻塞。已改为准确描述。
- **硬编码工作区路径** `/sdcard/DSH`：改为从 `BNN_WORKSPACE_ROOT` 推导，
  推导不出来时明确报错而不是静默指向一个不存在的目录（跨设备可用性）。

### Changed
- 维护中心的 `fix()` 全部支持 `dryRun` 参数，可先预览再执行。

## [1.0.0] - 2026-12-07

### Added
- 首个版本：8 个页签（总览 / 插件 / 任务 / 钩子 / 日志 / 流水 / 诊断 / 维护）
- 跨插件任务归属精确识别（扫源码还原注册关系）
- 维护中心 5 项常见问题检测与修复