// One durable queue shared by all documents and both generation types.
class LearningQueue {
  constructor(runner, canStart) {
    this.runner = runner;
    this.store = runner.store;
    this.canStart = canStart;
    this.enabled = true;
  }
  enqueue(id) {
    const job = this.store.job(id);
    if (["complete", "running", "queued", "waiting"].includes(job.status))
      return job;
    this.enabled = true;
    const max =
      this.store.db
        .prepare(
          "SELECT MAX(json_extract(state,'$.queuedAt')) AS n FROM learning_jobs",
        )
        .get().n || 0;
    const state = { ...job.state, queuedAt: Math.max(Date.now(), max + 1) };
    // Resume validation failures without discarding the stored draft.
    const updated = this.store.checkpoint(id, state, "queued");
    this.schedule();
    return updated;
  }
  schedule() {
    if (!this.enabled || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pump();
    }, 0);
  }
  async pump() {
    if (!this.enabled || this.active || this.runner.running.size) return;
    if (!this.canStart()) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.pump();
      }, 250);
      this.timer.unref?.();
      return;
    }
    const origin = this.store.getLibrary();
    const rows = this.store.db
      .prepare(
        "SELECT id FROM learning_jobs WHERE status IN ('queued','waiting') ORDER BY json_extract(state,'$.queuedAt'),created,rowid",
      )
      .all();
    for (const row of rows) {
      let job;
      try {
        job = this.store.resolveDependency(row.id);
        if (job.status === "waiting") continue;
      } catch (e) {
        const j = this.store.job(row.id);
        this.store.checkpoint(j.id, j.state, "paused", e.message);
        continue;
      }
      this.active = job.id;
      try {
        await this.runner.run(job.id);
      } catch {
        if (this.store.getLibrary() === origin) {
          const j = this.store.job(job.id);
          this.store.checkpoint(
            j.id,
            j.state,
            "failed",
            "任务执行中断，可稍后重试",
          );
        }
      } finally {
        this.active = null;
        if (this.store.getLibrary() === origin) this.schedule();
      }
      return;
    }
  }
  pause(id, cancelled = false) {
    const job = this.store.job(id);
    if (job.status === "complete") return job;
    if (this.runner.running.has(id)) {
      this.runner.cancel(id);
      return job;
    }
    const result = this.store.checkpoint(
      id,
      job.state,
      cancelled ? "cancelled" : "paused",
      cancelled ? "已取消排队" : "任务已暂停",
    );
    this.schedule();
    return result;
  }
  stop() {
    this.enabled = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.store.db.exec(
      "UPDATE learning_jobs SET status='paused',error='队列已暂停，可手动继续' WHERE status IN ('queued','waiting')",
    );
  }
}
module.exports = { LearningQueue };
