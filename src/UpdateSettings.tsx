import { useEffect, useState, useRef } from "react";
import { AnswerContent } from "./AnswerContent";
import type { UpdateState } from "./update-types";
import { useConfirmation } from "./Confirmation";
const labels: Record<UpdateState["phase"], string> = {
  idle: "按需检查，不会自动下载或安装。",
  checking: "正在检查 GitHub 正式版本…",
  current: "当前已是最新版本。",
  available: "发现新版本",
  downloading: "正在下载并校验更新…",
  cancelling: "正在取消下载…",
  downloaded: "更新已下载，可以重启安装。",
  installing: "正在启动安装程序…",
  installFailed: "请重新打开软件后重试安装",
  error: "更新未完成",
};
export function UpdateSettings({ active }: { active: boolean }) {
  const confirm = useConfirmation();
  const [state, setState] = useState<UpdateState | null>(null),
    [error, setError] = useState("");
  const sequence = useRef(0),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const poll = async () => {
      const request = ++sequence.current;
      try {
        const value = await window.study.updateStatus();
        if (!disposed && request === sequence.current) setState(value);
      } catch (e) {
        if (!disposed) setError(String(e));
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 700);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [active]);
  async function action(
    method: "updateCheck" | "updateDownload" | "updateCancel" | "updateInstall",
  ) {
    setError("");
    ++sequence.current;
    try {
      if (method === "updateInstall") {
        if (
          !(await confirm({
            title: "安装更新",
            message: `重启并安装 v${state?.release?.version || ""}？`,
            detail:
              "请先保存正在编辑的内容。软件将关闭并启动安装程序，已保存的课件和学习记录会保留。",
            confirmLabel: "重启并安装",
          }))
        )
          return;
        await window.study.updateInstall(true);
      } else await window.study[method]();
      if (mounted.current) setState(await window.study.updateStatus());
    } catch (e) {
      if (mounted.current) setError(String(e));
    }
  }
  const working =
    state &&
    ["checking", "downloading", "cancelling", "installing"].includes(
      state.phase,
    );
  return (
    <div className="settings-stack update-settings">
      <h2>版本更新</h2>
      <p>从学习终端的 GitHub 正式发布获取更新，在这里查看说明、下载和安装。</p>
      {state && (
        <>
          <section className="settings-card">
            <h3>当前版本 · v{state.currentVersion}</h3>
            <p role="status">{labels[state.phase]}</p>
            {!state.supported && (
              <p className="muted">
                当前为开发运行，可检查版本；下载和安装请使用 Windows 打包版本。
              </p>
            )}
            {state.checkedAt && (
              <small>
                上次检查：{new Date(state.checkedAt).toLocaleString("zh-CN")}
              </small>
            )}
            {state.progress && (
              <div className="update-progress">
                <progress
                  aria-label="更新下载进度"
                  max="100"
                  value={state.progress.percent}
                />
                <span>
                  {state.progress.percent.toFixed(0)}% ·{" "}
                  {(state.progress.transferred / 1048576).toFixed(1)} /{" "}
                  {(state.progress.total / 1048576).toFixed(1)} MB
                </span>
              </div>
            )}
            <div className="learning-actions">
              <button
                disabled={
                  !!working ||
                  (state.nextCheckAt || 0) > Date.now() ||
                  state.phase === "downloaded" ||
                  state.phase === "installFailed"
                }
                onClick={() => void action("updateCheck")}
              >
                {(state.nextCheckAt || 0) > Date.now()
                  ? `稍后检查（${Math.ceil(((state.nextCheckAt || 0) - Date.now()) / 1000)}秒）`
                  : "检查更新"}
              </button>
              {state.phase === "available" && (
                <button
                  className="primary"
                  disabled={!state.supported || !state.release?.ready}
                  onClick={() => void action("updateDownload")}
                >
                  下载更新
                </button>
              )}
              {state.phase === "downloading" && (
                <button onClick={() => void action("updateCancel")}>
                  取消下载
                </button>
              )}
              {state.phase === "downloaded" && (
                <button
                  className="primary"
                  onClick={() => void action("updateInstall")}
                >
                  重启并安装
                </button>
              )}
            </div>
            {state.phase === "available" && !state.release?.ready && (
              <p>
                此发布尚未提供完整的应用内更新文件，请等待维护者补齐后重新检查。
              </p>
            )}
          </section>
          {state.release && (
            <section className="settings-card update-notes">
              <h3>v{state.release.version} 更新说明</h3>
              {state.release.warning && (
                <p role="status">{state.release.warning}</p>
              )}
              {state.release.date && (
                <small>
                  {new Date(state.release.date).toLocaleDateString("zh-CN")}
                </small>
              )}
              <AnswerContent
                turn={{ answer: state.release.notes, citations: [] }}
                locate={() => {}}
              />
            </section>
          )}
          {state.error && <p role="alert">{state.error}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <p className="muted">
        下载时可以继续学习。安装前请保存正在编辑的内容；关闭软件不会自动安装。
      </p>
    </div>
  );
}
