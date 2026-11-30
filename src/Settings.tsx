import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { useConfirmation } from "./Confirmation";
import { UpdateSettings } from "./UpdateSettings";
import { ModelSettings } from "./ModelSettings";
import { AppearanceSettings, type AppearanceControl } from "./Appearance";
import type { ReviewSettings } from "./review-types";
import type { WorkspaceInfo } from "./workspace-types";
import { reviewChanged } from "./StudyQuestions";
export type SettingsTab =
  | "appearance"
  | "ai"
  | "review"
  | "data"
  | "updates"
  | "shortcuts";
const tabs: { id: SettingsTab; label: string; icon: string }[] = [
  { id: "appearance", label: "外观与阅读", icon: "◐" },
  { id: "ai", label: "AI 服务", icon: "✧" },
  { id: "review", label: "学习与复习", icon: "◷" },
  { id: "data", label: "数据与备份", icon: "▣" },
  { id: "updates", label: "版本更新", icon: "↓" },
  { id: "shortcuts", label: "快捷键", icon: "⌘" },
];
export function Settings({
  close,
  appearance,
  initial = "appearance",
  archive,
  busy,
  message,
}: {
  close: () => void;
  appearance: AppearanceControl;
  initial?: SettingsTab;
  archive: (kind: "backup" | "restore") => Promise<void>;
  busy: boolean;
  message: string;
}) {
  const [tab, setTab] = useState(initial);
  return (
    <Modal title="设置" close={close} className="settings-dialog" busy={busy}>
      <div className="settings-layout">
        <nav aria-label="设置分类">
          {tabs.map((t) => (
            <button
              key={t.id}
              className={tab === t.id ? "chosen" : ""}
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => setTab(t.id)}
            >
              <span aria-hidden>{t.icon}</span>
              {t.label}
            </button>
          ))}
          <small>学习终端 · v0.5.5</small>
        </nav>
        <div className="settings-body">
          {message && (
            <p role="status" className="settings-feedback">
              {message}
            </p>
          )}
          <section hidden={tab !== "appearance"}>
            <AppearanceSettings control={appearance} />
          </section>
          <section hidden={tab !== "ai"}>
            <ModelSettings embedded close={close} />
          </section>
          <section hidden={tab !== "review"}>
            <ReviewPreferences />
          </section>
          <section hidden={tab !== "data"}>
            <DataSettings
              archive={archive}
              busy={busy}
              active={tab === "data"}
            />
          </section>
          <section hidden={tab !== "updates"}>
            <UpdateSettings active={tab === "updates"} />
          </section>
          <section hidden={tab !== "shortcuts"} className="settings-stack">
            <h2>少一点操作，多一点专注</h2>
            <dl className="shortcut-list">
              <dt>搜索全部内容与快捷操作</dt>
              <dd>
                <kbd>Ctrl</kbd> + <kbd>K</kbd>
              </dd>
              <dt>关闭弹层／取消原文定位</dt>
              <dd>
                <kbd>Esc</kbd>
              </dd>
              <dt>切换控件</dt>
              <dd>
                <kbd>Tab</kbd> / <kbd>Shift + Tab</kbd>
              </dd>
              <dt>调整分隔栏</dt>
              <dd>聚焦后使用方向键</dd>
            </dl>
            <p className="muted">
              专注模式的退出按钮始终位于右上方。阅读区仍可拖动分隔栏调整宽度。
            </p>
          </section>
        </div>
      </div>
    </Modal>
  );
}
function ReviewPreferences() {
  const [value, setValue] = useState<ReviewSettings | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    window.study
      .reviewSettings()
      .then(setValue)
      .catch((e) => setMessage(String(e)));
  }, []);
  return (
    <form
      className="settings-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value) return;
        setBusy(true);
        try {
          setValue(await window.study.reviewSettings(value));
          reviewChanged();
          setMessage("复习设置已保存");
        } catch (e) {
          setMessage(String(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>安排适合自己的节奏</h2>
      {value && (
        <>
          <div className="setting-grid">
            <label>
              每日建议量
              <input
                type="number"
                aria-label="每日建议量"
                min="1"
                max="500"
                value={value.dailyLimit}
                onChange={(e) =>
                  setValue({ ...value, dailyLimit: +e.target.value })
                }
              />
            </label>
            <label>
              每日新卡上限
              <input
                type="number"
                aria-label="每日新卡上限"
                min="0"
                max={value.dailyLimit}
                value={value.newLimit}
                onChange={(e) =>
                  setValue({ ...value, newLimit: +e.target.value })
                }
              />
            </label>
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={value.autoWrong}
              onChange={(e) =>
                setValue({ ...value, autoWrong: e.target.checked })
              }
            />
            新错题自动加入复习
          </label>
          <label>
            学习时区
            <input
              aria-label="学习时区"
              value={value.timezone}
              onChange={(e) => setValue({ ...value, timezone: e.target.value })}
            />
          </label>
          <p className="muted">
            日程在本机计算。限额适用于全部课程；改变时区不改动已保存的到期时刻。
          </p>
          <button className="primary" disabled={busy}>
            保存设置
          </button>
        </>
      )}
      <p role="status">{message}</p>
    </form>
  );
}
function DataSettings({
  archive,
  busy,
  active,
}: {
  archive: (kind: "backup" | "restore") => Promise<void>;
  busy: boolean;
  active: boolean;
}) {
  const confirm = useConfirmation();
  const [info, setInfo] = useState<WorkspaceInfo | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    if (active && !busy)
      window.study
        .workspaceInfo()
        .then(setInfo)
        .catch((e) => setError(String(e)));
  }, [busy, active]);
  return (
    <div className="settings-stack">
      <h2>资料始终在你手中</h2>
      <p>课件、笔记、问答、知识点、练习与复习记录均保存在本机。</p>
      <section className="settings-card">
        <h3>资料库</h3>
        {info && (
          <>
            <p>
              {info.documents} 份课件 · 主数据库{" "}
              {(info.bytes / 1024 / 1024).toFixed(1)} MB
            </p>
            <code className="storage-path">{info.directory}</code>
            <p>
              最近导出备份：
              {info.lastBackup
                ? new Date(info.lastBackup).toLocaleString("zh-CN")
                : "尚未记录"}
            </p>
          </>
        )}
      </section>
      <section className="settings-card">
        <h3>备份与恢复</h3>
        <p className="muted">
          备份包含学习内容、进度、标签、收藏和保存的筛选。不包含 API
          密钥、本机外观和背景图片。
        </p>
        <div className="learning-actions">
          <button disabled={busy} onClick={() => void archive("backup")}>
            导出资料库备份
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              if (
                await confirm({
                  title: "从备份恢复",
                  message: "选择备份文件，恢复其中的学习资料？",
                  detail: "将打开一份恢复后的资料库，当前资料库仍保留在本机。",
                  confirmLabel: "选择备份文件",
                })
              )
                void archive("restore");
            }}
          >
            从备份恢复
          </button>
        </div>
        <p className="muted">
          V5 备份需要 v0.5.0 或更新版本；升级前的资料库快照会自动保留。
        </p>
      </section>
      {busy && <p role="status">正在处理资料库，请稍候…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
