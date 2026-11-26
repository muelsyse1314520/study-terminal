const { randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const scheduler = require("./review-scheduler.cjs");
const json = JSON.stringify;
const clock = () => new Date().toISOString();
function transaction(db, fn) {
  if (db.isTransaction) return fn();
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
function settings(db) {
  const row = db
    .prepare("SELECT payload FROM review_settings WHERE id=1")
    .get();
  if (row) return JSON.parse(row.payload);
  const value = {
    dailyLimit: 20,
    newLimit: 5,
    autoWrong: true,
    timezone:
      Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
  };
  db.prepare("INSERT INTO review_settings VALUES (1,?)").run(json(value));
  return value;
}
function validSettings(v) {
  if (
    !v ||
    !Number.isInteger(v.dailyLimit) ||
    v.dailyLimit < 1 ||
    v.dailyLimit > 500 ||
    !Number.isInteger(v.newLimit) ||
    v.newLimit < 0 ||
    v.newLimit > v.dailyLimit ||
    typeof v.autoWrong !== "boolean" ||
    typeof v.timezone !== "string"
  )
    return false;
  try {
    scheduler.dayKey(clock(), v.timezone);
    return true;
  } catch {
    return false;
  }
}
function cardRow(row) {
  if (!row) throw Error("复习卡不存在");
  const c = {
    ...row,
    snapshot: JSON.parse(row.snapshot),
    state: JSON.parse(row.state),
    paused: JSON.parse(row.paused),
  };
  c.kind = c.snapshot.kind;
  return c;
}
function sourceReasons(db, c) {
  const source = db
    .prepare("SELECT revision,disabled,payload FROM learning_items WHERE id=?")
    .get(c.item);
  return [
    ...c.paused.filter((p) => !["revision", "disabled"].includes(p)),
    ...(source?.disabled ? ["disabled"] : []),
    ...(!source ||
    (source.revision !== c.revision &&
      !isDeepStrictEqual(JSON.parse(source.payload), c.snapshot.payload))
      ? ["revision"]
      : []),
  ];
}
function readCard(db, id) {
  const c = cardRow(
    db.prepare("SELECT * FROM review_cards WHERE id=?").get(id),
  );
  c.paused = sourceReasons(db, c);
  return c;
}
function insertCard(db, item, origin, now, due = now) {
  const previous = db
    .prepare("SELECT id FROM review_cards WHERE item=?")
    .get(item.id);
  if (previous) return readCard(db, previous.id);
  const id = randomUUID(),
    prompt = item.payload.title || item.payload.prompt;
  db.prepare(
    "INSERT INTO review_cards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    id,
    item.id,
    item.doc,
    item.revision,
    1,
    json(item),
    prompt,
    "null",
    due,
    null,
    "[]",
    origin,
    1,
    now,
    now,
  );
  return readCard(db, id);
}
function updateCard(db, c, now) {
  db.prepare(
    "UPDATE review_cards SET revision=?,cycle=?,snapshot=?,prompt=?,state=?,due=?,reinforce=?,paused=?,origin=?,version=version+1,updated=? WHERE id=?",
  ).run(
    c.revision,
    c.cycle,
    json(c.snapshot),
    c.prompt,
    json(c.state),
    c.due,
    c.reinforce,
    json(c.paused),
    c.origin,
    now,
    c.id,
  );
  return readCard(db, c.id);
}
const effectiveDue = (c) =>
  c.reinforce && c.reinforce < c.due ? c.reinforce : c.due;
function assertActive(c, version) {
  if (c.paused.includes("disabled")) throw Error("题目已停用，请跳过此卡");
  if (c.paused.includes("revision")) throw Error("内容已更新，请先采用新版");
  if (c.paused.length) throw Error("复习卡已暂停");
  if (version !== undefined && version !== c.version)
    throw Error("复习状态已更新，请刷新后继续");
}
module.exports = {
  sameContent: isDeepStrictEqual,
  json,
  clock,
  transaction,
  settings,
  validSettings,
  cardRow,
  readCard,
  insertCard,
  updateCard,
  effectiveDue,
  assertActive,
};
