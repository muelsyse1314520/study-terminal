const d = require("./review-data.cjs"),
  scheduler = require("./review-scheduler.cjs");
const { LearningStore } = require("./learning-store.cjs");
class ReviewStore {
  constructor(getLibrary, clock = d.clock) {
    this.getLibrary = getLibrary;
    this.clock = clock;
    this.learning = new LearningStore(getLibrary);
  }
  get db() {
    return this.getLibrary().db;
  }
  settings(patch) {
    const current = d.settings(this.db);
    if (patch === undefined) return current;
    if (
      !patch ||
      Object.keys(patch).some(
        (k) => !["dailyLimit", "newLimit", "autoWrong", "timezone"].includes(k),
      )
    )
      throw Error("复习设置无效");
    const next = { ...current, ...patch };
    if (!d.validSettings(next)) throw Error("每日限额或学习时区无效");
    this.db
      .prepare("UPDATE review_settings SET payload=? WHERE id=1")
      .run(d.json(next));
    return next;
  }
  card(id) {
    return d.readCard(this.db, id);
  }
  matches(doc, filter = {}) {
    const record = this.getLibrary().document(doc);
    return (
      (!filter.doc || filter.doc === doc) &&
      (!filter.course || filter.course === record.course)
    );
  }
  cards(filter = {}) {
    return this.db
      .prepare("SELECT id FROM review_cards ORDER BY due,id")
      .all()
      .map((r) => this.card(r.id))
      .filter(
        (c) =>
          this.matches(c.doc, filter) &&
          (!filter.available || !c.paused.length),
      );
  }
  enroll(id) {
    return d.transaction(this.db, () => {
      const item = this.learning.item(id);
      if (item.disabled) throw Error("条目已停用");
      let c = d.insertCard(this.db, item, "manual", this.clock());
      if (c.origin !== "manual" || c.paused.includes("corrected")) {
        c.origin = "manual";
        c.paused = c.paused.filter((p) => p !== "corrected");
        c = d.updateCard(this.db, c, this.clock());
      }
      return c;
    });
  }
  change(id, action, version, prompt) {
    return d.transaction(this.db, () => {
      let c = this.card(id);
      if (version !== c.version) throw Error("复习卡已更新");
      if (action === "pause") c.paused = [...new Set([...c.paused, "user"])];
      else if (action === "resume") {
        if (c.paused.includes("revision"))
          throw Error("内容已更新，请先采用新版");
        if (c.paused.includes("disabled")) throw Error("来源已停用");
        c.paused = c.paused.filter((x) => !["user", "corrected"].includes(x));
        c.origin = "manual";
      } else if (action === "adopt" || action === "restart") {
        const item = this.learning.item(c.item);
        if (item.disabled) throw Error("来源已停用");
        c = {
          ...c,
          revision: item.revision,
          snapshot: item,
          prompt: item.payload.title || item.payload.prompt,
          state: null,
          cycle: c.cycle + 1,
          due: this.clock(),
          reinforce: null,
          paused: c.paused.filter((p) => p === "user"),
          origin: "manual",
        };
      } else if (action === "prompt") {
        if (
          typeof prompt !== "string" ||
          !prompt.trim() ||
          prompt.length > 2000
        )
          throw Error("回忆提示无效");
        c.prompt = prompt.trim();
      } else throw Error("复习操作无效");
      return d.updateCard(this.db, c, this.clock());
    });
  }
  history(filter = {}) {
    return this.db
      .prepare("SELECT * FROM review_events ORDER BY created DESC,rowid DESC")
      .all()
      .filter((e) => this.matches(this.card(e.card).doc, filter))
      .map((e) => ({
        ...e,
        before: JSON.parse(e.before),
        after: JSON.parse(e.after),
        algorithm: JSON.parse(e.algorithm),
      }));
  }
  overview(filter = {}) {
    const now = this.clock(),
      opts = this.settings(),
      start = scheduler.startDay(now, opts.timezone),
      end = scheduler.nextDay(now, opts.timezone),
      all = this.cards({ ...filter, available: true });
    const events = this.history(filter),
      undone = new Set(events.filter((e) => e.reversed).map((e) => e.reversed));
    const today = events.filter(
      (e) =>
        e.kind === "rate" &&
        !undone.has(e.id) &&
        e.created >= start &&
        e.created < end,
    );
    return {
      settings: opts,
      dueCount: all.filter((c) => c.state && d.effectiveDue(c) <= now).length,
      newCount: all.filter((c) => !c.state && d.effectiveDue(c) <= now).length,
      laterCount: all.filter(
        (c) => d.effectiveDue(c) > now && d.effectiveDue(c) < end,
      ).length,
      completed: new Set(today.map((e) => e.card)).size,
      completedIds: [...new Set(today.map((e) => e.card))],
      newCompleted: new Set(
        today.filter((e) => !e.before.state).map((e) => e.card),
      ).size,
      activeSession:
        this.db
          .prepare("SELECT id FROM review_sessions WHERE status='active'")
          .get()?.id || null,
      questions: new (require("./questions-store.cjs").QuestionsStore)(
        this.getLibrary,
      ).list({ ...filter, status: "open" }).length,
      recent: events
        .filter((e) => e.kind === "rate" && !undone.has(e.id))
        .slice(0, 200)
        .reduce((a, e) => {
          const key = scheduler.dayKey(e.created, opts.timezone);
          a[key] = (a[key] || 0) + 1;
          return a;
        }, {}),
    };
  }
  wrong(filter = {}) {
    const groups = new Map();
    for (const a of this.db
      .prepare(
        "SELECT * FROM exercise_attempts WHERE graded=1 ORDER BY ordered DESC,rowid DESC",
      )
      .all()) {
      if (!this.matches(a.doc, filter)) continue;
      const key = a.item + ":" + a.revision;
      if (!groups.has(key))
        groups.set(key, {
          item: a.item,
          revision: a.revision,
          doc: a.doc,
          correct: !!a.correct,
          wrongCount: 0,
          wasWrong: false,
          latest: a,
          attempts: [],
        });
      const g = groups.get(key);
      g.attempts.push(a);
      g.wrongCount += a.correct === 0 ? 1 : 0;
      g.wasWrong ||= !!a.was_wrong;
    }
    return [...groups.values()]
      .filter((g) => g.wasWrong)
      .map((g) => {
        const item = this.learning.item(g.item),
          rev = this.learning
            .revisions(g.item)
            .find((r) => r.revision === g.revision);
        return {
          ...g,
          currentRevision: item.revision,
          currentDisabled: !!item.disabled,
          snapshot: { ...item, ...rev },
          card:
            this.db
              .prepare("SELECT id FROM review_cards WHERE item=?")
              .get(g.item)?.id || null,
        };
      });
  }
}
Object.assign(ReviewStore.prototype, require("./review-session.cjs").methods);
module.exports = { ReviewStore };
