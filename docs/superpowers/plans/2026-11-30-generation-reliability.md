# 更新检查与可控生成实施计划

依据：用户已同意推进 `docs/2026-11-30-post-v5-improvements.md` 四项改动。实施在本地暂存目录完成后校验同步到实际仓库，不执行 commit/push/发布。目标版本 v0.6.0。

**Goal:** 更新错误可判断，联网缺少来源可恢复，生成任务可排队，并按用户要求生成。

**Architecture:** 更新检查复用 electron-updater 的公开发布协议；SQLite 保存任务输入与状态，独立调度器单任务出队；模型与用户要求冻结在任务快照，凭据只从现有安全设置读取。可选联网以课件内容为基础，严格联网保留强校验。

**Tech Stack:** Electron、React/TypeScript、SQLite、LangGraph、electron-updater、Node test、Playwright。

## 1. 更新检查

- [x] 在 `tests/updater.test.cjs` 增加普通 403 与真实限流区分、说明失败不挡更新、检查缓存/冷却与缺少清单用例；运行 `node --test tests/updater.test.cjs` 确认失败原因。
- [x] 新增 `desktop/update-errors.cjs` 统一错误分类，解析 `retry-after`/限流响应头，不泄露响应体或凭据。
- [x] `desktop/updater.cjs` 增加公开框架检查入口，读取版本、文件校验信息；可选说明读取失败保留提示。下载时仍复核版本与校验。
- [x] `desktop/main.cjs` 连接新入口，`src/UpdateSettings.tsx`/`update-types.ts` 显示警告与冷却，更新桌面测试中的模拟。

测试接口示例：
```js
assert.doesNotMatch(classifyUpdateError({ statusCode: 403 }).message, /限流/);
assert.equal(classifyUpdateError({ statusCode: 429 }).code, 'rate_limit');
```

## 2. 任务输入与来源策略

- [x] 新增 `tests/generation-control.test.cjs`，以真实 Library + 本地模拟 completion 验证 `instructions` 进入检索/生成请求，optional 无来源可完成、required 无来源暂停、重试上限与取消。
- [x] `desktop/learning-store.cjs` 校验/冻结 `instructions`、`searchMode`、依赖任务；旧 `search:true` 任务保持原严格语义。
- [x] 新增 `desktop/learning-research.cjs` 管理按批检索、失败分类与有限重试；已有成功检查点复用。`learning-jobs.cjs` 使用策略并记录网络补充状态。
- [x] `learning-validation.cjs` 按实际来源校验，optional 允许有证据的课件条目；strict 必须有网页来源。没有来源的草稿不能伪装联网结果。

```js
const options = { start: 1, end: 1, extrapolate: true,
  search: true, searchMode: 'optional', instructions: '重点比较适用条件' };
// 两次搜索均无来源 -> 生成课件结果，并保存补充未完成提示。
```

## 3. 持久化队列与配置隔离

- [x] 新增 `tests/learning-queue.test.cjs`，以可控 Promise 模拟正在运行的任务，断言第二项可提交但不并发调用；失败/暂停后继续、重复提交去重、重启恢复、依赖阻塞、资料库隔离。
- [x] 新增 `desktop/learning-queue.cjs` 调度器；修改 IPC 创建/恢复为入队，不再因生成任务运行拒绝填写和提交。
- [x] 设置持有独立凭据标识，任务保存模型参数快照而不存密钥；聊天切换模型不影响任务，端点或凭据变更后旧任务暂停。
- [x] 新增 schema v7 任务状态迁移标记与恢复校验，打开资料库时将上次排队/运行任务暂停；恢复和关闭时停止调度。
- [x] 删除文档、备份、安装更新与调度状态一致；每次异步返回检查任务仍属于原资料库。

## 4. 表单与任务展示

- [x] `LearningPanel.tsx` 增加 4,000 字符生成要求、严格联网选项、依赖总结选择；运行中仍可提交，显示加入队列。
- [x] `LearningViews.tsx` 展示全局队列、顺序、需求、来源状态与取消/恢复/转课件继续；更新 preload/types。
- [x] 新增桌面流程 `tests/generation-control-desktop.cjs`：输入需求 -> 总结运行时提交练习 -> 排队/完成 -> 来源失败提示 -> 重启恢复；窄窗口验证表单与任务区域。

## 5. 回归与交付

- [x] 每项新用例先观察失败再实现通过；运行完整 `npm test` 和 `npm run build`。
- [x] 更新旧联网、备份、学习、更新界面用例以验证新语义，保留历史格式兼容与原有质量校验。
- [x] Windows 桌面回归、隔离打包应用验证，保留 ~ / 中文 / 空格路径覆盖；新流程加入 CI 和成品测试。
- [x] 完成独立代码审查并修复重要发现；补齐 README、DESIGN、Release 与验证记录。
- [x] 构建本地 v0.6.0 安装包，核对归档源文件和安装包摘要；检查仓库没有并发改动后同步源码与发行文件。
