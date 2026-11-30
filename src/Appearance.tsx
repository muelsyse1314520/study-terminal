import { useEffect, useRef, useState } from "react";
import type { Appearance, AppearancePatch } from "./workspace-types";
const initial: Appearance = {
  theme: "auto",
  scene: "desk",
  density: "comfortable",
  sidebar: true,
  background: "solid",
  color: "#e8eee7",
  strength: 35,
  blur: 0,
  position: "center",
  fontSize: 16,
  lineHeight: 1.8,
  contentWidth: 900,
  imageData: "",
  warning: "",
};
export function useAppearance(notify: (message: string) => void) {
  const [value, setValue] = useState(initial),
    [ready, setReady] = useState(false);
  const serial = useRef(Promise.resolve()),
    pending = useRef(0);
  useEffect(() => {
    let alive = true;
    window.study
      .appearanceGet()
      .then((p) => {
        if (alive) {
          setValue(p);
          setReady(true);
          if (p.warning) notify(p.warning);
        }
      })
      .catch((e) => notify(String(e)));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)"),
      root = document.documentElement;
    const theme = () => {
      root.dataset.theme =
        value.theme === "auto"
          ? media.matches
            ? "dark"
            : "light"
          : value.theme;
    };
    theme();
    media.addEventListener("change", theme);
    root.dataset.scene = value.scene;
    root.dataset.density = value.density;
    root.dataset.sidebar = String(value.sidebar);
    root.style.setProperty("--reading-size", value.fontSize + "px");
    root.style.setProperty("--reading-leading", String(value.lineHeight));
    root.style.setProperty("--reading-width", value.contentWidth + "px");
    return () => media.removeEventListener("change", theme);
  }, [value]);
  function action(task: () => Promise<Appearance | null>) {
    const seq = ++pending.current;
    serial.current = serial.current.then(async () => {
      try {
        const p = await task();
        if (p && seq === pending.current) setValue(p);
      } catch (e) {
        notify(String(e));
        if (seq === pending.current)
          try {
            setValue(await window.study.appearanceGet());
          } catch {}
      }
    });
    return serial.current;
  }
  function save(patch: AppearancePatch) {
    if (!ready) return;
    setValue((p) => ({ ...p, ...patch }));
    void action(() => window.study.appearanceSave(patch));
  }
  return {
    value,
    ready,
    save,
    importImage: () => action(() => window.study.appearanceImport()),
    reset: () => action(() => window.study.appearanceReset()),
  };
}
export type AppearanceControl = ReturnType<typeof useAppearance>;
export function WorkspaceCover({
  value,
  preview = false,
}: {
  value: Appearance;
  preview?: boolean;
}) {
  if (value.background === "solid" || (value.scene === "focus" && !preview))
    return null;
  if (value.background === "image" && !value.imageData) return null;
  const image =
    value.background === "image" && value.imageData
      ? `url("${value.imageData}")`
      : value.background === "gradient"
        ? "radial-gradient(ellipse at 8% 15%, #a6c2aa 0%, transparent 60%), radial-gradient(ellipse at 90% 75%, #c7b5df 0%, transparent 65%), linear-gradient(135deg, #ede7d9, #dfe9e4)"
        : undefined;
  return (
    <div className="workspace-cover" aria-hidden>
      <div
        style={{
          backgroundColor: value.color,
          backgroundImage: image,
          opacity: value.strength / 100,
          filter: `blur(${value.blur}px)`,
          backgroundPosition: value.position,
        }}
      />
    </div>
  );
}
export function AppearanceSettings({
  control,
}: {
  control: AppearanceControl;
}) {
  const { value: p, save } = control;
  return (
    <div className="settings-stack">
      <div>
        <h2>让学习空间更合你心意</h2>
        <p className="muted">外观自动保存在本机，切换场景保留当前学习内容。</p>
      </div>
      <div className="setting-grid">
        <label>
          场景
          <select
            aria-label="场景"
            value={p.scene}
            onChange={(e) =>
              save({ scene: e.target.value as Appearance["scene"] })
            }
          >
            <option value="desk">柔和书桌</option>
            <option value="work">紧凑工作台</option>
            <option value="focus">沉浸专注</option>
          </select>
        </label>
        <label>
          主题
          <select
            aria-label="主题"
            value={p.theme}
            onChange={(e) =>
              save({ theme: e.target.value as Appearance["theme"] })
            }
          >
            <option value="auto">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label>
          显示密度
          <select
            value={p.density}
            onChange={(e) =>
              save({ density: e.target.value as Appearance["density"] })
            }
          >
            <option value="comfortable">舒适</option>
            <option value="compact">紧凑</option>
          </select>
        </label>
      </div>
      <section className="settings-card">
        <h3>
          页面封面 <small className="muted">可选</small>
        </h3>
        <p className="muted">
          只显示在今日学习、资料库和复习中心顶部。阅读与专注时自动隐藏。
        </p>
        <label>
          页面封面
          <select
            aria-label="页面封面"
            value={p.background}
            onChange={(e) =>
              save({ background: e.target.value as Appearance["background"] })
            }
          >
            <option value="solid">不显示（默认）</option>
            <option value="gradient">柔和渐变</option>
            <option value="image">本地图片</option>
          </select>
        </label>
        {p.background !== "solid" && (
          <>
            <div className="cover-preview">
              <WorkspaceCover value={p} preview />
            </div>
            {p.background === "image" && (
              <>
                <button onClick={() => void control.importImage()}>
                  {p.imageData ? "更换封面图片" : "选择本地封面图片"}
                </button>
                <p className="muted">
                  PNG、JPG、WebP，最大 10 MB。图片保存在本机，关闭封面后仍保留。
                </p>
              </>
            )}
            <details className="cover-details">
              <summary>封面细节</summary>
              <div className="setting-grid">
                <label>
                  底色
                  <input
                    aria-label="封面底色"
                    type="color"
                    value={p.color}
                    onChange={(e) => save({ color: e.target.value })}
                  />
                </label>
                {p.background === "image" && (
                  <label>
                    图片位置
                    <select
                      value={p.position}
                      onChange={(e) =>
                        save({
                          position: e.target.value as Appearance["position"],
                        })
                      }
                    >
                      <option value="center">居中</option>
                      <option value="top">顶部</option>
                      <option value="bottom">底部</option>
                    </select>
                  </label>
                )}
              </div>
              <label>
                封面强度 · {p.strength}%
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={p.strength}
                  onChange={(e) => save({ strength: +e.target.value })}
                />
              </label>
              <label>
                封面模糊 · {p.blur}
                <input
                  type="range"
                  min="0"
                  max="30"
                  value={p.blur}
                  onChange={(e) => save({ blur: +e.target.value })}
                />
              </label>
            </details>
          </>
        )}
      </section>
      <section className="settings-card">
        <h3>文字阅读</h3>
        <label>
          正文字号 · {p.fontSize}px
          <input
            type="range"
            min="14"
            max="22"
            value={p.fontSize}
            onChange={(e) => save({ fontSize: +e.target.value })}
          />
        </label>
        <label>
          行距 · {p.lineHeight}
          <input
            type="range"
            min="1.4"
            max="2.2"
            step="0.1"
            value={p.lineHeight}
            onChange={(e) => save({ lineHeight: +e.target.value })}
          />
        </label>
        <label>
          正文宽度 · {p.contentWidth}px
          <input
            type="range"
            min="640"
            max="1200"
            step="20"
            value={p.contentWidth}
            onChange={(e) => save({ contentWidth: +e.target.value })}
          />
        </label>
        <p className="reading-sample">
          好的学习空间，让思路更清楚。笔记、问答与知识点使用这里的文字设置；PDF
          保留原稿颜色和排版。
        </p>
      </section>
      <button onClick={() => void control.reset()}>恢复默认外观</button>
    </div>
  );
}
