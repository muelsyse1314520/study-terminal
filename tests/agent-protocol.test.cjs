const test = require("node:test"),
  assert = require("node:assert/strict");
const { completion } = require("../desktop/provider.cjs");
const {
  describeModel,
  reasoningParameters,
} = require("../desktop/model-catalog.cjs");
const { readResponse } = require("../desktop/agent-response.cjs");
test("关闭联网不会发送搜索工具，但保留真实推理设置", () => {
  const { requestPlan } = require("../desktop/native-tools.cjs");
  const plan = requestPlan(
    {
      endpoint: "https://api.deepseek.com/chat/completions",
      model: "deepseek-flash",
      reasoning: "high",
    },
    [],
    { search: false },
  );
  assert.equal(plan.body.tools, undefined);
  assert.equal(plan.body.enable_search, undefined);
  assert.equal(plan.body.reasoning_effort, "high");
});
test("百炼流式响应保留来源与用量；连接截断不得当成完整答案", async () => {
  const chunks = [
    {
      output: {
        search_info: {
          search_results: [{ title: "论文", url: "https://example.org/paper" }],
        },
        choices: [
          { message: { content: [{ text: "中文" }] }, finish_reason: "null" },
        ],
      },
    },
    {
      output: {
        choices: [
          { message: { content: [{ text: "答案" }] }, finish_reason: "stop" },
        ],
      },
    },
    {
      usage: {
        input_tokens: 4,
        output_tokens: 8,
        x_tools: { search: { count: 1 } },
      },
    },
  ];
  const body =
    chunks.map((c) => "data: " + JSON.stringify(c) + "\r\n\r\n").join("") +
    "data: [DONE]\r\n\r\n";
  let request;
  const r = await completion(
    {
      endpoint:
        "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
      model: "qwen3.5-plus",
      reasoning: "high",
    },
    [],
    { search: true, detailed: true },
    async (u, o) => {
      request = JSON.parse(o.body);
      assert.equal(
        u,
        "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
      );
      assert.equal(o.headers["X-DashScope-SSE"], "enable");
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  );
  assert.equal(r.answer, "中文答案");
  assert.equal(r.run.webSources[0].title, "论文");
  assert.equal(r.run.usage.outputTokens, 8);
  assert.equal(request.parameters.incremental_output, true);
  assert.equal(request.parameters.enable_search, true);
  assert.equal(request.parameters.thinking_budget, 16384);
  await assert.rejects(
    readResponse(
      new Response('data: {"choices":[{"delta":{"content":"半句话"}}]}\n\n', {
        headers: { "content-type": "text/event-stream" },
      }),
    ),
    /不完整/,
  );
});
test("Responses 搜索切换正确路由与参数，并解析独立引用", async () => {
  let sent, url;
  const r = await completion(
    {
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-5",
      reasoning: "high",
    },
    [{ role: "user", content: "资料" }],
    { search: true, detailed: true },
    async (u, o) => {
      url = u;
      sent = JSON.parse(o.body);
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [
            {
              type: "web_search_call",
              status: "completed",
              action: {
                sources: [{ url: "https://example.org/", title: "资料" }],
              },
            },
            {
              type: "message",
              content: [{ type: "output_text", text: "回答", annotations: [] }],
            },
          ],
        }),
      };
    },
  );
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.deepEqual(sent.reasoning, { effort: "high" });
  assert.deepEqual(r.run.parameters.reasoning, sent.reasoning);
  assert.equal(sent.store, false);
  assert.equal(r.run.search.status, "used");
});
test("DeepSeek 原生搜索发送真实推理参数并返回搜索证据、引用与用量", async () => {
  const config = {
    endpoint: "https://api.deepseek.com/chat/completions",
    model: "deepseek-flash",
    reasoning: "max",
    key: "TEST",
  };
  let request;
  const result = await completion(
    config,
    [{ role: "user", content: "最新资料" }],
    { search: true, detailed: true },
    async (url, opt) => {
      request = JSON.parse(opt.body);
      return {
        ok: true,
        json: async () => ({
          model: "deepseek-flash",
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: "最新研究。",
                reasoning_content: "private reasoning",
                annotations: [
                  {
                    type: "url_citation",
                    url_citation: {
                      url: "https://example.org/paper",
                      title: "论文",
                      start_index: 0,
                      end_index: 5,
                    },
                  },
                ],
                server_tool_calls: [
                  {
                    calls: [
                      {
                        type: "deepseek_web_search",
                        status: "completed",
                        sources: [
                          {
                            url: "https://example.org/paper",
                            title: "论文",
                            snippet: "研究摘要",
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          ],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 30,
            completion_tokens_details: { reasoning_tokens: 20 },
            server_tool_use: { tool_search: 1 },
          },
        }),
      };
    },
  );
  assert.deepEqual(request.thinking, { type: "enabled" });
  assert.equal(request.reasoning_effort, "max");
  assert.ok(request.tools.some((t) => t.type === "deepseek_web_search"));
  assert.equal(result.answer, "最新研究。");
  assert.equal(result.run.search.status, "used");
  assert.equal(result.run.webSources[0].url, "https://example.org/paper");
  assert.equal(result.run.usage.reasoningTokens, 20);
  assert.ok(!JSON.stringify(result).includes("private reasoning"));
});
test("国产模型采用实际 effort / 预算 / 开关，中转协议必须显式配置", () => {
  const qwen = {
    endpoint:
      "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    model: "qwen3.5-plus",
    reasoning: "high",
  };
  assert.deepEqual(reasoningParameters(qwen), {
    enable_thinking: true,
    thinking_budget: 16384,
  });
  assert.deepEqual(reasoningParameters({ ...qwen, reasoning: "none" }), {
    enable_thinking: false,
  });
  const glm = {
    endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    model: "glm-4.7",
    reasoning: "enabled",
  };
  assert.deepEqual(reasoningParameters(glm), { thinking: { type: "enabled" } });
  assert.deepEqual(describeModel(glm.endpoint, glm.model).levels, [
    "default",
    "none",
    "enabled",
  ]);
  assert.deepEqual(
    reasoningParameters({
      endpoint: "https://relay.example/v1/chat/completions",
      model: "deepseek-flash",
      adapter: "deepseek",
      reasoning: "high",
    }),
    { thinking: { type: "enabled" }, reasoning_effort: "high" },
  );
});
test("搜索未发生不会冒充已联网；不支持协议不发请求且禁止危险网页地址", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: "无需查询",
              annotations: [
                {
                  type: "url_citation",
                  url_citation: { url: "javascript:alert(1)", title: "危险" },
                },
              ],
            },
          },
        ],
      }),
    };
  };
  await assert.rejects(
    completion(
      { endpoint: "https://unknown.test/v1/chat/completions", model: "x" },
      [],
      { search: true, detailed: true },
      fetcher,
    ),
    /搜索|联网/,
  );
  assert.equal(calls, 0);
  const result = await completion(
    {
      endpoint: "https://api.deepseek.com/chat/completions",
      model: "deepseek-flash",
    },
    [],
    { search: true, detailed: true },
    fetcher,
  );
  assert.equal(result.run.search.status, "not_reported");
  assert.deepEqual(result.run.webSources, []);
});
