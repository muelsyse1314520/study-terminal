import { useEffect, useState } from "react";
import type { WorkspaceDoc, LibraryFilter, SavedView } from "./workspace-types";
import { Modal } from "./Modal";
import { DeleteContentButton } from "./DeleteContent";
import { useConfirmation } from "./Confirmation";
export const emptyFilter: LibraryFilter = {
  course: "",
  tag: "",
  favorite: false,
  query: "",
  sort: "recent",
};
export function LibraryView({
  docs,
  filter,
  setFilter,
  views,
  reloadViews,
  open,
  importFile,
  changed,
  notify,
  busy,
}: {
  docs: WorkspaceDoc[];
  filter: LibraryFilter;
  setFilter: (f: LibraryFilter) => void;
  views: SavedView[];
  reloadViews: () => Promise<void>;
  open: (id: string) => void;
  importFile: () => void;
  changed: () => Promise<void>;
  notify: (s: string) => void;
  busy: boolean;
}) {
  const confirm = useConfirmation();
  const [selected, setSelected] = useState<string[]>([]),
    [organizing, setOrganizing] = useState(false),
    [saving, setSaving] = useState(false),
    [name, setName] = useState(""),
    [course, setCourse] = useState(""),
    [add, setAdd] = useState(""),
    [remove, setRemove] = useState(""),
    [favorite, setFavorite] = useState("keep"),
    [working, setWorking] = useState(false),
    [error, setError] = useState("");
  const visible = docs
    .filter(
      (d) =>
        (!filter.course || d.course === filter.course) &&
        (!filter.tag || d.tags.includes(filter.tag)) &&
        (!filter.favorite || d.favorite) &&
        (!filter.query ||
          (d.name + " " + d.tags.join(" "))
            .toLowerCase()
            .includes(filter.query.toLowerCase())),
    )
    .sort((a, b) =>
      filter.sort === "name"
        ? a.name.localeCompare(b.name, "zh-CN")
        : filter.sort === "created"
          ? b.created.localeCompare(a.created)
          : b.lastRead - a.lastRead || b.created.localeCompare(a.created),
    );
  const tags = [...new Set(docs.flatMap((d) => d.tags))].sort(),
    courses = [...new Set(docs.map((d) => d.course))].sort(),
    recent = docs.find(
      (d) => d.lastRead > 0 && (!filter.course || d.course === filter.course),
    );
  useEffect(
    () => setSelected([]),
    [filter.course, filter.tag, filter.query, filter.favorite],
  );
  const patch = (p: Partial<LibraryFilter>) => setFilter({ ...filter, ...p });
  async function run(fn: () => Promise<void>) {
    setWorking(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
      notify(String(e));
    } finally {
      setWorking(false);
    }
  }
  return (
    <main className="library-main">
      <header className="heading">
        <div>
          <small>{filter.course ? "课程工作区" : "把知识放在顺手的地方"}</small>
          <h1>{filter.course || "全部资料"}</h1>
          <p className="muted">
            {filter.course
              ? `${visible.length} 份资料 · 阅读、理解、练习与回顾`
              : "你的课件与学习成果，从这里连接起来。"}
          </p>
        </div>
        <button className="primary" disabled={busy} onClick={importFile}>
          ＋ 导入课件
        </button>
      </header>
      {recent && !filter.query && !filter.tag && !filter.favorite && (
        <section className="recent">
          <span className="recent-symbol" aria-hidden>
            ▤
          </span>
          <div>
            <small>继续上次阅读</small>
            <h2>{recent.name.replace(/\.[^.]+$/, "")}</h2>
            <p>
              {recent.course} · 第 {recent.page} / {recent.pages} 页
            </p>
          </div>
          <button onClick={() => open(recent.id)}>继续阅读 →</button>
        </section>
      )}
      <div className="library-filterbar">
        <input
          aria-label="搜索课件"
          placeholder="搜索文件名或标签"
          value={filter.query}
          onChange={(e) => patch({ query: e.target.value })}
        />
        <select
          aria-label="标签筛选"
          value={filter.tag}
          onChange={(e) => patch({ tag: e.target.value })}
        >
          <option value="">所有标签</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <label className="check-row">
          <input
            type="checkbox"
            checked={filter.favorite}
            onChange={(e) => patch({ favorite: e.target.checked })}
          />
          仅收藏
        </label>
        <select
          aria-label="资料排序"
          value={filter.sort}
          onChange={(e) =>
            patch({ sort: e.target.value as LibraryFilter["sort"] })
          }
        >
          <option value="recent">最近阅读</option>
          <option value="created">最近导入</option>
          <option value="name">名称</option>
        </select>
        <button
          onClick={() => {
            setName("");
            setSaving(true);
          }}
        >
          保存筛选
        </button>
        <button onClick={() => setFilter(emptyFilter)}>重置</button>
      </div>
      {views.length > 0 && (
        <div className="saved-view-list" aria-label="保存的筛选">
          {views.map((v) => (
            <span key={v.id}>
              <button onClick={() => setFilter(v.filter)}>{v.name}</button>
              <button
                aria-label={"删除筛选 " + v.name}
                onClick={async () => {
                  if (
                    await confirm({
                      title: "删除保存的筛选",
                      message: "删除这个筛选条件？",
                      names: [v.name],
                      detail: "已导入的资料和学习内容会保留。",
                      confirmLabel: "删除筛选",
                      danger: true,
                    })
                  )
                    void run(async () => {
                      await window.study.workspaceViewRemove(v.id);
                      await reloadViews();
                    });
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="selection-bar">
        <label className="check-row">
          <input
            type="checkbox"
            aria-label="选择当前筛选的全部资料"
            checked={
              visible.length > 0 &&
              visible.every((d) => selected.includes(d.id))
            }
            onChange={(e) =>
              setSelected(e.target.checked ? visible.map((d) => d.id) : [])
            }
          />{" "}
          {selected.length
            ? `已选 ${selected.length} 份`
            : `${visible.length} 份资料`}
        </label>
        {selected.length > 0 && (
          <>
            <button
              disabled={working}
              onClick={() => {
                setCourse("");
                setAdd("");
                setRemove("");
                setFavorite("keep");
                setError("");
                setOrganizing(true);
              }}
            >
              整理所选
            </button>
            <button onClick={() => setSelected([])}>取消选择</button>
            <DeleteContentButton
              kind="documents"
              ids={selected}
              label="删除所选资料"
              names={docs
                .filter((d) => selected.includes(d.id))
                .map((d) => d.name)}
              disabled={working || busy}
              done={async () => {
                setSelected([]);
                await changed();
              }}
            />
          </>
        )}
      </div>
      {!visible.length ? (
        <section className="empty-library">
          <span className="recent-symbol" aria-hidden>
            ▤
          </span>
          <h2>{docs.length ? "没有匹配的课件" : "导入第一份课件"}</h2>
          <p>
            {docs.length
              ? "调整课程或筛选条件后再试。"
              : "支持 PDF 与 PowerPoint，导入后即可离线阅读与批注。"}
          </p>
          {!docs.length && <button onClick={importFile}>选择本地文件</button>}
        </section>
      ) : (
        <div className="doc-list">
          {visible.map((d) => (
            <article className="document-row" key={d.id}>
              <input
                type="checkbox"
                aria-label={"选择 " + d.name}
                checked={selected.includes(d.id)}
                onChange={(e) =>
                  setSelected((s) =>
                    e.target.checked
                      ? [...s, d.id]
                      : s.filter((id) => id !== d.id),
                  )
                }
              />
              <button className="doc" onClick={() => open(d.id)}>
                <span className="file-type">
                  {d.name.toLowerCase().endsWith("pptx") ? "PPTX" : "PDF"}
                </span>
                <span className="document-title">
                  <strong>{d.name.replace(/\.[^.]+$/, "")}</strong>
                  <span className="muted">
                    {d.course} · {d.pages} 页
                    {d.lastRead > 0
                      ? " · 最近 " +
                        new Date(d.lastRead).toLocaleDateString("zh-CN")
                      : " · 尚未阅读"}
                  </span>
                  <span className="tag-list">
                    {d.tags.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </span>
                </span>
                <span className="doc-page">第 {d.page} 页 ›</span>
              </button>
              <button
                className={
                  "favorite-button " + (d.favorite ? "is-favorite" : "")
                }
                aria-label={(d.favorite ? "取消收藏 " : "收藏 ") + d.name}
                aria-pressed={d.favorite}
                disabled={working}
                onClick={() =>
                  void run(async () => {
                    await window.study.workspaceOrganize([d.id], {
                      favorite: !d.favorite,
                    });
                    await changed();
                  })
                }
              >
                {d.favorite ? "★" : "☆"}
              </button>
              <DeleteContentButton
                kind="documents"
                ids={[d.id]}
                ariaLabel={"删除 " + d.name}
                names={[d.name]}
                disabled={working || busy}
                done={async () => {
                  setSelected((s) => s.filter((id) => id !== d.id));
                  await changed();
                }}
              />
            </article>
          ))}
        </div>
      )}
      {organizing && (
        <Modal
          title="整理资料"
          close={() => setOrganizing(false)}
          busy={working}
        >
          <form
            className="settings-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const split = (s: string) =>
                  s
                    .split(/[,，\n]/)
                    .map((t) => t.trim())
                    .filter(Boolean);
                await window.study.workspaceOrganize(selected, {
                  ...(course.trim() ? { course: course.trim() } : {}),
                  ...(favorite === "keep"
                    ? {}
                    : { favorite: favorite === "yes" }),
                  addTags: split(add),
                  removeTags: split(remove),
                });
                await changed();
                setOrganizing(false);
                setSelected([]);
              });
            }}
          >
            <p>
              对所选 {selected.length}{" "}
              份资料统一整理，已有笔记与学习进度会保留。
            </p>
            <label>
              移动到课程
              <input
                aria-label="移动到课程"
                list="organize-courses"
                maxLength={120}
                value={course}
                onChange={(e) => setCourse(e.target.value)}
                placeholder="留空保持原课程"
              />
            </label>
            <datalist id="organize-courses">
              {courses.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </datalist>
            <label>
              添加标签
              <input
                aria-label="添加标签"
                value={add}
                onChange={(e) => setAdd(e.target.value)}
                placeholder="多个标签用逗号分隔"
              />
            </label>
            <label>
              移除标签
              <input
                aria-label="移除标签"
                value={remove}
                onChange={(e) => setRemove(e.target.value)}
              />
            </label>
            <label>
              收藏
              <select
                value={favorite}
                onChange={(e) => setFavorite(e.target.value)}
              >
                <option value="keep">保持不变</option>
                <option value="yes">全部收藏</option>
                <option value="no">取消收藏</option>
              </select>
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={working}>
              应用整理
            </button>
          </form>
        </Modal>
      )}
      {saving && (
        <Modal title="保存筛选" close={() => setSaving(false)} busy={working}>
          <form
            className="settings-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await window.study.workspaceViewSave({ name, filter });
                await reloadViews();
                setSaving(false);
              });
            }}
          >
            <label>
              筛选名称
              <input
                aria-label="筛选名称"
                required
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <p>保存当前课程、标签、收藏、关键词与排序。</p>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={working}>
              保存此筛选
            </button>
          </form>
        </Modal>
      )}
    </main>
  );
}
