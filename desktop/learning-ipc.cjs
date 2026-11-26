const { LearningJobs } = require("./learning-jobs.cjs");
function attachLearning(handle, getLibrary, settings, canStart) {
  const assessments = new (require("./assessment.cjs").Assessments)(
    getLibrary,
    settings,
  );
  const runner = new LearningJobs(getLibrary, settings),
    s = runner.store;
  handle("learningCreate", (doc, kind, options) => {
    if (!canStart() || runner.running.size)
      throw Error("请等待当前任务完成或暂停后再生成");
    const job = s.create(doc, kind, options, settings.load());
    void runner.run(job.id);
    return job;
  });
  handle("learningJobs", (doc) => s.jobViews(doc));
  handle("learningResume", (id) => {
    if (!canStart() || runner.running.size)
      throw Error("请等待当前任务完成或暂停");
    void runner.run(id);
    return s.job(id);
  });
  handle("learningPause", (id) => runner.cancel(id));
  handle("learningItems", (doc, kind) => s.items(doc, kind));
  handle("learningEdit", (id, revision, payload, disabled) =>
    s.edit(id, revision, payload, disabled),
  );
  handle("learningRevisions", (id) => s.revisions(id));
  handle("practiceStart", (doc, ids) => s.startPractice(doc, ids));
  handle("practiceList", (doc) => s.practices(doc));
  handle("practiceGet", (id) => s.practice(id));
  handle("practiceAnswer", (...args) => s.answer(...args));
  handle("practiceRetry", (id) => s.retryPractice(id));
  handle("practiceGrade", (id, q) => {
    if (!canStart()) throw Error("请等待当前维护任务完成");
    return assessments.grade(id, q);
  });
  handle("practiceOverride", (id, q, correct) =>
    s.overrideAssessment(id, q, correct),
  );
  runner.assessments = assessments;
  const cancel = runner.cancelAll.bind(runner);
  runner.cancelAll = () => {
    cancel();
    assessments.cancelAll();
  };
  return runner;
}
module.exports = { attachLearning };
