import { z } from "zod";

export const aiProtocol = z.enum(["openai", "gemini", "claude"]);
export type AiProtocol = z.infer<typeof aiProtocol>;

export const aiStyle = z.enum([
  "auto",
  "anime",
  "cel",
  "painterly",
  "cinematic",
  "watercolor",
]);
export type AiStyle = z.infer<typeof aiStyle>;

export const aiSyntax = z.enum(["nai_v4", "nai_v5", "danbooru"]);
export type AiSyntax = z.infer<typeof aiSyntax>;

export const aiMode = z.enum(["generate", "refine"]);
export type AiMode = z.infer<typeof aiMode>;

export const aiProfileSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(60),
  protocol: aiProtocol,
  baseUrl: z.string().trim().min(1).max(500),
  model: z.string().trim().min(1).max(160),
  rememberKey: z.boolean(),
  temperature: z.number().min(0).max(2).optional(),
  customSystemPrompt: z.string().max(4000).optional(),
  createdAt: z.number().int().positive().optional(),
  updatedAt: z.number().int().positive().optional(),
});

export type AiProfile = z.infer<typeof aiProfileSchema>;
export type AiProfileView = AiProfile & { hasKey: boolean };

export interface AiRoleResult {
  name: string;
  prompt: string;
  negative: string;
}

export interface AiDraftContext {
  prompt: string;
  negative: string;
  roles: { name: string; prompt: string; negative: string }[];
}

export interface AiConvertRequest {
  input: string;
  mode: AiMode;
  style: AiStyle;
  syntax: AiSyntax;
  includeNegative: boolean;
  splitCharacters: boolean;
  draft?: AiDraftContext;
}

export interface AiConvertResult {
  positive: string;
  negative: string;
  roles: AiRoleResult[];
  summary: string;
  model: string;
  elapsedMs: number;
}

export interface AiProviderPreset {
  id: string;
  label: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  local?: boolean;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    id: "gemini",
    label: "Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
  },
  {
    id: "claude",
    label: "Claude",
    protocol: "claude",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-20250514",
  },
  {
    id: "grok",
    label: "Grok (xAI)",
    protocol: "openai",
    baseUrl: "https://api.x.ai/v1",
    model: "grok-4.20-non-reasoning",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-72B-Instruct",
  },
  {
    id: "ollama",
    label: "本地 Ollama",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:7b",
    local: true,
  },
];

export const AI_PROTOCOL_LABELS: Record<AiProtocol, string> = {
  openai: "OpenAI 兼容",
  gemini: "Google Gemini 原生",
  claude: "Anthropic Claude 原生",
};

export const AI_STYLE_LABELS: Record<AiStyle, string> = {
  auto: "自动跟随描述",
  anime: "精细日系二次元",
  cel: "清透赛璐璐动画",
  painterly: "厚涂插画质感",
  cinematic: "电影感强光影",
  watercolor: "柔和轻水彩",
};

export const AI_SYNTAX_LABELS: Record<AiSyntax, string> = {
  nai_v4: "V4 / V4.5 / V5 混合（推荐）",
  nai_v5: "V5 自然语言增强",
  danbooru: "纯 Danbooru 标签",
};

export function isLocalAiHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

export function normalizeAiBaseUrl(raw: string, protocol?: AiProtocol): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    if (protocol === "gemini")
      return "https://generativelanguage.googleapis.com/v1beta";
    if (protocol === "claude") return "https://api.anthropic.com/v1";
    return "https://api.openai.com/v1";
  }
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw Error(
      "接口地址格式无效，请填写完整 URL（如 https://api.openai.com/v1）",
    );
  }
  if (u.username || u.password) throw Error("接口地址中不能包含账号密码");
  const isLocal = isLocalAiHost(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal)) {
    throw Error(
      "远程接口仅支持 HTTPS；本地模型仅支持 http://localhost 或 127.0.0.1",
    );
  }
  if (u.search || u.hash) throw Error("接口地址请不要附带查询参数或锚点");
  return u.href.replace(/\/+$/, "");
}

export function aiOriginPattern(baseUrl: string): string {
  const u = new URL(normalizeAiBaseUrl(baseUrl));
  return `${u.protocol}//${u.hostname}/*`;
}

function cleanGeminiModel(model: string): string {
  return model.trim().replace(/^models\//i, "");
}

export function resolveEndpointUrl(
  protocol: AiProtocol,
  baseUrl: string,
  model: string,
): string {
  const base = normalizeAiBaseUrl(baseUrl, protocol);
  const u = new URL(base);
  const path = u.pathname.replace(/\/+$/, "");
  if (protocol === "openai") {
    if (/\/chat\/completions$/i.test(path)) return base;
    if (!path) return `${base}/v1/chat/completions`;
    return `${base}/chat/completions`;
  }
  if (protocol === "gemini") {
    if (/:generateContent$/i.test(path)) return base;
    const m = encodeURIComponent(cleanGeminiModel(model));
    if (!path) return `${base}/v1beta/models/${m}:generateContent`;
    if (/\/models$/i.test(path)) return `${base}/${m}:generateContent`;
    return `${base}/models/${m}:generateContent`;
  }
  // claude
  if (/\/messages$/i.test(path)) return base;
  if (!path) return `${base}/v1/messages`;
  return `${base}/messages`;
}

export function resolveModelsUrl(
  protocol: AiProtocol,
  baseUrl: string,
): string {
  const base = normalizeAiBaseUrl(baseUrl, protocol);
  const u = new URL(base);
  const path = u.pathname.replace(/\/+$/, "");
  if (protocol === "openai") {
    const stripped = base.replace(/\/chat\/completions$/i, "");
    const sp = new URL(stripped).pathname.replace(/\/+$/, "");
    if (!sp) return `${stripped}/v1/models`;
    if (/\/models$/i.test(sp)) return stripped;
    return `${stripped}/models`;
  }
  if (protocol === "gemini") {
    const stripped = base.replace(
      /\/models(?:\/[^/]+)?(?::generateContent)?$/i,
      "",
    );
    const sp = new URL(stripped).pathname.replace(/\/+$/, "");
    if (!sp) return `${stripped}/v1beta/models`;
    return `${stripped}/models`;
  }
  const stripped = base.replace(/\/messages$/i, "");
  const sp = new URL(stripped).pathname.replace(/\/+$/, "");
  if (!sp) return `${stripped}/v1/models`;
  if (/\/models$/i.test(sp)) return stripped;
  return `${stripped}/models`;
}

const STYLE_HINTS: Record<AiStyle, string> = {
  auto: "Match the artistic style naturally implied by the user's description.",
  anime:
    "Target a refined modern Japanese anime illustration style (crisp linework, expressive eyes, clean shading, detailed hair and fabrics).",
  cel: "Target a clean anime cel-shaded style (bright clarity, sharp shadows, vibrant palette, key-visual feel).",
  painterly:
    "Target a rich painterly / semi-impasto illustration style (visible brushwork, atmospheric depth, layered lighting, textured rendering).",
  cinematic:
    "Target a cinematic anime film aesthetic (dramatic rim lighting, depth of field, atmospheric haze, expressive camera framing).",
  watercolor:
    "Target a soft luminous watercolor anime style (delicate washes, airy pastel highlights, gentle edges, storybook atmosphere).",
};

const SYNTAX_HINTS: Record<AiSyntax, string> = {
  nai_v4:
    "Use NovelAI Diffusion V4 / V4.5 / V5 hybrid style: comma-separated English Danbooru tags as the backbone, complemented by concise natural-English descriptive phrases for complex actions, spatial layout, or lighting. Use numeric weighting syntax like `1.2::key detail::` or `0.8::subtle element::` sparingly only for truly important emphasis (avoid legacy V3 curly braces {{{}}}).",
  nai_v5:
    "Optimize specifically for NovelAI V5's enhanced natural language understanding: weave vivid, cohesive natural English visual descriptions (explicit spatial relationships, subtle expressions, lighting physics, fabric/surface textures, and camera framing) together with essential canonical Danbooru anchor tags and light `1.2::detail::` numeric weights where helpful.",
  danbooru:
    "Use clean, standard comma-separated English Danbooru tags only (compatible with V4 / V4.5 / V5). Keep tags concise, canonical, and ordered from subject/composition to details, background, and lighting. Use `1.2::tag::` weighting only sparingly.",
};

export function buildSystemPrompt(
  req: AiConvertRequest,
  customSystemPrompt?: string,
): string {
  const lines = [
    "You are an expert NovelAI Diffusion V4 / V4.5 / V5 prompt engineer.",
    "Convert the user's natural language request (often in Chinese or mixed Chinese/English) into high-craft English prompts optimized for NovelAI V4 / V4.5 / V5.",
    "",
    "Core Rules:",
    "1. All generated prompt fields (`positive`, `negative`, and each role's `prompt`/`negative`) MUST be in English only. Never leave Chinese characters inside prompt fields.",
    `2. Prompt Syntax: ${SYNTAX_HINTS[req.syntax]}`,
    `3. Visual Style: ${STYLE_HINTS[req.style]}`,
    "4. Focus on concrete visual cues: subject count (`1girl`, `2girls`, `1boy`, `no humans`), framing/camera angle, pose & expression, hair/eyes/clothing details, setting/background, lighting, mood, and color palette. Avoid abstract non-visual story narration.",
    "5. Do not add generic spam tags unless genuinely helpful; keep prompts focused, vivid, and well-structured.",
    req.splitCharacters
      ? "6. Multi-Character Splitting (ENABLED): Put overall subject count (e.g. `1girl`, `2girls`, `1boy, 1girl`), composition/camera, scene/background, lighting, and overall style in `positive`. Put each distinct character's specific identity/appearance, hairstyle, eyes, outfit, pose, and expression into `roles` as separate items. When characters interact, you may use NovelAI V4/V4.5/V5 interaction prefixes (`source#action`, `target#action`, or `mutual#action`). If the scene has no human/character subjects (pure landscape/object), keep `roles` as an empty array `[]`."
      : "6. Multi-Character Splitting (DISABLED): Keep all subject, character, and scene descriptions unified inside `positive`, and return `roles` as an empty array `[]`.",
    req.includeNegative
      ? "7. Negative Prompt (ENABLED): Provide a targeted, concise English `negative` prompt tailored to avoid likely artifacts for this scene (e.g. unwanted anatomy issues, text/watermark, wrong atmosphere), without excessive bloat."
      : '7. Negative Prompt (DISABLED): Return an empty string `""` for `negative` (and empty `negative` in roles unless refining existing role negatives).',
    req.mode === "refine"
      ? "8. Refine / Expand Mode: You are given the user's existing NovelAI draft (`positive`, `negative`, `roles`) plus a modification instruction. Preserve the user's existing strengths, tags, and intent unless the instruction explicitly changes or removes them, and cleanly integrate the requested edits or enrichments."
      : "8. Generation Mode: Translate and visually expand the user's natural language idea into ready-to-generate NovelAI prompts.",
    "",
    "Output Format:",
    "Return ONLY a single valid JSON object (no markdown commentary outside JSON) with this exact schema:",
    "{",
    '  "positive": "English main prompt string",',
    '  "negative": "English undesired content string or empty string",',
    '  "roles": [',
    '    { "name": "Short Chinese character label", "prompt": "English character prompt", "negative": "" }',
    "  ],",
    '  "summary": "Brief 1-sentence Chinese summary of the prompt composition"',
    "}",
  ];

  const extra = customSystemPrompt?.trim();
  if (extra) {
    lines.push("", "User Custom Instructions:", extra);
  }
  return lines.join("\n");
}

export function buildUserPrompt(req: AiConvertRequest): string {
  const input = req.input.trim();
  if (req.mode === "refine" && req.draft) {
    const draftPayload = {
      positive: req.draft.prompt.trim(),
      negative: req.draft.negative.trim(),
      roles: req.draft.roles
        .filter((r) => r.prompt.trim() || r.negative.trim())
        .map((r, i) => ({
          name: r.name.trim() || `角色 ${i + 1}`,
          prompt: r.prompt.trim(),
          negative: r.negative.trim(),
        })),
    };
    return [
      "Current NovelAI page draft (JSON):",
      JSON.stringify(draftPayload, null, 2),
      "",
      "Modification / expansion instruction:",
      input ||
        "Optimize and enrich this prompt for NovelAI V4/V4.5/V5 while preserving the core idea.",
    ].join("\n");
  }
  return `User description:\n${input}`;
}

export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function cleanPromptText(val: unknown): string {
  if (typeof val !== "string") return "";
  return val
    .replace(/\r\n?/g, "\n")
    .replace(/^[`"']+|[`"']+$/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = stripThinking(raw);
  if (!cleaned) return null;

  // 1. Direct JSON parse
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {}

  // 2. Fenced code block ```json ... ``` or ``` ... ```
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
  }

  // 3. Extract first balanced {...} JSON object from surrounding prose
  const start = cleaned.indexOf("{");
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            const candidate = cleaned.slice(start, i + 1);
            try {
              const parsed = JSON.parse(candidate);
              if (
                parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
              ) {
                return parsed as Record<string, unknown>;
              }
            } catch {}
            break;
          }
        }
      }
    }
  }
  return null;
}

export function parseAiPromptResponse(
  raw: string,
  options?: { includeNegative?: boolean; splitCharacters?: boolean },
): Omit<AiConvertResult, "model" | "elapsedMs"> {
  const obj = extractJsonObject(raw);
  if (obj) {
    const positive = cleanPromptText(
      obj.positive ?? obj.prompt ?? obj.base_prompt ?? obj.main,
    );
    const negative =
      options?.includeNegative === false
        ? ""
        : cleanPromptText(
            obj.negative ??
              obj.uc ??
              obj.undesired_content ??
              obj.negative_prompt,
          );
    const rawRoles = Array.isArray(obj.roles)
      ? obj.roles
      : Array.isArray(obj.characters)
        ? obj.characters
        : [];
    const roles: AiRoleResult[] =
      options?.splitCharacters === false
        ? []
        : rawRoles
            .slice(0, 8)
            .map((item, idx) => {
              if (!item || typeof item !== "object") return null;
              const r = item as Record<string, unknown>;
              const p = cleanPromptText(r.prompt ?? r.positive);
              const n =
                options?.includeNegative === false
                  ? ""
                  : cleanPromptText(r.negative ?? r.uc);
              if (!p && !n) return null;
              const label =
                typeof r.name === "string" && r.name.trim()
                  ? r.name.trim().slice(0, 32)
                  : `角色 ${idx + 1}`;
              return { name: label, prompt: p, negative: n };
            })
            .filter((x): x is AiRoleResult => Boolean(x));

    const summary =
      typeof obj.summary === "string"
        ? obj.summary.trim().slice(0, 240)
        : typeof obj.note === "string"
          ? obj.note.trim().slice(0, 240)
          : "";

    if (positive || roles.length) {
      return { positive, negative, roles, summary };
    }
  }

  // Graceful fallback when a smaller/local model returns plain prompt text instead of JSON
  const fallback = cleanPromptText(
    stripThinking(raw)
      .replace(/^```[\w-]*\n?/, "")
      .replace(/\n?```$/, "")
      .replace(/^(?:positive|prompt)\s*[:：]\s*/i, ""),
  );
  if (!fallback) {
    throw Error("AI 返回内容为空，请重试或更换模型");
  }
  return {
    positive: fallback,
    negative: "",
    roles: [],
    summary: "模型未返回结构化 JSON，已自动提取为正向提示词",
  };
}

function extractApiError(status: number, bodyText: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText);
    detail =
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.detail ||
      (typeof parsed?.error === "string" ? parsed.error : "");
  } catch {
    detail = bodyText.trim().slice(0, 180);
  }
  const suffix = detail ? `：${detail.slice(0, 160)}` : "";
  if (status === 401) return `认证失败 (401)，请检查 API Key${suffix}`;
  if (status === 403)
    return `无权访问 (403)，请检查 Key 权限或模型配额${suffix}`;
  if (status === 404)
    return `接口或模型不存在 (404)，请检查 Base URL 与模型名${suffix}`;
  if (status === 429) return `请求频率或额度受限 (429)，请稍后重试${suffix}`;
  if (status >= 500) return `AI 服务端异常 (${status})，请稍后重试${suffix}`;
  return `AI 请求失败 (HTTP ${status})${suffix}`;
}

function isOpenAiReasoningModel(model: string): boolean {
  return /(?:^|\/)(?:o1|o3|o4|gpt-5)(?:$|[-._:])/i.test(model.trim());
}

function isXaiEndpoint(endpoint: string): boolean {
  try {
    const h = new URL(endpoint).hostname.toLowerCase();
    return h === "api.x.ai" || h.endsWith(".x.ai") || h === "api.grok.com";
  } catch {
    return false;
  }
}

function isGrokModel(model: string, endpoint: string): boolean {
  return (
    /(?:^|\/)grok(?:$|[-._:])/i.test(model.trim()) || isXaiEndpoint(endpoint)
  );
}

function isGrokReasoningModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  if (!/(?:^|\/)grok(?:$|[-._:])/.test(m)) return false;
  if (/non[-_.]?reasoning/.test(m)) return false;
  if (/reasoning/.test(m)) return true;
  if (/(?:^|\/)grok-3-mini(?:$|[-._:])/.test(m)) return true;
  if (/(?:^|\/)grok-(?:[4-9]|\d{2,})(?:$|[-._:])/.test(m)) return true;
  return false;
}

function isNonChatGrokModel(modelId: string): boolean {
  return /(?:^|\/)grok-(?:.*(?:image|video)|imagine-|voice-)/i.test(
    modelId.trim(),
  );
}

function adaptOpenAiBodyOn400(
  body: Record<string, unknown>,
  rawError: string,
): boolean {
  let changed = false;
  if (
    "max_tokens" in body &&
    /max_completion_tokens|['"`]?max_tokens['"`]?[\s\S]{0,40}(?:not\s+support|unsupported)|(?:not\s+support|unsupported)[\s\S]{0,40}['"`]?max_tokens['"`]?/i.test(
      rawError,
    )
  ) {
    const prev = Number(body.max_tokens) || 1024;
    delete body.max_tokens;
    body.max_completion_tokens = Math.max(prev, prev <= 64 ? 512 : 4096);
    changed = true;
  } else if (
    "max_completion_tokens" in body &&
    /['"`]?max_completion_tokens['"`]?[\s\S]{0,40}(?:not\s+support|unsupported|unknown|unrecognized)|(?:not\s+support|unsupported|unknown|unrecognized|invalid)[\s\S]{0,40}['"`]?max_completion_tokens['"`]?/i.test(
      rawError,
    )
  ) {
    const prev = Number(body.max_completion_tokens) || 1800;
    delete body.max_completion_tokens;
    body.max_tokens = Math.min(prev, 2048);
    changed = true;
  }
  if (
    "temperature" in body &&
    /temperature[\s\S]{0,80}(?:not\s+support|unsupported|only\s+the\s+default|not\s+allowed)|(?:not\s+support|unsupported|not\s+allowed)[\s\S]{0,40}temperature/i.test(
      rawError,
    )
  ) {
    delete body.temperature;
    changed = true;
  }
  return changed;
}

export async function callAiChat(params: {
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey: string;
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ text: string; elapsedMs: number }> {
  const fetcher = params.fetchImpl ?? fetch;
  const endpoint = resolveEndpointUrl(
    params.protocol,
    params.baseUrl,
    params.model,
  );
  const key = params.apiKey.trim();
  const isLocal = isLocalAiHost(new URL(endpoint).hostname);
  if (!key && !isLocal) {
    throw Error("请先在 AI 设置中填写 API Key");
  }

  const temp =
    typeof params.temperature === "number" &&
    Number.isFinite(params.temperature)
      ? Math.max(0, Math.min(2, params.temperature))
      : 0.7;
  const maxTokens = params.maxTokens ?? 1800;

  let headers: Record<string, string> = {
    "content-type": "application/json",
  };
  let body: Record<string, unknown>;

  if (params.protocol === "openai") {
    if (key) headers.authorization = `Bearer ${key}`;
    const openaiReasoning = isOpenAiReasoningModel(params.model);
    const grok = isGrokModel(params.model, endpoint);
    const grokReasoning = isGrokReasoningModel(params.model);
    body = {
      model: params.model.trim(),
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.user },
      ],
      ...(openaiReasoning
        ? {
            max_completion_tokens: Math.max(
              maxTokens,
              maxTokens <= 64 ? 512 : 4096,
            ),
          }
        : grok
          ? {
              temperature: temp,
              max_completion_tokens: grokReasoning
                ? Math.max(maxTokens, maxTokens <= 64 ? 1024 : 4096)
                : maxTokens,
            }
          : {
              temperature: temp,
              max_tokens: maxTokens,
            }),
    };
  } else if (params.protocol === "gemini") {
    if (key) headers["x-goog-api-key"] = key;
    body = {
      systemInstruction: {
        parts: [{ text: params.system }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: params.user }],
        },
      ],
      generationConfig: {
        temperature: temp,
        maxOutputTokens: maxTokens,
        ...(params.jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    };
  } else {
    // claude
    if (key) headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    body = {
      model: params.model.trim(),
      system: params.system,
      messages: [{ role: "user", content: params.user }],
      temperature: Math.min(1, temp),
      max_tokens: maxTokens,
    };
  }

  const started = Date.now();
  let rawBody = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      params.timeoutMs ?? 60_000,
    );
    let res: Response;
    try {
      res = await fetcher(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err?.name === "AbortError") {
        throw Error("AI 响应超时，请稍后重试或切换更快的模型");
      }
      throw Error(
        `无法连接到 AI 接口（${new URL(endpoint).host}），请检查网络、代理或服务是否启动`,
      );
    } finally {
      clearTimeout(timer);
    }

    rawBody = await res.text();
    if (res.ok) break;
    if (
      params.protocol === "openai" &&
      res.status === 400 &&
      attempt < 2 &&
      adaptOpenAiBodyOn400(body, rawBody)
    ) {
      continue;
    }
    throw Error(extractApiError(res.status, rawBody));
  }

  const elapsedMs = Math.max(1, Date.now() - started);

  let data: any;
  try {
    data = JSON.parse(rawBody);
  } catch {
    throw Error(
      "AI 接口返回的不是有效的 JSON 响应，请检查接口地址与协议是否匹配",
    );
  }

  let text = "";
  if (params.protocol === "openai") {
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      text = content
        .filter((p: any) => p?.type === "text" && typeof p?.text === "string")
        .map((p: any) => p.text)
        .join("\n");
    }
  } else if (params.protocol === "gemini") {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      text = parts
        .filter((p: any) => typeof p?.text === "string" && !p?.thought)
        .map((p: any) => p.text)
        .join("\n");
    }
    if (!text && data?.promptFeedback?.blockReason) {
      throw Error(`Gemini 拦截了该请求：${data.promptFeedback.blockReason}`);
    }
  } else {
    const blocks = data?.content;
    if (Array.isArray(blocks)) {
      text = blocks
        .filter((b: any) => b?.type === "text" && typeof b?.text === "string")
        .map((b: any) => b.text)
        .join("\n");
    }
  }

  if (!text.trim()) {
    if (
      params.protocol === "openai" &&
      data?.choices?.[0]?.finish_reason === "length"
    ) {
      throw Error(
        "AI 推理耗尽了输出额度导致正文为空，建议更换更轻快的对话模型或简化描述",
      );
    }
    throw Error("AI 返回内容为空，请确认模型支持文本对话生成");
  }
  return { text, elapsedMs };
}

export async function convertNaturalToPrompt(
  profile: Pick<
    AiProfile,
    "protocol" | "baseUrl" | "model" | "temperature" | "customSystemPrompt"
  >,
  apiKey: string,
  req: AiConvertRequest,
  fetchImpl?: typeof fetch,
): Promise<AiConvertResult> {
  if (req.mode === "generate" && !req.input.trim()) {
    throw Error("请输入你想生成的画面描述");
  }
  if (
    req.mode === "refine" &&
    !req.input.trim() &&
    !req.draft?.prompt.trim() &&
    !(req.draft?.roles?.length ?? 0)
  ) {
    throw Error("请先读取页面草稿或输入改写要求");
  }
  const system = buildSystemPrompt(req, profile.customSystemPrompt);
  const user = buildUserPrompt(req);
  const { text, elapsedMs } = await callAiChat({
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey,
    system,
    user,
    temperature: profile.temperature ?? 0.7,
    maxTokens: 2048,
    jsonMode: true,
    timeoutMs: 65_000,
    fetchImpl,
  });
  const parsed = parseAiPromptResponse(text, {
    includeNegative: req.includeNegative,
    splitCharacters: req.splitCharacters,
  });
  return {
    ...parsed,
    model: profile.model,
    elapsedMs,
  };
}

export async function testAiProfile(
  profile: Pick<AiProfile, "protocol" | "baseUrl" | "model">,
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; elapsedMs: number; reply: string }> {
  const { text, elapsedMs } = await callAiChat({
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey,
    system: "You are a connectivity test responder. Reply with OK only.",
    user: "Reply with OK.",
    temperature: 0,
    maxTokens: 32,
    jsonMode: false,
    timeoutMs: 20_000,
    fetchImpl,
  });
  return {
    ok: true,
    elapsedMs,
    reply: stripThinking(text).slice(0, 40) || "OK",
  };
}

export async function fetchAiModels(
  profile: Pick<AiProfile, "protocol" | "baseUrl">,
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<string[]> {
  const fetcher = fetchImpl ?? fetch;
  const endpoint = resolveModelsUrl(profile.protocol, profile.baseUrl);
  const key = apiKey.trim();
  const isLocal = isLocalAiHost(new URL(endpoint).hostname);
  if (!key && !isLocal) {
    throw Error("请先填写 API Key 再拉取模型列表");
  }
  const headers: Record<string, string> = {};
  if (profile.protocol === "openai") {
    if (key) headers.authorization = `Bearer ${key}`;
  } else if (profile.protocol === "gemini") {
    if (key) headers["x-goog-api-key"] = key;
  } else {
    if (key) headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let res: Response;
  try {
    res = await fetcher(endpoint, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === "AbortError") throw Error("拉取模型列表超时");
    throw Error("无法连接到模型列表接口，请手动输入模型名称");
  } finally {
    clearTimeout(timer);
  }
  const rawBody = await res.text();
  if (!res.ok) {
    throw Error(extractApiError(res.status, rawBody));
  }
  let data: any;
  try {
    data = JSON.parse(rawBody);
  } catch {
    throw Error("模型列表返回格式无法解析，请手动输入模型名称");
  }

  const ids: string[] = [];
  if (profile.protocol === "gemini" && Array.isArray(data?.models)) {
    for (const m of data.models) {
      if (
        Array.isArray(m?.supportedGenerationMethods) &&
        !m.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }
      if (typeof m?.name === "string") {
        ids.push(cleanGeminiModel(m.name));
      }
    }
  } else if (Array.isArray(data?.data)) {
    for (const m of data.data) {
      if (typeof m?.id === "string" && m.id.trim()) ids.push(m.id.trim());
    }
  } else if (Array.isArray(data?.models)) {
    for (const m of data.models) {
      if (typeof m?.id === "string") ids.push(m.id.trim());
      else if (typeof m?.name === "string") ids.push(m.name.trim());
    }
  }

  const unique = [...new Set(ids)].sort((a, b) => a.localeCompare(b));
  const filtered =
    profile.protocol === "openai" && isXaiEndpoint(endpoint)
      ? unique.filter((id) => !isNonChatGrokModel(id))
      : unique;
  const finalList = filtered.length ? filtered : unique;
  if (!finalList.length) {
    throw Error("接口未返回可用模型列表，请手动填写模型名称");
  }
  return finalList.slice(0, 200);
}
