const { DefaultScheduler } = require("ts-fsrs");
const options = Object.freeze({
  version: "FSRS-7",
  desiredRetention: 0.9,
  enableShortTerm: true,
  learningSteps: ["1m", "10m"],
  relearningSteps: ["10m"],
  enableFuzz: false,
  maximumInterval: 36500,
  allowModelOverride: false,
});
let ready;
const initialize = () => (ready ||= DefaultScheduler(options));
const copy = (value) => JSON.parse(JSON.stringify(value));
const validTime = (value) =>
  typeof value === "string" &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
function date(value) {
  if (!validTime(value)) throw Error("复习时间无效");
  return new Date(value);
}
async function newCard(time, id) {
  const c = (await initialize()).newCard({ now: date(time) });
  c.cardId = id;
  return copy(c);
}
function validState(c) {
  return (
    !!c &&
    typeof c === "object" &&
    !Array.isArray(c) &&
    typeof c.cardId === "string" &&
    c.cardId.length > 0 &&
    c.cardId.length <= 100 &&
    validTime(c.dueAt) &&
    (c.lastReviewAt === null || validTime(c.lastReviewAt)) &&
    [0, 1, 2, 3].includes(c.state) &&
    ["new", "learning", "review", "relearning"].includes(c.scheduleStatus) &&
    ["stability", "stabilityFast", "difficulty", "scheduledDays"].every(
      (k) => Number.isFinite(c[k]) && c[k] >= 0,
    ) &&
    c.difficulty <= 10 &&
    ["reps", "lapses", "learningStep"].every(
      (k) => Number.isSafeInteger(c[k]) && c[k] >= 0,
    ) &&
    c.lapses <= c.reps
  );
}
async function review(c, rating, time) {
  if (![1, 2, 3, 4].includes(rating)) throw Error("记忆反馈无效");
  if (!validState(c)) throw Error("复习状态无效");
  if (c.lastReviewAt && time < c.lastReviewAt)
    throw Error("系统时间早于上次复习，请校正时间；作答已保留");
  const scheduler = await initialize();
  const result = scheduler.review({
    card: {
      ...c,
      dueAt: date(c.dueAt),
      lastReviewAt: c.lastReviewAt ? date(c.lastReviewAt) : null,
    },
    grade: rating,
    now: date(time),
  });
  return copy({
    ...result,
    algorithm: {
      package: "ts-fsrs@6.0.1",
      model: "FSRS-7",
      config: scheduler.config,
    },
  });
}
const formatters = new Map();
function dayKey(time, timezone) {
  date(time);
  try {
    if (!formatters.has(timezone))
      formatters.set(
        timezone,
        new Intl.DateTimeFormat("en-CA", {
          timeZone: timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }),
      );
    const p = Object.fromEntries(
      formatters
        .get(timezone)
        .formatToParts(new Date(time))
        .map((p) => [p.type, p.value]),
    );
    return `${p.year}-${p.month}-${p.day}`;
  } catch {
    throw Error("学习时区无效");
  }
}
function boundary(time, timezone, next) {
  const key = dayKey(time, timezone),
    now = Date.parse(time);
  let low = next ? now : now - 48 * 3600000,
    high = next ? now + 48 * 3600000 : now;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2),
      day = dayKey(new Date(mid).toISOString(), timezone);
    if (next ? day <= key : day < key) low = mid;
    else high = mid;
  }
  return new Date(high).toISOString();
}
const nextDay = (time, timezone) => boundary(time, timezone, true);
const startDay = (time, timezone) => boundary(time, timezone, false);
module.exports = {
  initialize,
  newCard,
  review,
  validState,
  validTime,
  dayKey,
  nextDay,
  startDay,
};
