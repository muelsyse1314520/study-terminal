const d = require("./review-data.cjs"),
  scheduler = require("./review-scheduler.cjs");
const { LearningStore } = require("./learning-store.cjs");
async function validateReviewBackup(library) {
  const db = library.db,
    learning = new LearningStore(() => library),
    { validAnchor } = require("./library.cjs");
  const fail = () => {
    throw Error("备份中的复习进度、算法状态或疑问来源无效");
  };
  const str = (v, max) => typeof v === "string" && v.length <= max;
  const integer = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const config = (await scheduler.initialize()).config;
  for (const row of db.prepare("SELECT * FROM review_settings").all())
    if (row.id !== 1 || !d.validSettings(JSON.parse(row.payload))) fail();
  function snapshot(q) {
    if (!q || !str(q.id, 100) || !str(q.doc, 100) || !integer(q.revision, 1))
      fail();
    const item = learning.item(q.id),
      rev = learning.revisions(q.id).find((r) => r.revision === q.revision);
    if (
      !rev ||
      q.kind !== item.kind ||
      q.doc !== item.doc ||
      !same(q.payload, rev.payload) ||
      !same(q.sources, rev.sources) ||
      !same(q.webSources || [], rev.webSources || [])
    )
      fail();
  }
  function card(c) {
    if (
      !c ||
      !str(c.id, 100) ||
      !c.id ||
      !integer(c.cycle, 1) ||
      !integer(c.version, 1) ||
      !integer(c.revision, 1) ||
      !scheduler.validTime(c.due) ||
      !scheduler.validTime(c.created) ||
      !scheduler.validTime(c.updated) ||
      !str(c.prompt, 20000) ||
      !["manual", "auto"].includes(c.origin)
    )
      fail();
    if (c.reinforce !== null && !scheduler.validTime(c.reinforce)) fail();
    if (
      !Array.isArray(c.paused) ||
      new Set(c.paused).size !== c.paused.length ||
      c.paused.some(
        (p) => !["user", "disabled", "revision", "corrected"].includes(p),
      )
    )
      fail();
    snapshot(c.snapshot);
    if (
      c.item !== c.snapshot.id ||
      c.doc !== c.snapshot.doc ||
      c.revision !== c.snapshot.revision
    )
      fail();
    if (
      c.state !== null &&
      (!scheduler.validState(c.state) ||
        c.state.cardId !== c.id ||
        c.state.dueAt !== c.due)
    )
      fail();
  }
  const cards = new Map();
  for (const row of db.prepare("SELECT * FROM review_cards").all()) {
    const c = d.cardRow(row);
    card(c);
    cards.set(c.id, c);
  }
  const sessions = new Map();
  for (const row of db.prepare("SELECT * FROM review_sessions").all()) {
    const p = {
      ...row,
      cards: JSON.parse(row.cards),
      answers: JSON.parse(row.answers),
      scope: JSON.parse(row.scope),
    };
    if (
      !["active", "complete", "ended"].includes(p.status) ||
      !Array.isArray(p.cards) ||
      !p.cards.length ||
      p.cards.length > 10000 ||
      new Set(p.cards.map((c) => c.id)).size !== p.cards.length ||
      !integer(p.current) ||
      p.current >= p.cards.length ||
      !scheduler.validTime(p.created) ||
      !scheduler.validTime(p.updated) ||
      !p.answers ||
      typeof p.answers !== "object" ||
      Array.isArray(p.answers)
    )
      fail();
    for (const c of p.cards) {
      card(c);
      if (!cards.has(c.id)) fail();
    }
    for (const [id, a] of Object.entries(p.answers)) {
      const c = p.cards.find((c) => c.id === id);
      if (
        !c ||
        !a ||
        !str(a.value, 12000) ||
        typeof a.submitted !== "boolean" ||
        typeof a.graded !== "boolean" ||
        typeof a.revealed !== "boolean"
      )
        fail();
      if (a.submittedAt !== undefined && !scheduler.validTime(a.submittedAt))
        fail();
      if (
        a.graded &&
        (!a.submitted || !a.value.trim() || typeof a.correct !== "boolean")
      )
        fail();
      if (!a.graded && a.correct !== null) fail();
      if (
        (a.assisted !== undefined && typeof a.assisted !== "boolean") ||
        (a.skipped !== undefined && typeof a.skipped !== "boolean")
      )
        fail();
      if (
        a.rating !== undefined &&
        (![1, 2, 3, 4].includes(a.rating) || !a.revealed || !str(a.event, 100))
      )
        fail();
      if (c.kind === "exercise") {
        const q = c.snapshot.payload;
        if (!require("./assessment.cjs").validAssessment(a, q.type)) fail();
        if (
          q.type === "single" &&
          a.value !== "" &&
          (!/^\d$/.test(a.value) || Number(a.value) >= q.options.length)
        )
          fail();
        if (q.type === "boolean" && !["", "true", "false"].includes(a.value))
          fail();
        if (
          a.graded &&
          q.type !== "short" &&
          a.correct !== (a.value === q.answer)
        )
          fail();
        if (a.rating !== undefined && !a.assisted && !a.graded) fail();
      }
    }
    const complete = p.cards.every(
      (c) => p.answers[c.id]?.rating || p.answers[c.id]?.skipped,
    );
    if (p.status !== "ended" && (p.status === "complete") !== complete) fail();
    sessions.set(p.id, p);
  }
  const events = new Map();
  for (const e of db
    .prepare("SELECT * FROM review_events ORDER BY rowid")
    .all()) {
    const before = JSON.parse(e.before),
      after = JSON.parse(e.after),
      algorithm = JSON.parse(e.algorithm),
      answer = JSON.parse(e.answer);
    card(before);
    card(after);
    if (
      !cards.has(e.card) ||
      !sessions.get(e.session)?.cards.some((c) => c.id === e.card) ||
      before.id !== e.card ||
      after.id !== e.card ||
      after.version !== before.version + 1 ||
      !scheduler.validTime(e.created) ||
      !str(e.operation, 100)
    )
      fail();
    if (e.kind === "rate") {
      if (
        ![1, 2, 3, 4].includes(e.rating) ||
        e.reversed !== null ||
        algorithm.package !== "ts-fsrs@6.0.1" ||
        algorithm.model !== "FSRS-7" ||
        !same(algorithm.config, config) ||
        after.state?.lastReviewAt !== e.created ||
        !answer?.revealed
      )
        fail();
      if (
        before.snapshot.kind === "exercise" &&
        ((!answer.assisted && !answer.graded) ||
          ((answer.assisted || answer.correct === false) && e.rating !== 1))
      )
        fail();
    } else if (e.kind === "undo") {
      const prev = events.get(e.reversed);
      if (
        !prev ||
        prev.kind !== "rate" ||
        prev.card !== e.card ||
        prev.session !== e.session ||
        e.rating !== null ||
        [...events.values()].some((x) => x.reversed === e.reversed)
      )
        fail();
    } else fail();
    events.set(e.id, e);
  }
  for (const p of sessions.values())
    for (const [id, a] of Object.entries(p.answers))
      if (a.rating) {
        const e = events.get(a.event);
        if (
          !e ||
          e.session !== p.id ||
          e.card !== id ||
          e.rating !== a.rating ||
          [...events.values()].some((x) => x.reversed === e.id)
        )
          fail();
      }
  for (const a of db.prepare("SELECT * FROM exercise_attempts").all()) {
    if (
      !["practice", "review"].includes(a.origin) ||
      ![0, 1].includes(a.graded) ||
      ![0, 1].includes(a.legacy) ||
      ![0, 1].includes(a.was_wrong) ||
      (a.at !== null && !scheduler.validTime(a.at)) ||
      !Number.isFinite(Date.parse(a.ordered))
    )
      fail();
    let q, answer;
    if (a.origin === "practice") {
      const p = learning.practice(a.session);
      q = p.questions.find((q) => q.id === a.item);
      answer = p.answers[a.item];
    } else {
      const p = sessions.get(a.session),
        c = p?.cards.find(
          (c) => c.item === a.item && c.revision === a.revision,
        );
      q = c?.snapshot;
      answer = p?.answers[c?.id];
    }
    if (
      !q ||
      q.kind !== "exercise" ||
      q.doc !== a.doc ||
      q.revision !== a.revision ||
      !answer?.submitted ||
      a.graded !== Number(answer.graded) ||
      a.correct !== (answer.graded ? Number(answer.correct) : null)
    )
      fail();
  }
  const indexed = db.prepare(
    "SELECT id FROM exercise_attempts WHERE origin=? AND session=? AND item=?",
  );
  for (const row of db.prepare("SELECT * FROM practice_sessions").all())
    for (const [id, a] of Object.entries(JSON.parse(row.answers)))
      if (a.submitted && !indexed.get("practice", row.id, id)) fail();
  for (const p of sessions.values())
    for (const c of p.cards)
      if (
        c.kind === "exercise" &&
        p.answers[c.id]?.submitted &&
        !indexed.get("review", p.id, c.item)
      )
        fail();
  for (const q of db.prepare("SELECT * FROM study_questions").all()) {
    if (
      !str(q.title, 300) ||
      !q.title.trim() ||
      !str(q.body, 16000) ||
      !str(q.resolution, 16000) ||
      !integer(q.version, 1) ||
      !["open", "resolved", "archived"].includes(q.status) ||
      !scheduler.validTime(q.created) ||
      !scheduler.validTime(q.updated)
    )
      fail();
    const source = JSON.parse(q.source);
    if (
      !source ||
      !["free", "selection", "note", "item", "turn"].includes(source.kind) ||
      !str(source.excerpt, 16000)
    )
      fail();
    if (source.doc !== null) {
      const doc = library.document(source.doc);
      if (source.anchor !== null && !validAnchor(source.anchor, doc.pages))
        fail();
    } else if (source.anchor !== null) fail();
  }
}
module.exports = { validateReviewBackup };
