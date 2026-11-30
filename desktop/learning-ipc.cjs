const { LearningJobs } = require("./learning-jobs.cjs");
function attachLearning(handle, getLibrary, settings, canStart) {
  const assessments = new (require("./assessment.cjs").Assessments)(
    getLibrary,
    settings,
  );
  const runner = new LearningJobs(getLibrary, settings),
    s = runner.store;
  const queue = new (require("./learning-queue.cjs").LearningQueue)(
    runner,
    canStart,
  );
  runner.queue = queue;
  handle("learningCreate", (doc, kind, options) => {
    if (!canStart()) throw Error("请等待导入或资料库维护完成后再提交");
    const job = s.create(doc, kind, options, settings.load());
    return queue.enqueue(job.id);
  });
  handle("learningJobs", (doc) => s.jobViews(doc));
  handle("learningQueue", () => s.jobViews());
  handle("learningResume", (id) => {
    if (!canStart()) throw Error("请等待资料库维护完成");
    return queue.enqueue(id);
  });
  handle("learningPause", (id) => queue.pause(id));
  handle("learningCancel", (id) => queue.pause(id, true));
  handle("learningCourseOnly", (id) => {
    if (!canStart() || runner.running.has(id)) throw Error("请先暂停此任务");
    s.courseOnly(id);
    return queue.enqueue(id);
  });
  handle("learningReauthorize", (id) => {
    if (!canStart() || runner.running.has(id)) throw Error("请先暂停此任务");
    s.reauthorize(id, settings.load());
    return queue.enqueue(id);
  });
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
    queue.stop();
    cancel();
    assessments.cancelAll();
  };
  return runner;
}
module.exports = { attachLearning };
