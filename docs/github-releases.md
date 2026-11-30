# GitHub 发布与应用内更新

更新源固定为公开仓库 `muelsyse1314520/study-terminal` 的正式 Release；不需要 GitHub Token，不会发送课件或 API 密钥。版本比较使用语义化版本号，跳过预发布，不降级。设置页面仅在用户点击检查时联网。

## 本地发布步骤

1. 与维护者核对 Git 变更和测试结果，再由维护者执行 commit、push。应用和构建命令均不代为提交或发布。
2. 修改 `package.json` 和锁文件中的版本，使用比已发布版本更高的版本号；写好对应的 Release 说明。
3. 使用 `npm run dist:win` 打包。命令包含 `--publish never`，只生成本地文件；`afterPack` 会检查成品的必需运行依赖。再执行 `npm run test:packaged -- release/win-unpacked`，复制完整成品到独立临时目录验证学习流程。若使用版本子目录，改为对应的 `release/vX.Y.Z/win-unpacked`。这一步不能用仓库内直接启动程序代替，否则可能借用开发依赖。
4. 在 GitHub 创建对应的 `vX.Y.Z` 标签与正式 Release。将本次同一构建生成的以下文件一起上传，再发布：
   - `Study-Terminal-X.Y.Z-Windows-x64.exe`
   - `Study-Terminal-X.Y.Z-Windows-x64.exe.blockmap`
   - `latest.yml`
   - `SHA256SUMS.txt`（本次交付附带，供人工核对；重新打包后须重新计算）
5. 将本版发布说明填入 Release 正文，设置为最新正式发布。不要把不同构建的安装包与 `latest.yml` 混用，也不要手工修改其中的 SHA-512。

当前 v0.5.5 的交付目录是 `release/v0.5.5/`；旧版 v0.5.0、v0.5.1、v0.5.2、v0.5.3、v0.5.4 保留在原目录。日后默认 `dist:win` 输出目录为 `release/`。`win-unpacked` 供本机验证，不作为更新附件。

## 用户操作

“设置 → 版本更新 → 检查更新”。发现新版本后可查看 Markdown 更新说明，下载时显示进度并支持取消。下载完成后可继续学习；只有主动点击“重启并安装”并确认，才启动 Windows 安装程序。安装前需要保存编辑内容，并等待导入、AI、判分及导出结束。

旧版尚无更新器，首次从 v0.4.x 升级到 v0.5.0 需要运行安装包一次。以后正式 Release 附件齐全即可在软件内更新。网络不可用或 GitHub 限流可稍后重试；差量下载不可用时框架可回退为完整安装包下载。

## 实现与验证边界

采用 `electron-updater 6.8.12` 与既有 NSIS 安装器。框架通过发布元数据核对下载内容的 SHA-512，保持 HTTPS 验证。当前构建未配置 Windows 签名证书，因此不能宣称进行了发布者代码签名验证。

开发运行支持检查和阅读说明，下载安装仅在 Windows 打包版本启用。更新状态由主进程管理，关闭设置不会中断下载；关闭整个软件会终止当前任务，下次重新检查时由框架复用有效缓存。

自动化测试使用模拟发布与下载，不实际执行安装器。安装文件丢失可重新下载；进入 NSIS 启动阶段后的失败可能伴随应用退出，需要重新打开后重试。未声称已完成真实跨版本在线安装验证。

参考：[electron-builder v26 更新文档](https://www.electron.build/v26/docs/features/auto-update/)。
