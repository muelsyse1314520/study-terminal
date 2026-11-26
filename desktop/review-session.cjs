const { randomUUID } = require("node:crypto");
const d = require("./review-data.cjs"),
  scheduler = require("./review-scheduler.cjs");
const { observe } = require("./exercise-attempts.cjs");
const blank = () => ({
  value: "",
  submitted: false,
  graded: false,
  correct: null,
  revealed: false,
});
function write(store, p) {
  p.status =
    p.status === "ended"
      ? "ended"
      : p.cards.every(
            (c) => p.answers[c.id]?.rating || p.answers[c.id]?.skipped,
          )
        ? "complete"
        : "active";
  store.db
    .prepare(
      "UPDATE review_sessions SET cards=?,answers=?,status=?,current=?,updated=? WHERE id=?",
    )
    .run(
      d.json(p.cards),
      d.json(p.answers),
      p.status,
      p.current,
      store.clock(),
      p.id,
    );
  return store.session(p.id);
}
function editing(store, id, cardId) {
  const p = store.session(id),
    entry = p.cards.find((c) => c.id === cardId);
  if (!entry || p.status === "ended") throw Error("复习会话或卡片无效");
  const c = store.card(cardId);
  d.assertActive(c, entry.version);
  if (p.answers[cardId]?.rating || p.answers[cardId]?.skipped)
    throw Error("本卡已经完成");
  return { p, c, entry, a: p.answers[cardId] || blank() };
}
function observeSession(store, p) {
  for (const c of p.cards)
    if (c.kind === "exercise")
      observe(
        store.db,
        "review",
        p.id,
        c.snapshot,
        p.answers[c.id],
        store.clock(),
      );
}
const methods = {
  session(id) {
    const row = this.db
      .prepare("SELECT * FROM review_sessions WHERE id=?")
      .get(id);
    if (!row) throw Error("复习会话不存在");
    return {
      ...row,
      scope: JSON.parse(row.scope),
      cards: JSON.parse(row.cards),
      answers: JSON.parse(row.answers),
    };
  },
  start(filter = {}) {
    if (
      !filter ||
      typeof filter !== "object" ||
      Array.isArray(filter) ||
      Object.keys(filter).some((k) => !["doc", "course", "extra"].includes(k))
    )
      throw Error("复习范围无效");
    if (filter.extra !== undefined && typeof filter.extra !== "boolean")
      throw Error("复习范围无效");
    return d.transaction(this.db, () => {
      const active = this.db
        .prepare("SELECT id FROM review_sessions WHERE status='active'")
        .get();
      if (active) return this.session(active.id);
      const now = this.clock(),
        stats = this.overview(),
        opts = stats.settings;
      const remaining = filter.extra
        ? opts.dailyLimit
        : Math.max(0, opts.dailyLimit - stats.completed);
      const newRemaining = filter.extra
        ? opts.newLimit
        : Math.max(0, opts.newLimit - stats.newCompleted);
      const due = this.cards({ ...filter, available: true }).filter(
        (c) => d.effectiveDue(c) <= now,
      );
      const short = due.filter(
          (c) => c.state && [1, 3].includes(c.state.state),
        ),
        regular = due.filter((c) => c.state && ![1, 3].includes(c.state.state)),
        fresh = due.filter((c) => !c.state);
      const sort = (a, b) =>
        d.effectiveDue(a).localeCompare(d.effectiveDue(b)) ||
        a.id.localeCompare(b.id);
      const repeats = short
        .filter((c) => stats.completedIds.includes(c.id))
        .sort(sort);
      const candidates = [
        ...short.filter((c) => !stats.completedIds.includes(c.id)).sort(sort),
        ...regular.sort(sort),
      ];
      const scheduled = candidates.slice(0, remaining),
        cards = [...repeats, ...scheduled];
      cards.push(
        ...fresh
          .sort(sort)
          .slice(
            0,
            Math.min(newRemaining, Math.max(0, remaining - scheduled.length)),
          ),
      );
      if (!cards.length)
        throw Error(
          due.length
            ? "今日建议量已完成，可选择继续复习"
            : "现在没有到期内容，可先加入知识点或练习题",
        );
      const id = randomUUID();
      this.db
        .prepare("INSERT INTO review_sessions VALUES (?,?,?,?,?,?,?,?)")
        .run(id, d.json(filter), d.json(cards), "{}", "active", 0, now, now);
      return this.session(id);
    });
  },
  answer(id, cardId, value, submit) {
    return d.transaction(this.db, () => {
      const { p, c, a } = editing(this, id, cardId),
        q = c.snapshot.payload;
      if (
        c.kind !== "exercise" ||
        typeof value !== "string" ||
        value.length > 12000 ||
        typeof submit !== "boolean"
      )
        throw Error("复习作答无效");
      if (a.submitted) {
        if (value === a.value) return p;
        throw Error("已提交的作答不能修改");
      }
      if (
        q.type === "single" &&
        value !== "" &&
        (!/^\d$/.test(value) || Number(value) >= q.options.length)
      )
        throw Error("选项无效");
      if (q.type === "boolean" && !["", "true", "false"].includes(value))
        throw Error("判断答案无效");
      if (submit && !value.trim()) throw Error("请先填写答案");
      p.answers[cardId] = {
        ...a,
        value,
        submitted: submit,
        submittedAt: submit ? this.clock() : undefined,
        graded: submit && q.type !== "short",
        correct: submit && q.type !== "short" ? value === q.answer : null,
        revealed: a.revealed || submit,
      };
      observeSession(this, p);
      return write(this, p);
    });
  },
  reveal(id, cardId) {
    return d.transaction(this.db, () => {
      const { p, c, a } = editing(this, id, cardId);
      p.answers[cardId] = {
        ...a,
        revealed: true,
        assisted: a.assisted || (c.kind === "exercise" && !a.submitted),
      };
      return write(this, p);
    });
  },
  position(id, index) {
    const p = this.session(id);
    if (!Number.isInteger(index) || index < 0 || index >= p.cards.length)
      throw Error("复习位置无效");
    p.current = index;
    return write(this, p);
  },
  skip(id, cardId) {
    return d.transaction(this.db, () => {
      const p = this.session(id);
      if (p.status === "ended" || !p.cards.some((c) => c.id === cardId))
        throw Error("复习卡无效");
      if (p.answers[cardId]?.rating) throw Error("本卡已完成");
      p.answers[cardId] = { ...(p.answers[cardId] || blank()), skipped: true };
      p.current = Math.min(p.current + 1, p.cards.length - 1);
      return write(this, p);
    });
  },
  end(id) {
    const p = this.session(id);
    p.status = "ended";
    return write(this, p);
  },
  async preview(id, cardId) {
    const { c } = editing(this, id, cardId),
      now = this.clock(),
      state = c.state || (await scheduler.newCard(now, c.id));
    const result = {};
    for (const grade of [1, 2, 3, 4])
      result[grade] = (await scheduler.review(state, grade, now)).card.dueAt;
    return result;
  },
  async rate(id, cardId, rating, operation, version) {
    if (
      typeof operation !== "string" ||
      !operation.trim() ||
      operation.length > 100
    )
      throw Error("复习操作编号无效");
    const existing = this.db
      .prepare("SELECT * FROM review_events WHERE operation=?")
      .get(operation);
    if (existing) {
      if (
        existing.session !== id ||
        existing.card !== cardId ||
        existing.rating !== rating ||
        existing.kind !== "rate"
      )
        throw Error("重复操作编号不匹配");
      return this.session(id);
    }
    const { c, a } = editing(this, id, cardId);
    d.assertActive(c, version);
    if (!a.revealed) throw Error("请先回忆并查看答案");
    if (c.kind === "exercise" && !a.assisted && !a.graded)
      throw Error("请先完成判分");
    if (
      c.kind === "exercise" &&
      (a.assisted || a.correct === false) &&
      rating !== 1
    )
      throw Error("未独立答对，请选择忘记");
    const now = this.clock(),
      state = c.state || (await scheduler.newCard(now, cardId)),
      scheduled = await scheduler.review(state, rating, now);
    return d.transaction(this.db, () => {
      const duplicate = this.db
        .prepare("SELECT id FROM review_events WHERE operation=?")
        .get(operation);
      if (duplicate) return this.session(id);
      const { p, c: current, a: answer } = editing(this, id, cardId);
      d.assertActive(current, version);
      if (JSON.stringify(answer) !== JSON.stringify(a))
        throw Error("作答已更新，请重新提交记忆反馈");
      const next = d.updateCard(
          this.db,
          {
            ...current,
            state: scheduled.card,
            due: scheduled.card.dueAt,
            reinforce: null,
          },
          now,
        ),
        event = randomUUID();
      this.db
        .prepare("INSERT INTO review_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(
          event,
          operation,
          cardId,
          id,
          "rate",
          rating,
          d.json(current),
          d.json(next),
          d.json(scheduled.algorithm),
          null,
          d.json(answer),
          now,
        );
      p.answers[cardId] = { ...answer, rating, event };
      p.current = Math.min(p.current + 1, p.cards.length - 1);
      return write(this, p);
    });
  },
  undo(id) {
    return d.transaction(this.db, () => {
      const p = this.session(id);
      if (p.status === "ended") throw Error("会话已结束，不能撤销");
      const event = this.db
        .prepare(
          "SELECT e.* FROM review_events e WHERE session=? AND kind='rate' AND NOT EXISTS(SELECT 1 FROM review_events u WHERE u.reversed=e.id) ORDER BY e.rowid DESC LIMIT 1",
        )
        .get(id);
      if (!event) throw Error("没有可以撤销的反馈");
      const c = this.card(event.card),
        after = JSON.parse(event.after);
      if (c.version !== after.version || c.cycle !== after.cycle)
        throw Error("该卡已发生更新，不能撤销旧反馈");
      d.assertActive(c);
      if (
        this.db
          .prepare(
            "SELECT id FROM review_sessions WHERE status='active' AND id<>?",
          )
          .get(id)
      )
        throw Error("请先结束当前复习再撤销");
      const restored = d.updateCard(
        this.db,
        { ...JSON.parse(event.before), id: c.id },
        this.clock(),
      );
      this.db
        .prepare("INSERT INTO review_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(
          randomUUID(),
          randomUUID(),
          c.id,
          id,
          "undo",
          null,
          d.json(c),
          d.json(restored),
          "{}",
          event.id,
          d.json(p.answers[c.id]),
          this.clock(),
        );
      const a = p.answers[c.id];
      delete a.rating;
      delete a.event;
      p.cards = p.cards.map((x) => (x.id === c.id ? restored : x));
      p.current = p.cards.findIndex((x) => x.id === c.id);
      p.status = "active";
      return write(this, p);
    });
  },
  override(id, cardId, correct) {
    const p = this.session(id),
      c = p.cards.find((c) => c.id === cardId),
      a = p.answers[cardId];
    if (
      !c ||
      c.kind !== "exercise" ||
      c.snapshot.payload.type !== "short" ||
      !a?.submitted ||
      typeof correct !== "boolean"
    )
      throw Error("请先提交简答答案");
    a.graded = true;
    a.correct = correct;
    a.assessment = {
      ...a.assessment,
      status: a.assessment?.status === "complete" ? "complete" : "manual",
      model: a.assessment?.model || "",
      override: correct,
      overriddenAt: this.clock(),
    };
    p.answers[cardId] = a;
    return d.transaction(this.db, () => {
      observeSession(this, p);
      return write(this, p);
    });
  },
  assessmentStore() {
    const store = this;
    return {
      practice(id) {
        const p = store.session(id);
        return {
          ...p,
          questions: p.cards
            .filter((c) => c.kind === "exercise")
            .map((c) => ({ ...c.snapshot, id: c.id })),
          answers: p.answers,
        };
      },
      savePractice(p) {
        return d.transaction(store.db, () => {
          const current = store.session(p.id);
          if (current.status === "ended") throw Error("复习会话已结束");
          current.answers = p.answers;
          observeSession(store, current);
          write(store, current);
          return this.practice(p.id);
        });
      },
    };
  },
};
function recoverReview(db) {
  for (const p of db.prepare("SELECT id,answers FROM review_sessions").all()) {
    const answers = JSON.parse(p.answers);
    let dirty = false;
    for (const a of Object.values(answers))
      if (a.assessment?.status === "pending") {
        a.assessment = {
          ...a.assessment,
          status: "failed",
          error: "上次评分中断，可以重试或手动判分",
        };
        dirty = true;
      }
    if (dirty)
      db.prepare("UPDATE review_sessions SET answers=? WHERE id=?").run(
        d.json(answers),
        p.id,
      );
  }
}
module.exports = { methods, recoverReview };
