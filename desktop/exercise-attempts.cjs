const { randomUUID } = require("node:crypto");
const d = require("./review-data.cjs"),
  scheduler = require("./review-scheduler.cjs");
function observe(
  db,
  origin,
  session,
  q,
  a,
  now,
  legacy = false,
  ordered = now,
) {
  if (!a?.submitted) return;
  const prior = db
    .prepare(
      "SELECT * FROM exercise_attempts WHERE origin=? AND session=? AND item=?",
    )
    .get(origin, session, q.id);
  const changed =
    !prior ||
    prior.correct !== (a.graded ? Number(a.correct) : null) ||
    prior.graded !== Number(a.graded);
  const at = prior?.at || (legacy ? null : a.submittedAt || now);
  db.prepare(
    `INSERT INTO exercise_attempts VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(origin,session,item) DO UPDATE SET correct=excluded.correct,graded=excluded.graded,
    was_wrong=MAX(exercise_attempts.was_wrong,excluded.was_wrong)`,
  ).run(
    prior?.id || randomUUID(),
    origin,
    session,
    q.id,
    q.doc,
    q.revision,
    a.graded ? Number(a.correct) : null,
    Number(a.graded),
    at,
    prior?.ordered || at || ordered,
    prior?.legacy ?? Number(legacy),
    Number(a.graded && a.correct === false),
  );
  if (origin !== "practice" || legacy) return;
  const source = db
    .prepare("SELECT revision,disabled,payload FROM learning_items WHERE id=?")
    .get(q.id);
  if (
    !source ||
    source.disabled ||
    !d.sameContent(JSON.parse(source.payload), q.payload)
  )
    return;
  const opts = d.settings(db);
  let row = db.prepare("SELECT id FROM review_cards WHERE item=?").get(q.id);
  if (
    !row &&
    changed &&
    !prior?.legacy &&
    opts.autoWrong &&
    a.graded &&
    a.correct === false
  )
    row = d.insertCard(
      db,
      q,
      "auto",
      now,
      scheduler.nextDay(now, opts.timezone),
    );
  if (!row) return;
  const card = d.readCard(db, row.id);
  if (!d.sameContent(card.snapshot.payload, q.payload)) return;
  const wrong = db
    .prepare(
      "SELECT a.*,r.payload FROM exercise_attempts a JOIN learning_revisions r ON r.item=a.item AND r.revision=a.revision WHERE a.item=? AND a.correct=0 AND a.graded=1",
    )
    .all(q.id)
    .filter((x) => d.sameContent(JSON.parse(x.payload), card.snapshot.payload));
  const pending = wrong.filter(
    (x) =>
      !x.legacy &&
      x.at &&
      (!card.state?.lastReviewAt || x.at > card.state.lastReviewAt),
  );
  const before = JSON.stringify({
    reinforce: card.reinforce,
    paused: card.paused,
  });
  card.reinforce = pending.length
    ? pending.map((x) => scheduler.nextDay(x.at, opts.timezone)).sort()[0]
    : null;
  if (
    !wrong.length &&
    card.origin === "auto" &&
    !card.state &&
    !card.paused.includes("corrected")
  )
    card.paused.push("corrected");
  if (wrong.length) card.paused = card.paused.filter((x) => x !== "corrected");
  if (
    before !==
    JSON.stringify({ reinforce: card.reinforce, paused: card.paused })
  )
    d.updateCard(db, card, now);
}
function syncPractice(db, p, now = d.clock(), legacy = false) {
  for (const q of p.questions)
    observe(db, "practice", p.id, q, p.answers[q.id], now, legacy, p.created);
}
function importHistory(db) {
  d.transaction(db, () => {
    for (const row of db.prepare("SELECT * FROM practice_sessions").all())
      syncPractice(
        db,
        {
          ...row,
          questions: JSON.parse(row.questions),
          answers: JSON.parse(row.answers),
        },
        d.clock(),
        true,
      );
  });
}
module.exports = { observe, syncPractice, importHistory };
