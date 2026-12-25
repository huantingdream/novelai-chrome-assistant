import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_PROVIDER_PRESETS,
  aiOriginPattern,
  buildSystemPrompt,
  buildUserPrompt,
  convertNaturalToPrompt,
  fetchAiModels,
  isLocalAiHost,
  normalizeAiBaseUrl,
  parseAiPromptResponse,
  resolveEndpointUrl,
  resolveModelsUrl,
  stripThinking,
  testAiProfile,
} from "../src/ai.ts";

test("normalizeAiBaseUrl & aiOriginPattern validate schemes and strip ports", () => {
  assert.equal(
    normalizeAiBaseUrl("https://api.deepseek.com/v1/"),
    "https://api.deepseek.com/v1",
  );
  assert.equal(
    normalizeAiBaseUrl("http://localhost:11434/v1/"),
    "http://localhost:11434/v1",
  );
  assert.equal(
    normalizeAiBaseUrl("http://127.0.0.1:1234/v1"),
    "http://127.0.0.1:1234/v1",
  );
  assert.equal(
    aiOriginPattern("http://localhost:11434/v1"),
    "http://localhost/*",
  );
  assert.equal(
    aiOriginPattern("https://openrouter.ai:8443/api/v1"),
    "https://openrouter.ai/*",
  );
  assert.equal(isLocalAiHost("localhost"), true);
  assert.equal(isLocalAiHost("127.0.0.1"), true);
  assert.equal(isLocalAiHost("api.openai.com"), false);

  assert.throws(() => normalizeAiBaseUrl("http://api.openai.com/v1"), /HTTPS/);
  assert.throws(
    () => normalizeAiBaseUrl("https://user:pass@api.openai.com/v1"),
    /账号密码/,
  );
  assert.throws(
    () => normalizeAiBaseUrl("https://api.openai.com/v1?key=123"),
    /查询参数/,
  );
  assert.throws(() => normalizeAiBaseUrl("not-a-url"), /无效/);
});

test("resolveEndpointUrl & resolveModelsUrl support OpenAI, Gemini, and Claude", () => {
  assert.equal(
    resolveEndpointUrl("openai", "https://api.openai.com", "gpt-4o-mini"),
    "https://api.openai.com/v1/chat/completions",
  );
  assert.equal(
    resolveEndpointUrl(
      "openai",
      "https://api.deepseek.com/v1",
      "deepseek-chat",
    ),
    "https://api.deepseek.com/v1/chat/completions",
  );
  assert.equal(
    resolveEndpointUrl(
      "openai",
      "https://proxy.example.com/custom/chat/completions",
      "gpt-4o",
    ),
    "https://proxy.example.com/custom/chat/completions",
  );
  assert.equal(
    resolveEndpointUrl(
      "gemini",
      "https://generativelanguage.googleapis.com/v1beta",
      "models/gemini-2.5-flash",
    ),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
  );
  assert.equal(
    resolveEndpointUrl(
      "claude",
      "https://api.anthropic.com/v1",
      "claude-sonnet-4-20250514",
    ),
    "https://api.anthropic.com/v1/messages",
  );

  assert.equal(
    resolveModelsUrl("openai", "https://api.openai.com/v1/chat/completions"),
    "https://api.openai.com/v1/models",
  );
  assert.equal(
    resolveModelsUrl(
      "gemini",
      "https://generativelanguage.googleapis.com/v1beta",
    ),
    "https://generativelanguage.googleapis.com/v1beta/models",
  );
  assert.equal(
    resolveModelsUrl("claude", "https://api.anthropic.com/v1"),
    "https://api.anthropic.com/v1/models",
  );
});

test("buildSystemPrompt supports V4/V4.5/V5 hybrid, V5 enhanced, and refine mode", () => {
  const v5Sys = buildSystemPrompt(
    {
      input: "雨夜霓虹少女",
      mode: "generate",
      style: "cinematic",
      syntax: "nai_v5",
      includeNegative: true,
      splitCharacters: true,
    },
    "Avoid watermark tags",
  );
  assert.match(v5Sys, /V4 \/ V4\.5 \/ V5/);
  assert.match(v5Sys, /NovelAI V5/);
  assert.match(v5Sys, /Multi-Character Splitting \(ENABLED\)/);
  assert.match(v5Sys, /Avoid watermark tags/);

  const refineUser = buildUserPrompt({
    input: "把头发改成银发",
    mode: "refine",
    style: "auto",
    syntax: "nai_v4",
    includeNegative: false,
    splitCharacters: false,
    draft: {
      prompt: "1girl, red hair, sunset",
      negative: "lowres",
      roles: [{ name: "主角", prompt: "red hair", negative: "" }],
    },
  });
  assert.match(refineUser, /1girl, red hair, sunset/);
  assert.match(refineUser, /把头发改成银发/);
});

test("parseAiPromptResponse handles clean JSON, fenced JSON, thinking tags, and plain fallback", () => {
  assert.equal(stripThinking("<think>reasoning here</think>\nhello"), "hello");

  const fenced =
    '<think>let me plan</think>\n```json\n{"positive":"1girl, silver hair, 1.2::rain::","negative":"bad anatomy","roles":[{"name":"银发少女","prompt":"girl, silver hair, red eyes","negative":"blurry"}],"summary":"雨夜构图"}\n```';
  const parsed = parseAiPromptResponse(fenced, {
    includeNegative: true,
    splitCharacters: true,
  });
  assert.equal(parsed.positive, "1girl, silver hair, 1.2::rain::");
  assert.equal(parsed.negative, "bad anatomy");
  assert.equal(parsed.roles.length, 1);
  assert.equal(parsed.roles[0].name, "银发少女");
  assert.equal(parsed.roles[0].prompt, "girl, silver hair, red eyes");
  assert.equal(parsed.summary, "雨夜构图");

  // Respects includeNegative=false & splitCharacters=false
  const stripped = parseAiPromptResponse(fenced, {
    includeNegative: false,
    splitCharacters: false,
  });
  assert.equal(stripped.negative, "");
  assert.deepEqual(stripped.roles, []);

  // Embedded JSON in prose
  const prose =
    'Here is your result:\n{"positive": "1boy, rooftop, sunset", "negative": "", "roles": [], "summary": "黄昏天台"}\nHope this helps!';
  const fromProse = parseAiPromptResponse(prose);
  assert.equal(fromProse.positive, "1boy, rooftop, sunset");

  // Plain text fallback for weak local models
  const plain = parseAiPromptResponse(
    "positive: 1girl, cherry blossoms, soft lighting",
  );
  assert.equal(plain.positive, "1girl, cherry blossoms, soft lighting");
  assert.deepEqual(plain.roles, []);

  assert.throws(() => parseAiPromptResponse("   "), /为空/);
});

test("convertNaturalToPrompt works across OpenAI, Gemini, and Claude protocols", async () => {
  const calls: { url: string; headers: Record<string, string>; body: any }[] =
    [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, headers, body });

    if (url.includes("/chat/completions")) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  positive: "1girl, neon rain, 1.2::transparent umbrella::",
                  negative: "lowres, watermark",
                  roles: [
                    {
                      name: "银发少女",
                      prompt: "girl, silver hair, red eyes",
                      negative: "",
                    },
                  ],
                  summary: "雨夜霓虹少女",
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes(":generateContent")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: "internal thought", thought: true },
                  {
                    text: JSON.stringify({
                      positive: "floating castle above clouds, golden sunrise",
                      negative: "blurry",
                      roles: [],
                      summary: "云海古堡",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("/messages")) {
      return new Response(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                positive: "2girls, school rooftop, golden hour",
                negative: "bad hands",
                roles: [],
                summary: "天台双人",
              }),
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const baseReq = {
    input: "雨夜霓虹少女",
    mode: "generate" as const,
    style: "cinematic" as const,
    syntax: "nai_v5" as const,
    includeNegative: true,
    splitCharacters: true,
  };

  // 1. OpenAI (local Ollama without API key allowed)
  const openaiRes = await convertNaturalToPrompt(
    {
      protocol: "openai",
      baseUrl: "http://localhost:11434/v1",
      model: "qwen2.5:7b",
    },
    "",
    baseReq,
    mockFetch,
  );
  assert.equal(
    openaiRes.positive,
    "1girl, neon rain, 1.2::transparent umbrella::",
  );
  assert.equal(openaiRes.roles.length, 1);
  assert.equal(calls[0].headers.authorization, undefined);

  // 2. Gemini native
  const geminiRes = await convertNaturalToPrompt(
    {
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-2.5-flash",
    },
    "gem-secret",
    baseReq,
    mockFetch,
  );
  assert.equal(
    geminiRes.positive,
    "floating castle above clouds, golden sunrise",
  );
  assert.equal(calls[1].headers["x-goog-api-key"], "gem-secret");
  assert.equal(
    calls[1].body.generationConfig.responseMimeType,
    "application/json",
  );

  // 3. Claude native
  const claudeRes = await convertNaturalToPrompt(
    {
      protocol: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-4-20250514",
    },
    "sk-ant-test",
    baseReq,
    mockFetch,
  );
  assert.equal(claudeRes.positive, "2girls, school rooftop, golden hour");
  assert.equal(calls[2].headers["x-api-key"], "sk-ant-test");
  assert.equal(calls[2].headers["anthropic-version"], "2023-06-01");
});

test("testAiProfile & fetchAiModels handle auth errors and model filtering", async () => {
  const errFetch = (async () =>
    new Response(JSON.stringify({ error: { message: "Invalid key" } }), {
      status: 401,
    })) as typeof fetch;

  await assert.rejects(
    () =>
      testAiProfile(
        {
          protocol: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
        },
        "bad-key",
        errFetch,
      ),
    /认证失败 \(401\)/,
  );

  await assert.rejects(
    () =>
      testAiProfile(
        {
          protocol: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
        },
        "",
        errFetch,
      ),
    /API Key/,
  );

  const geminiModelsFetch = (async () =>
    new Response(
      JSON.stringify({
        models: [
          {
            name: "models/gemini-2.5-flash",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/embedding-001",
            supportedGenerationMethods: ["embedContent"],
          },
          {
            name: "models/gemini-2.5-pro",
            supportedGenerationMethods: ["generateContent"],
          },
        ],
      }),
      { status: 200 },
    )) as typeof fetch;

  const models = await fetchAiModels(
    {
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    },
    "gem-key",
    geminiModelsFetch,
  );
  assert.deepEqual(models, ["gemini-2.5-flash", "gemini-2.5-pro"]);
});

test("OpenAI GPT-5/reasoning models use max_completion_tokens and auto-adapt on HTTP 400", async () => {
  // 1. Known GPT-5 / o-series model uses max_completion_tokens upfront without temperature
  const gpt5Bodies: any[] = [];
  const gpt5Fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    gpt5Bodies.push(JSON.parse(String(init?.body)));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "OK" } }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const gpt5Test = await testAiProfile(
    {
      protocol: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5-mini",
    },
    "sk-test",
    gpt5Fetch,
  );
  assert.equal(gpt5Test.ok, true);
  assert.equal(gpt5Bodies.length, 1);
  assert.equal("max_tokens" in gpt5Bodies[0], false);
  assert.equal("temperature" in gpt5Bodies[0], false);
  assert.ok(gpt5Bodies[0].max_completion_tokens >= 512);

  // 2. Custom/aliased model that rejects max_tokens then temperature adapts transparently
  const fallbackBodies: any[] = [];
  const fallbackFetch = (async (
    _url: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const body = JSON.parse(String(init?.body));
    fallbackBodies.push(body);
    if ("max_tokens" in body) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
          },
        }),
        { status: 400 },
      );
    }
    if ("temperature" in body) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              "Unsupported value: 'temperature' does not support 0.7 with this model. Only the default (1) value is supported.",
          },
        }),
        { status: 400 },
      );
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                positive: "1girl, starry sky, soft glow",
                negative: "lowres",
                roles: [],
                summary: "星空少女",
              }),
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const res = await convertNaturalToPrompt(
    {
      protocol: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "custom-reasoning-alias",
    },
    "sk-test",
    {
      input: "星空下的少女",
      mode: "generate",
      style: "auto",
      syntax: "nai_v5",
      includeNegative: true,
      splitCharacters: false,
    },
    fallbackFetch,
  );
  assert.equal(res.positive, "1girl, starry sky, soft glow");
  assert.equal(fallbackBodies.length, 3);
  assert.ok("max_tokens" in fallbackBodies[0]);
  assert.ok("max_completion_tokens" in fallbackBodies[1]);
  assert.equal("temperature" in fallbackBodies[2], false);
  assert.ok(fallbackBodies[2].max_completion_tokens >= 4096);
});

test("Grok (xAI) preset, max_completion_tokens reasoning budget, 400 fallback, and model filtering", async () => {
  const grokPreset = AI_PROVIDER_PRESETS.find((p) => p.id === "grok");
  assert.ok(grokPreset);
  assert.equal(grokPreset.label, "Grok (xAI)");
  assert.equal(grokPreset.protocol, "openai");
  assert.equal(grokPreset.baseUrl, "https://api.x.ai/v1");
  assert.equal(
    resolveEndpointUrl("openai", "https://api.x.ai", grokPreset.model),
    "https://api.x.ai/v1/chat/completions",
  );
  assert.equal(
    resolveModelsUrl("openai", "https://api.x.ai/v1"),
    "https://api.x.ai/v1/models",
  );
  assert.equal(aiOriginPattern("https://api.x.ai/v1"), "https://api.x.ai/*");

  // 1. Non-reasoning Grok model uses max_completion_tokens + temperature without inflated test budget
  const seenBodies: any[] = [];
  const grokFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    seenBodies.push(JSON.parse(String(init?.body)));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "OK" } }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  await testAiProfile(
    {
      protocol: "openai",
      baseUrl: "https://api.x.ai/v1",
      model: "grok-4.20-non-reasoning",
    },
    "xai-test",
    grokFetch,
  );
  assert.equal("max_tokens" in seenBodies[0], false);
  assert.equal(seenBodies[0].max_completion_tokens, 32);
  assert.equal(seenBodies[0].temperature, 0);

  // 2. Reasoning Grok models (grok-4.3 / grok-3-mini / openrouter x-ai/grok-4.7) boost max_completion_tokens
  await testAiProfile(
    {
      protocol: "openai",
      baseUrl: "https://api.x.ai/v1",
      model: "grok-4.3",
    },
    "xai-test",
    grokFetch,
  );
  assert.equal("max_tokens" in seenBodies[1], false);
  assert.ok(seenBodies[1].max_completion_tokens >= 1024);
  assert.equal(seenBodies[1].temperature, 0);

  await testAiProfile(
    {
      protocol: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "x-ai/grok-3-mini",
    },
    "sk-or-test",
    grokFetch,
  );
  assert.equal("max_tokens" in seenBodies[2], false);
  assert.ok(seenBodies[2].max_completion_tokens >= 1024);

  // 3. xAI-style gRPC 400 error wording ("Argument not supported on this model: temperature") adapts automatically
  const adaptBodies: any[] = [];
  const adaptFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    adaptBodies.push(body);
    if ("temperature" in body) {
      return new Response(
        JSON.stringify({
          error: "Argument not supported on this model: temperature",
        }),
        { status: 400 },
      );
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              reasoning_content: "internal chain of thought",
              content: JSON.stringify({
                positive: "1girl, cyberpunk alley, neon rain",
                negative: "lowres",
                roles: [],
                summary: "赛博霓虹少女",
              }),
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const res = await convertNaturalToPrompt(
    {
      protocol: "openai",
      baseUrl: "https://api.x.ai/v1",
      model: "grok-4.7",
    },
    "xai-test",
    {
      input: "赛博朋克霓虹雨巷少女",
      mode: "generate",
      style: "cinematic",
      syntax: "nai_v5",
      includeNegative: true,
      splitCharacters: false,
    },
    adaptFetch,
  );
  assert.equal(res.positive, "1girl, cyberpunk alley, neon rain");
  assert.equal(adaptBodies.length, 2);
  assert.equal("temperature" in adaptBodies[0], true);
  assert.equal("temperature" in adaptBodies[1], false);
  assert.ok(adaptBodies[1].max_completion_tokens >= 4096);

  // 4. xAI /v1/models filters out image/video/voice models when text chat models exist
  const xaiModelsFetch = (async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: "grok-4.20-non-reasoning" },
          { id: "grok-4.3" },
          { id: "grok-4.7" },
          { id: "grok-imagine-image-2.0" },
          { id: "grok-imagine-video-1.5" },
          { id: "grok-2-image-1212" },
          { id: "grok-voice-latest" },
        ],
      }),
      { status: 200 },
    )) as typeof fetch;

  const models = await fetchAiModels(
    { protocol: "openai", baseUrl: "https://api.x.ai/v1" },
    "xai-test",
    xaiModelsFetch,
  );
  assert.deepEqual(models, ["grok-4.20-non-reasoning", "grok-4.3", "grok-4.7"]);
});
