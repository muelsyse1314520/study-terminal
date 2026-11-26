const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { LearningJobs } = require("../desktop/learning-jobs.cjs");
const config = {
  endpoint: "https://api.deepseek.com/chat/completions",
  model: "deepseek-flash",
  reasoning: "high",
  adapter: "auto",
};
test("联网生成先保存检索结果，重试不重复搜索；网络来源进入修订、练习、备份", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-agent-"));
  let lib = new Library(path.join(dir, "lib"));
  t.after(() => {
    lib.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "test.pdf",
    course: "test",
    source: Buffer.from("pdf"),
    pdf: Buffer.from("pdf"),
    pages: 1,
    converter: "test",
  });
  lib.indexPage(doc.id, 1, [
    {
      text: "冲量等于动量变化",
      anchor: {
        page: 1,
        kind: "highlight",
        quote: "冲量等于动量变化",
        points: [
          [0, 0],
          [20, 20],
        ],
      },
    },
  ]);
  let searches = 0,
    generations = 0;
  const jobs = new LearningJobs(
    () => lib,
    { load: () => config },
    async (c, m, o) => {
      if (o.search) {
        searches++;
        return {
          answer: "检索到关于冲量的教学资料",
          run: {
            search: { requested: true, status: "used" },
            webSources: [
              {
                url: "https://example.com/physics",
                title: "冲量",
                snippet: "冲量等于动量变化",
                cited: true,
              },
            ],
          },
        };
      }
      generations++;
      if (generations === 1) throw Error("模拟断网");
      return JSON.stringify({
        items: [
          {
            type: "short",
            prompt: "冲量的含义？",
            options: [],
            answer: "动量变化",
            explanation: "适用于经典力学",
            kind: "extension",
            sources: ["S1"],
            webSources: ["W1"],
            concepts: [],
          },
        ],
      });
    },
  );
  const job = jobs.store.create(
    doc.id,
    "exercise",
    {
      start: 1,
      end: 1,
      count: 1,
      types: ["short"],
      extrapolate: true,
      search: true,
    },
    config,
  );
  await jobs.run(job.id);
  assert.equal(jobs.store.job(job.id).status, "failed");
  await jobs.run(job.id);
  assert.equal(jobs.store.job(job.id).status, "complete");
  assert.equal(searches, 1);
  const item = jobs.store.items(doc.id, "exercise")[0];
  assert.equal(item.webSources[0].url, "https://example.com/physics");
  assert.equal(jobs.store.revisions(item.id)[0].webSources[0].id, "W1");
  jobs.store.startPractice(doc.id, [item.id]);
  const concepts = [];
  for (const site of ["first", "second"]) {
    const j = jobs.store.create(
      doc.id,
      "summary",
      { start: 1, end: 1, extrapolate: true, search: true },
      config,
    );
    jobs.store.research(j.id, 0, {
      answer: "资料",
      run: {
        search: { status: "used" },
        webSources: [
          {
            url: `https://${site}.example/`,
            title: site,
            snippet: "动量",
            cited: true,
          },
        ],
      },
    });
    jobs.store.finish(j.id, [
      {
        title: site + " [W1]",
        body: "资料 [W1]",
        conditions: "条件 [W1]",
        confusions: "",
        kind: "extension",
        sources: ["S1"],
        webSources: ["W1"],
      },
    ]);
    concepts.push(
      jobs.store.items(doc.id, "summary").find((i) => i.job === j.id).id,
    );
  }
  const combined = new LearningJobs(
    () => lib,
    { load: () => config },
    async (c, m) => {
      const input = JSON.parse(m.at(-1).content);
      assert.equal(input.concepts[1].title, "second [W2]");
      assert.equal(input.concepts[1].body, "资料 [W2]");
      assert.deepEqual(input.concepts[1].webSources, ["W2"]);
      return JSON.stringify({
        items: input.concepts.map((c, i) => ({
          type: "short",
          prompt: "问题 " + i,
          options: [],
          answer: "答案",
          explanation: "条件",
          kind: "extension",
          sources: ["S1"],
          webSources: c.webSources,
          concepts: [c.id],
        })),
      });
    },
  );
  const cj = combined.store.create(
    doc.id,
    "exercise",
    {
      start: 1,
      end: 1,
      extrapolate: true,
      types: ["short"],
      count: 2,
      conceptIds: concepts,
    },
    config,
  );
  await combined.run(cj.id);
  assert.equal(
    combined.store.job(cj.id).status,
    "complete",
    combined.store.job(cj.id).error,
  );
  const backup = path.join(dir, "test.studybackup");
  await lib.exportBackup(backup);
  const restored = await restoreBackup(backup, path.join(dir, "restored"));
  restored.close();
});
