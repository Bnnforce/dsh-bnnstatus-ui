# Changelog

本插件所有重要变更记录在此。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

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
