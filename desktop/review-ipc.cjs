const { ReviewStore } = require("./review-store.cjs");
const { QuestionsStore } = require("./questions-store.cjs");
const { Assessments } = require("./assessment.cjs");
function attachReview(handle, getLibrary, settings, canStart) {
  const store = new ReviewStore(getLibrary),
    questions = new QuestionsStore(getLibrary);
  const assessments = new Assessments(
    getLibrary,
    settings,
    undefined,
    store.assessmentStore(),
  );
  const mutate =
    (fn) =>
    (...args) => {
      if (!canStart()) throw Error("请等待导入或资料库维护完成");
      return fn(...args);
    };
  const filter = (v) => {
    if (v === undefined) return {};
    if (
      !v ||
      typeof v !== "object" ||
      Array.isArray(v) ||
      Object.keys(v).some(
        (k) =>
          !["doc", "course", "status", "query", "available", "extra"].includes(
            k,
          ),
      )
    )
      throw Error("筛选范围无效");
    for (const [k, value] of Object.entries(v))
      if (
        ["available", "extra"].includes(k)
          ? typeof value !== "boolean"
          : typeof value !== "string" || value.length > 1000
      )
        throw Error("筛选范围无效");
    return v;
  };
  handle(
    "reviewSettings",
    mutate((patch) => store.settings(patch)),
  );
  handle("reviewOverview", (f) => store.overview(filter(f)));
  handle("reviewCards", (f) => store.cards(filter(f)));
  handle("reviewWrong", (f) => store.wrong(filter(f)));
  handle("reviewHistory", (f) => store.history(filter(f)));
  handle(
    "reviewEnroll",
    mutate((id) => store.enroll(id)),
  );
  handle(
    "reviewChange",
    mutate((...a) => store.change(...a)),
  );
  handle(
    "reviewStart",
    mutate((f) => store.start(filter(f))),
  );
  handle("reviewGet", (id) => store.session(id));
  handle(
    "reviewAnswer",
    mutate((...a) => store.answer(...a)),
  );
  handle(
    "reviewReveal",
    mutate((...a) => store.reveal(...a)),
  );
  handle(
    "reviewPosition",
    mutate((...a) => store.position(...a)),
  );
  handle("reviewPreview", (...a) => store.preview(...a));
  handle(
    "reviewRate",
    mutate((...a) => store.rate(...a)),
  );
  handle(
    "reviewUndo",
    mutate((id) => store.undo(id)),
  );
  handle(
    "reviewSkip",
    mutate((...a) => store.skip(...a)),
  );
  handle(
    "reviewEnd",
    mutate((id) => {
      if (assessments.running.size) throw Error("请等待评分完成");
      return store.end(id);
    }),
  );
  handle(
    "reviewGrade",
    mutate(async (id, c) => {
      await assessments.grade(id, c);
      return store.session(id);
    }),
  );
  handle(
    "reviewOverride",
    mutate((...a) => store.override(...a)),
  );
  handle("questionList", (f) => questions.list(filter(f)));
  handle("questionGet", (id) => questions.get(id));
  handle(
    "questionSave",
    mutate((input) => questions.save(input)),
  );
  return { store, assessments, cancelAll: () => assessments.cancelAll() };
}
module.exports = { attachReview };
