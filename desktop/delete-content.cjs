const { transaction } = require("./review-data.cjs");
const json = JSON.stringify;
// The database has references inside both relational rows and historical JSON
// snapshots. Prune them together, retaining other answers in mixed sessions.
function deleteContent(library, kind, ids) {
  if (
    !["documents", "items"].includes(kind) ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 1000 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => typeof id !== "string" || !id || id.length > 200)
  )
    throw Error("删除范围无效");
  const db = library.db;
  return transaction(db, () => {
    const table = kind === "documents" ? "documents" : "learning_items";
    for (const id of ids)
      if (!db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id))
        throw Error("内容已变化，请刷新后再删除");
    const docs = new Set(kind === "documents" ? ids : []);
    const items = new Set(
      kind === "items"
        ? ids
        : db
            .prepare("SELECT id,doc FROM learning_items")
            .all()
            .filter((r) => docs.has(r.doc))
            .map((r) => r.id),
    );
    const cards = new Set(
      db
        .prepare("SELECT id,item FROM review_cards")
        .all()
        .filter((r) => items.has(r.item))
        .map((r) => r.id),
    );
    const remove = (table, key, values) => {
      const stmt = db.prepare(`DELETE FROM ${table} WHERE ${key}=?`);
      for (const id of values) stmt.run(id);
    };
    // Undo events refer to prior events; remove these first with foreign keys on.
    for (const c of cards)
      db.prepare(
        "DELETE FROM review_events WHERE card=? AND reversed IS NOT NULL",
      ).run(c);
    remove("review_events", "card", cards);
    remove("exercise_attempts", "item", items);
    for (const row of db.prepare("SELECT * FROM review_sessions").all()) {
      const original = JSON.parse(row.cards),
        remaining = original.filter((c) => !cards.has(c.id));
      if (remaining.length === original.length) continue;
      if (!remaining.length) {
        remove("review_sessions", "id", [row.id]);
        continue;
      }
      const answers = JSON.parse(row.answers);
      for (const id of cards) delete answers[id];
      const complete = remaining.every(
        (c) => answers[c.id]?.rating || answers[c.id]?.skipped,
      );
      const current = Math.min(
        remaining.length - 1,
        original.slice(0, row.current).filter((c) => !cards.has(c.id)).length,
      );
      db.prepare(
        "UPDATE review_sessions SET cards=?,answers=?,status=?,current=?,updated=? WHERE id=?",
      ).run(
        json(remaining),
        json(answers),
        row.status === "ended" ? "ended" : complete ? "complete" : "active",
        current,
        new Date().toISOString(),
        row.id,
      );
    }
    for (const row of db.prepare("SELECT * FROM practice_sessions").all()) {
      const original = JSON.parse(row.questions),
        remaining = original.filter((q) => !items.has(q.id));
      if (remaining.length === original.length) continue;
      if (!remaining.length) {
        remove("practice_sessions", "id", [row.id]);
        continue;
      }
      const answers = JSON.parse(row.answers);
      for (const id of items) delete answers[id];
      db.prepare(
        "UPDATE practice_sessions SET questions=?,answers=?,status=?,updated=? WHERE id=?",
      ).run(
        json(remaining),
        json(answers),
        remaining.every((q) => answers[q.id]?.graded) ? "complete" : "active",
        new Date().toISOString(),
        row.id,
      );
    }
    for (const row of db
      .prepare("SELECT id,source FROM study_questions")
      .all()) {
      const source = JSON.parse(row.source);
      if (
        docs.has(source.doc) ||
        (source.kind === "item" && items.has(source.id))
      )
        remove("study_questions", "id", [row.id]);
    }
    remove("review_cards", "id", cards);
    remove("learning_revisions", "item", items);
    remove("learning_items", "id", items);
    // Removing a knowledge point must not remove the exercises derived from it.
    // Clear only its association in every retained snapshot and revision.
    function prune(value) {
      if (Array.isArray(value)) return value.map(prune);
      if (!value || typeof value !== "object") return value;
      for (const [key, part] of Object.entries(value))
        value[key] =
          ["concepts", "conceptIds"].includes(key) && Array.isArray(part)
            ? part
                .filter((x) => !items.has(typeof x === "string" ? x : x.id))
                .map(prune)
            : prune(part);
      return value;
    }
    for (const [table, fields] of Object.entries({
      learning_jobs: ["input", "state"],
      learning_items: ["payload"],
      learning_revisions: ["payload"],
      practice_sessions: ["questions"],
      review_cards: ["snapshot"],
      review_sessions: ["cards"],
      review_events: ["before", "after"],
    })) {
      for (const row of db
        .prepare(`SELECT rowid AS _rowid,* FROM ${table}`)
        .all())
        for (const field of fields) {
          const value = json(prune(JSON.parse(row[field])));
          if (value !== row[field])
            db.prepare(`UPDATE ${table} SET "${field}"=? WHERE rowid=?`).run(
              value,
              row._rowid,
            );
        }
    }
    db.exec(
      "DELETE FROM learning_jobs WHERE status='complete' AND id NOT IN (SELECT job FROM learning_items)",
    );
    for (const doc of docs) {
      db.prepare(
        "DELETE FROM ai_turns WHERE thread IN (SELECT id FROM ai_threads WHERE doc=?)",
      ).run(doc);
      for (const table of [
        "ai_threads",
        "notes",
        "learning_jobs",
        "practice_sessions",
        "document_meta",
        "document_index",
        "page_index",
      ])
        remove(table, "doc", [doc]);
      remove("documents", "id", [doc]);
    }
    db.exec(
      "DELETE FROM assets WHERE hash NOT IN (SELECT sourceHash FROM documents UNION SELECT pdfHash FROM documents)",
    );
    return { documents: docs.size, items: items.size };
  });
}
module.exports = { deleteContent };
