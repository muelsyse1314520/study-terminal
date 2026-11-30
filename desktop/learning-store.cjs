const { randomUUID } = require("node:crypto");
const { validateResults } = require("./learning-validation.cjs");
const now = () => new Date().toISOString(),
  json = JSON.stringify;
class LearningStore {
  constructor(getLibrary) {
    this.getLibrary = getLibrary;
  }
  get db() {
    return this.getLibrary().db;
  }
  transaction(fn) {
    if (this.db.isTransaction) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  create(doc, kind, options, config) {
    const record = this.getLibrary().document(doc);
    if (options?.requestId !== undefined) {
      if (
        typeof options.requestId !== "string" ||
        !/^[a-zA-Z0-9-]{8,100}$/.test(options.requestId)
      )
        throw Error("提交标识无效");
      const prior = this.db
        .prepare(
          "SELECT id,doc,kind FROM learning_jobs WHERE json_extract(input,'$.options.requestId')=?",
        )
        .get(options.requestId);
      if (prior) {
        if (prior.doc !== doc || prior.kind !== kind)
          throw Error("提交标识重复");
        return this.job(prior.id);
      }
    }
    if (
      !["summary", "exercise"].includes(kind) ||
      !options ||
      !Number.isInteger(options.start) ||
      !Number.isInteger(options.end) ||
      options.start < 1 ||
      options.end > record.pages ||
      options.start > options.end
    )
      throw Error("请选择有效页段");
    if (typeof options.extrapolate !== "boolean") throw Error("外推设置无效");
    if (
      kind === "exercise" &&
      (!Number.isInteger(options.count) ||
        options.count < 1 ||
        options.count > 30 ||
        !Array.isArray(options.types) ||
        !options.types.length ||
        new Set(options.types).size !== options.types.length ||
        options.types.some((t) => !["single", "boolean", "short"].includes(t)))
    )
      throw Error("请选择题型和 1–30 道题");
    if (
      options.title !== undefined &&
      (typeof options.title !== "string" || options.title.length > 200)
    )
      throw Error("任务名称过长");
    if (options.search !== undefined && typeof options.search !== "boolean")
      throw Error("联网设置无效");
    if (options.search && !options.extrapolate)
      throw Error("联网生成需要允许延伸理解");
    if (
      options.instructions !== undefined &&
      (typeof options.instructions !== "string" ||
        options.instructions.length > 4000)
    )
      throw Error("生成要求应为不超过 4000 字符的文字");
    if (
      options.searchMode !== undefined &&
      !["off", "optional", "required"].includes(options.searchMode)
    )
      throw Error("联网方式无效");
    if (options.searchMode === "off" && options.search)
      throw Error("联网方式与开关不一致");
    if (options.dependencyJob !== undefined && (typeof options.dependencyJob !== "string" || options.dependencyJob.length > 100)) throw Error("依赖任务无效");
    if (options.dependencyJob) {
      const parent = this.job(options.dependencyJob);
      if (
        kind !== "exercise" ||
        parent.kind !== "summary" ||
        parent.doc !== doc ||
        options.conceptIds?.length
      )
        throw Error("依赖总结必须属于同一课件，且不能同时勾选已有知识点");
    }
    const sources = this.db
      .prepare(
        "SELECT text,anchor FROM page_index WHERE doc=? AND page BETWEEN ? AND ? ORDER BY CAST(page AS INTEGER),rowid",
      )
      .all(doc, options.start, options.end)
      .map((r, i) => ({
        id: "S" + (i + 1),
        text: r.text,
        anchor: JSON.parse(r.anchor),
      }));
    if (!sources.length)
      throw Error("所选页段没有可读文字，请选择文字课件或其他页段");
    if (json(sources).length > 16000000)
      throw Error("所选内容过多，请分章节生成");
    const covered = new Set(sources.map((s) => s.anchor.page));
    const missing = Array.from(
      { length: options.end - options.start + 1 },
      (_, i) => i + options.start,
    ).filter((p) => !covered.has(p));
    const ids = options.conceptIds || [];
    if (
      !Array.isArray(ids) ||
      ids.length > 40 ||
      new Set(ids).size !== ids.length
    )
      throw Error("知识点选择无效");
    if (
      kind === "exercise" &&
      options.count < Math.max(ids.length, options.types.length)
    )
      throw Error("题目数量不能少于所选知识点或题型的数量");
    const concepts = ids.map((id) => this.item(id));
    if (
      concepts.some(
        (c) =>
          c.doc !== doc ||
          c.kind !== "summary" ||
          c.disabled ||
          c.sources.some(
            (s) => s.anchor.page < options.start || s.anchor.page > options.end,
          ),
      )
    )
      throw Error("所选知识点应属于本课件页段且未停用");
    const notes = options.includeNotes
      ? this.getLibrary()
          .notes(doc)
          .filter(
            (n) =>
              n.anchor.page >= options.start &&
              n.anchor.page <= options.end &&
              n.body.trim(),
          )
          .map((n) => ({ body: n.body.slice(0, 4000), anchor: n.anchor }))
          .slice(0, 50)
      : [];
    const batches = [];
    let batch = [],
      size = 0;
    for (const source of sources) {
      if (size + source.text.length > 12000 && batch.length) {
        batches.push(batch);
        batch = [];
        size = 0;
      }
      batch.push(source.id);
      size += source.text.length;
    }
    if (batch.length) batches.push(batch);
    const inheritedWeb = [];
    concepts.forEach((c) =>
      (c.webSources || []).forEach((s) => {
        let w = inheritedWeb.find((x) => x.url === s.url);
        if (!w) {
          w = { ...s, id: "W" + (inheritedWeb.length + 1) };
          inheritedWeb.push(w);
        }
        return w.id;
      }),
    );
    if (inheritedWeb.length && !options.extrapolate)
      throw Error("所选知识点含网络延伸，请允许外推后出题");
    const input = {
      options: {
        start: options.start,
        end: options.end,
        title: options.title || "",
        extrapolate: options.extrapolate,
        search: !!options.search,
        searchMode: options.search ? options.searchMode || "required" : "off",
        instructions: (options.instructions || "").trim(),
        ...(options.requestId ? { requestId: options.requestId } : {}),
        ...(options.dependencyJob
          ? { dependencyJob: options.dependencyJob }
          : {}),
        types: options.types || [],
        count: options.count || 0,
        includeNotes: !!options.includeNotes,
      },
      sources,
      webSources: inheritedWeb,
      concepts,
      notes,
      missing,
      batches,
    };
    // Credentials never enter tasks, results, checkpoints or backups.
    const model = {
      endpoint: config.endpoint,
      model: config.model,
      reasoning: config.reasoning || "default",
      adapter: config.adapter || "auto",
      controls: json(
        require("./model-catalog.cjs").reasoningParameters(config),
      ),
      ...(config.credentialId ? { credentialId: config.credentialId } : {}),
      ...(config.modelInfo ? { modelInfo: json(config.modelInfo) } : {}),
    };
    const id = randomUUID(),
      time = now(),
      state = { step: "generate", batch: 0, results: [], raw: "", attempt: 0 };
    this.db
      .prepare("INSERT INTO learning_jobs VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(
        id,
        doc,
        kind,
        json(model),
        json(input),
        json(state),
        "ready",
        "",
        time,
        time,
      );
    return this.job(id);
  }
  job(id) {
    const r = this.db.prepare("SELECT * FROM learning_jobs WHERE id=?").get(id);
    if (!r) throw Error("生成任务不存在");
    return {
      ...r,
      config: JSON.parse(r.config),
      input: JSON.parse(r.input),
      state: JSON.parse(r.state),
    };
  }
  jobViews(doc) {
    return this.db
      .prepare(
        "SELECT id,doc,(SELECT name FROM documents WHERE id=doc) AS documentName,kind,config,status,error,created,json_extract(input,'$.options') AS options,json_extract(input,'$.missing') AS missing,json_array_length(input,'$.batches') AS batches,json_extract(state,'$.step') AS step,json_extract(state,'$.batch') AS batch,json_extract(state,'$.searchReports') AS searchReports,json_extract(state,'$.queuedAt') AS queuedAt,CASE WHEN status='failed' THEN json_extract(state,'$.raw') ELSE '' END AS raw FROM learning_jobs WHERE (? IS NULL OR doc=?) ORDER BY created DESC,rowid DESC",
      )
      .all(doc || null, doc || null)
      .map((r) => ({
        id: r.id,
        doc: r.doc,
        documentName: r.documentName,
        kind: r.kind,
        config: JSON.parse(r.config),
        status: r.status,
        error: r.error,
        created: r.created,
        input: {
          options: JSON.parse(r.options),
          missing: JSON.parse(r.missing),
          batches: Array.from({ length: r.batches }, () => []),
        },
        state: {
          step: r.step,
          batch: r.batch,
          raw: r.raw,
          queuedAt: r.queuedAt,
          searchReports: JSON.parse(r.searchReports || "{}"),
        },
      }));
  }
  courseOnly(id) {
    const j = this.job(id);
    if (["complete", "running"].includes(j.status))
      throw Error("此任务不能更改联网方式");
    j.input.options.search = false;
    j.input.options.searchMode = "off";
    this.db
      .prepare("UPDATE learning_jobs SET input=? WHERE id=?")
      .run(json(j.input), id);
    return this.checkpoint(
      id,
      j.state,
      "paused",
      "已改为课件优先，已有结果和来源保留",
    );
  }
  resolveDependency(id) {
    const job = this.job(id),
      parentId = job.input.options.dependencyJob;
    if (!parentId) return job;
    let parent;
    try {
      parent = this.job(parentId);
    } catch {
      throw Error("所依赖的总结已删除，请重新创建练习任务");
    }
    if (job.state.dependencyResolved) {
      const expected =
        job.state.dependencyConcepts || job.input.concepts.map((c) => c.id);
      if (
        !expected.length ||
        expected.some(
          (id) =>
            !job.input.concepts.some((c) => c.id === id) ||
            !this.db
              .prepare("SELECT id FROM learning_items WHERE id=?")
              .get(id),
        )
      )
        throw Error("依赖的知识点已删除，请重新选择总结后创建练习任务");
      return job;
    }
    if (parent.status !== "complete")
      return this.checkpoint(
        id,
        job.state,
        "waiting",
        "等待所依赖的总结完成；可先继续或重试总结任务",
      );
    const o = job.input.options;
    const concepts = this.items(job.doc, "summary")
      .filter(
        (c) =>
          c.job === parentId &&
          !c.disabled &&
          c.sources.every(
            (s) => s.anchor.page >= o.start && s.anchor.page <= o.end,
          ),
      )
      .slice(0, Math.min(40, o.count));
    if (!concepts.length)
      throw Error("依赖总结在所选页段没有可用知识点，请调整页段后新建任务");
    const webSources = [...(job.input.webSources || [])];
    for (const c of concepts)
      for (const source of c.webSources || [])
        if (!webSources.some((s) => s.url === source.url))
          webSources.push({ ...source, id: "W" + (webSources.length + 1) });
    if (webSources.length && !o.extrapolate)
      throw Error("依赖总结包含网络延伸，请允许外推后重新创建练习任务");
    this.db
      .prepare("UPDATE learning_jobs SET input=? WHERE id=?")
      .run(json({ ...job.input, concepts, webSources }), id);
    return this.checkpoint(
      id,
      {
        ...job.state,
        dependencyResolved: true,
        dependencyConcepts: concepts.map((c) => c.id),
      },
      "queued",
    );
  }
  reauthorize(id, config) {
    const j = this.job(id);
    if (["complete", "running"].includes(j.status))
      throw Error("请先暂停此任务");
    if (j.config.endpoint !== config.endpoint)
      throw Error("请先在设置中切回此任务原来的服务地址");
    j.config.credentialId = config.credentialId || "";
    this.db
      .prepare("UPDATE learning_jobs SET config=? WHERE id=?")
      .run(json(j.config), id);
    return this.checkpoint(
      id,
      j.state,
      "paused",
      "已允许使用当前服务凭据，保留原模型与生成要求",
    );
  }
  jobs(doc) {
    return this.db
      .prepare(
        "SELECT id FROM learning_jobs WHERE doc=? ORDER BY created DESC,rowid DESC",
      )
      .all(doc)
      .map((r) => this.job(r.id));
  }
  research(id, batch, result) {
    if (
      !result?.run ||
      result.run.search.status !== "used" ||
      !result.run.webSources?.length
    )
      throw Error("接口未返回可验证的搜索来源，请重试或关闭联网后新建任务");
    const j = this.job(id),
      sources = [...(j.input.webSources || [])];
    const refs = result.run.webSources.slice(0, 20).map((source) => {
      let found = sources.find((s) => s.url === source.url);
      if (!found) {
        found = { ...source, id: "W" + (sources.length + 1) };
        sources.push(found);
      }
      return found.id;
    });
    const input = { ...j.input, webSources: sources },
      state = {
        ...j.state,
        research: {
          ...j.state.research,
          [batch]: {
            answer: result.answer.slice(0, 16000),
            refs,
            run: result.run,
          },
        },
      };
    this.db
      .prepare("UPDATE learning_jobs SET input=?,state=?,updated=? WHERE id=?")
      .run(json(input), json(state), now(), id);
    return this.job(id);
  }
  checkpoint(id, state, status = "running", error = "") {
    this.db
      .prepare(
        "UPDATE learning_jobs SET state=?,status=?,error=?,updated=? WHERE id=? AND status<>'complete'",
      )
      .run(json(state), status, error, now(), id);
    return this.job(id);
  }
  finish(id, results) {
    const job = this.job(id);
    if (job.status === "complete") return job;
    const checked = validateResults(job.kind, { items: results }, job.input);
    if (job.kind === "exercise" && checked.length !== job.input.options.count)
      throw Error("题目数量不符合任务设置");
    return this.transaction(() => {
      const time = now();
      checked.forEach((payload, ordinal) => {
        const item = id + ":" + ordinal;
        this.db
          .prepare(
            "INSERT OR IGNORE INTO learning_items VALUES (?,?,?,?,?,?,?,?,?,?)",
          )
          .run(
            item,
            job.doc,
            id,
            job.kind,
            ordinal,
            1,
            json(payload),
            0,
            time,
            time,
          );
        this.db
          .prepare(
            "INSERT OR IGNORE INTO learning_revisions VALUES (?,?,?,?,?)",
          )
          .run(item, 1, json(payload), 0, time);
      });
      this.db
        .prepare(
          "UPDATE learning_jobs SET state=?,status='complete',error='',updated=? WHERE id=?",
        )
        .run(
          json({ ...job.state, step: "done", raw: "", results: [] }),
          time,
          id,
        );
      return this.job(id);
    });
  }
  item(id) {
    const r = this.db
      .prepare("SELECT * FROM learning_items WHERE id=?")
      .get(id);
    if (!r) throw Error("学习内容不存在");
    const payload = JSON.parse(r.payload);
    const job = this.job(r.job);
    return {
      ...r,
      disabled: !!r.disabled,
      payload,
      sources: job.input.sources.filter((s) => payload.sources.includes(s.id)),
      webSources: (job.input.webSources || []).filter((s) =>
        (payload.webSources || []).includes(s.id),
      ),
    };
  }
  items(doc, kind) {
    const jobs = new Map();
    return this.db
      .prepare(
        "SELECT * FROM learning_items WHERE doc=? AND kind=? ORDER BY created DESC,ordinal",
      )
      .all(doc, kind)
      .map((r) => {
        if (!jobs.has(r.job)) jobs.set(r.job, this.job(r.job).input);
        const payload = JSON.parse(r.payload);
        return {
          ...r,
          payload,
          disabled: !!r.disabled,
          webSources: (jobs.get(r.job).webSources || []).filter((s) =>
            (payload.webSources || []).includes(s.id),
          ),
          sources: jobs
            .get(r.job)
            .sources.filter((s) => payload.sources.includes(s.id)),
        };
      });
  }
  edit(id, revision, payload, disabled) {
    const item = this.item(id),
      job = this.job(item.job);
    if (revision !== item.revision)
      throw Error("内容已更新，请重新打开最新版本");
    if (typeof disabled !== "boolean") throw Error("停用状态无效");
    const checked = validateResults(
      item.kind,
      { items: [payload] },
      job.input,
    )[0];
    return this.transaction(() => {
      const time = now(),
        next = revision + 1;
      this.db
        .prepare(
          "UPDATE learning_items SET payload=?,revision=?,disabled=?,updated=? WHERE id=?",
        )
        .run(json(checked), next, Number(disabled), time, id);
      this.db
        .prepare("INSERT INTO learning_revisions VALUES (?,?,?,?,?)")
        .run(id, next, json(checked), Number(disabled), time);
      return this.item(id);
    });
  }
  revisions(id) {
    const item = this.item(id),
      sources = this.job(item.job).input.sources,
      webSources = this.job(item.job).input.webSources || [];
    return this.db
      .prepare(
        "SELECT * FROM learning_revisions WHERE item=? ORDER BY revision DESC",
      )
      .all(id)
      .map((r) => ({
        ...r,
        payload: JSON.parse(r.payload),
        webSources: webSources.filter((s) =>
          (JSON.parse(r.payload).webSources || []).includes(s.id),
        ),
        disabled: !!r.disabled,
        sources: sources.filter((s) =>
          JSON.parse(r.payload).sources.includes(s.id),
        ),
      }));
  }
  startPractice(doc, ids) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 100 ||
      new Set(ids).size !== ids.length
    )
      throw Error("请选择 1–100 道练习题");
    const questions = ids.map((id) => this.item(id));
    if (
      questions.some(
        (q) => q.doc !== doc || q.kind !== "exercise" || q.disabled,
      )
    )
      throw Error("练习题不属于该课件或已停用");
    return this.newPractice(doc, questions);
  }
  newPractice(doc, questions) {
    const id = randomUUID(),
      time = now();
    this.db
      .prepare("INSERT INTO practice_sessions VALUES (?,?,?,?,?,?,?)")
      .run(id, doc, json(questions), "{}", "active", time, time);
    return this.practice(id);
  }
  practice(id) {
    const r = this.db
      .prepare("SELECT * FROM practice_sessions WHERE id=?")
      .get(id);
    if (!r) throw Error("练习记录不存在");
    return {
      ...r,
      questions: JSON.parse(r.questions),
      answers: JSON.parse(r.answers),
    };
  }
  practices(doc) {
    return this.db
      .prepare(
        "SELECT id FROM practice_sessions WHERE doc=? ORDER BY created DESC,rowid DESC",
      )
      .all(doc)
      .map((r) => this.practice(r.id));
  }
  answer(id, questionId, value, submit, self) {
    const p = this.practice(id),
      q = p.questions.find((q) => q.id === questionId),
      prior = p.answers[questionId];
    if (
      !q ||
      typeof value !== "string" ||
      value.length > 12000 ||
      typeof submit !== "boolean"
    )
      throw Error("作答无效");
    if (prior?.graded) return p;
    if (
      q.payload.type === "single" &&
      value !== "" &&
      (!/^\d$/.test(value) || Number(value) >= q.payload.options.length)
    )
      throw Error("选项无效");
    if (q.payload.type === "boolean" && !["", "true", "false"].includes(value))
      throw Error("判断答案无效");
    if (submit && !value.trim()) throw Error("请先填写答案");
    if (
      self !== undefined &&
      (q.payload.type !== "short" ||
        !prior?.submitted ||
        typeof self !== "boolean")
    )
      throw Error("请提交简答后再自评");
    if (prior?.submitted && value !== prior.value)
      throw Error("已提交的答案不可修改，请新建练习");
    if (prior?.submitted && self === undefined) return p;
    const graded =
      submit && (q.payload.type !== "short" || typeof self === "boolean");
    p.answers[questionId] = {
      value,
      submittedAt: prior?.submittedAt || (submit ? now() : undefined),
      submitted: submit || !!prior?.submitted,
      graded,
      correct: graded
        ? q.payload.type === "short"
          ? self
          : value === q.payload.answer
        : null,
    };
    return this.savePractice(p);
  }
  savePractice(p) {
    return this.transaction(() => {
      const status = p.questions.every((q) => p.answers[q.id]?.graded)
        ? "complete"
        : "active";
      this.db
        .prepare(
          "UPDATE practice_sessions SET answers=?,status=?,updated=? WHERE id=?",
        )
        .run(json(p.answers), status, now(), p.id);
      require("./exercise-attempts.cjs").syncPractice(this.db, p);
      return this.practice(p.id);
    });
  }
  overrideAssessment(id, question, correct) {
    const p = this.practice(id),
      q = p.questions.find((q) => q.id === question),
      a = p.answers[question];
    if (
      !q ||
      q.payload.type !== "short" ||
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
      overriddenAt: now(),
    };
    return this.savePractice(p);
  }
  retryPractice(id) {
    const p = this.practice(id),
      wrong = p.questions.filter((q) => p.answers[q.id]?.correct === false);
    if (!wrong.length) throw Error("这次练习没有错题");
    return this.newPractice(p.doc, wrong);
  }
}
module.exports = { LearningStore };
