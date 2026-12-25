import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  BookmarkPlus,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileDown,
  History,
  Layers,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  AI_STYLE_LABELS,
  AI_SYNTAX_LABELS,
  type AiConvertResult,
  type AiDraftContext,
  type AiMode,
  type AiProfileView,
  type AiRoleResult,
  type AiStyle,
  type AiSyntax,
} from "./ai.ts";
import { ensureAiHostPermission } from "./ai-settings-ui.tsx";
import { api, page, type State } from "./client.ts";
import {
  blank,
  fresh,
  type Fields,
  type Preset,
  type SnippetTarget,
} from "./model.ts";
import type { Run } from "./panel.tsx";
import { freshSnippet } from "./snippets.ts";

interface AiHistoryEntry {
  id: string;
  at: number;
  mode: AiMode;
  input: string;
  result: AiConvertResult;
}

const HISTORY_KEY = "nai-ai-history";
const MAX_HISTORY = 8;

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "雨夜霓虹少女",
    text: "雨夜的东京涩谷街头，霓虹招牌在湿润地面映出倒影，一名银发红瞳的少女穿着黑色风衣撑着透明雨伞，微微回头微笑，发丝被微风吹起，电影级侧逆光与景深虚化",
  },
  {
    label: "双人校园天台",
    text: "黄昏放学后的学校天台，夕阳把云层染成金橙色，黑发蓝瞳的少女倚在铁丝网栏杆旁看向远方，旁边站着一位棕发戴眼镜的少年递给她一罐汽水，温暖怀旧的动画电影氛围",
  },
  {
    label: "奇幻浮空古堡",
    text: "漂浮在云海之上的古老白色石砌城堡，瀑布从悬崖边缘倾泻进云层，巨大哥特式尖塔沐浴在清晨金色圣光中，远处飞鸟群掠过，宏大厚涂奇幻插画质感",
  },
];

function loadHistory(): AiHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function saveHistory(list: AiHistoryEntry[]) {
  try {
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(list.slice(0, MAX_HISTORY)),
    );
  } catch {}
}

export function AiPromptWorkbench({
  state,
  run,
  onOpenSettings,
  onCreatePreset,
  onUndoWrite,
}: {
  state: State;
  run: Run;
  onOpenSettings: () => void;
  onCreatePreset: (draft: Preset) => void;
  onUndoWrite: () => void;
}) {
  const { owner } = state;
  const profiles: AiProfileView[] = state.ai?.profiles ?? [];
  const activeId: string = state.ai?.activeId ?? "";
  const hasPendingRemote = Boolean(state.ai?.sync?.hasPendingRemote);
  const activeProfile = profiles.find((p) => p.id === activeId) ?? profiles[0];

  const [mode, setMode] = useState<AiMode>("generate");
  const [input, setInput] = useState("");
  const [style, setStyle] = useState<AiStyle>("auto");
  const [syntax, setSyntax] = useState<AiSyntax>("nai_v4");
  const [includeNegative, setIncludeNegative] = useState(true);
  const [splitCharacters, setSplitCharacters] = useState(true);
  const [draft, setDraft] = useState<AiDraftContext | null>(null);
  const [showDraftPreview, setShowDraftPreview] = useState(false);

  const [result, setResult] = useState<AiConvertResult | null>(null);
  const [writeMode, setWriteMode] = useState<"append" | "replace">("append");
  const [showNegativeBox, setShowNegativeBox] = useState(false);

  const [history, setHistory] = useState<AiHistoryEntry[]>(() => loadHistory());
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    setWriteMode(mode === "refine" ? "replace" : "append");
  }, [mode]);

  const readPageDraft = () =>
    run(async () => {
      const f = await page<Fields>("read", { owner });
      const captured: AiDraftContext = {
        prompt: f.prompt || "",
        negative: f.negative || "",
        roles: (f.roles || []).map((r, i) => ({
          name: r.name || `角色 ${i + 1}`,
          prompt: r.prompt || "",
          negative: r.negative || "",
        })),
      };
      if (
        !captured.prompt.trim() &&
        !captured.negative.trim() &&
        !captured.roles.some((r) => r.prompt.trim() || r.negative.trim())
      ) {
        throw Error("当前生图页提示词为空，可直接切换到「自然语言生成」");
      }
      setDraft(captured);
      return `已读取页面草稿（正向 ${captured.prompt.length} 字${
        captured.roles.length ? ` · ${captured.roles.length} 角色` : ""
      }）`;
    });

  const generate = () => {
    if (!activeProfile) {
      onOpenSettings();
      return;
    }
    run(async () => {
      if (mode === "generate" && !input.trim()) {
        throw Error("请先输入你想生成的画面描述");
      }
      let currentDraft = draft;
      if (mode === "refine" && !currentDraft) {
        const f = await page<Fields>("read", { owner }).catch(() => null);
        if (f && (f.prompt.trim() || f.negative.trim() || f.roles.length)) {
          currentDraft = {
            prompt: f.prompt || "",
            negative: f.negative || "",
            roles: (f.roles || []).map((r, i) => ({
              name: r.name || `角色 ${i + 1}`,
              prompt: r.prompt || "",
              negative: r.negative || "",
            })),
          };
          setDraft(currentDraft);
        } else if (!input.trim()) {
          throw Error("请先读取页面草稿或输入改写要求");
        }
      }

      await ensureAiHostPermission(
        activeProfile.baseUrl,
        activeProfile.protocol,
      );
      const res = await api<AiConvertResult>("aiConvert", {
        profileId: activeProfile.id,
        request: {
          input: input.trim(),
          mode,
          style,
          syntax,
          includeNegative,
          splitCharacters,
          ...(mode === "refine" && currentDraft ? { draft: currentDraft } : {}),
        },
      });
      setResult(res);
      setShowNegativeBox(Boolean(res.negative));

      const nextHistory: AiHistoryEntry[] = [
        {
          id: crypto.randomUUID(),
          at: Date.now(),
          mode,
          input: input.trim() || "优化页面草稿",
          result: res,
        },
        ...history,
      ].slice(0, MAX_HISTORY);
      setHistory(nextHistory);
      saveHistory(nextHistory);
      return `AI 转换完成（${(res.elapsedMs / 1000).toFixed(1)}s）`;
    });
  };

  const applyToPage = () => {
    if (!result) return;
    run(async () => {
      const positive = result.positive.trim();
      const negative = result.negative.trim();
      const roles = result.roles
        .map((r, i) => ({
          name: r.name.trim() || `角色 ${i + 1}`,
          prompt: r.prompt.trim(),
          negative: r.negative.trim(),
        }))
        .filter((r) => r.prompt || r.negative);
      if (!positive && !negative && !roles.length) {
        throw Error("当前没有可写入的提示词内容");
      }
      const errors = await page<string[]>("applySnippets", {
        owner,
        mode: writeMode,
        positive,
        negative,
        roles,
        blocks: {
          ...(positive
            ? {
                positive: [
                  {
                    kind: "snippet",
                    label: "AI 正向",
                    sourceText: positive,
                  },
                ],
              }
            : {}),
          ...(negative
            ? {
                negative: [
                  {
                    kind: "snippet",
                    label: "AI 负面",
                    sourceText: negative,
                  },
                ],
              }
            : {}),
        },
      });
      if (errors?.length) return "部分未能写入：" + errors.join("、");
      return {
        text: `已${writeMode === "replace" ? "覆盖" : "追加"}填入 AI 提示词${
          roles.length ? `（含 ${roles.length} 个角色）` : ""
        }`,
        actionLabel: "撤回",
        onAction: onUndoWrite,
      };
    });
  };

  const saveResultAsSnippet = (
    name: string,
    target: SnippetTarget,
    content: string,
  ) =>
    run(async () => {
      const trimmed = content.trim();
      if (!trimmed) throw Error("提示词为空，无法保存");
      const category = "AI 生成";
      const s = {
        ...freshSnippet(category, target, state.settings?.snippetCategories),
        name: name.slice(0, 60),
        content: trimmed,
      };
      await api("saveSnippet", { owner, s });
      return `已存入词块库「${category} · ${s.name}」`;
    });

  const copyText = (text: string, label: string) =>
    run(async () => {
      await navigator.clipboard.writeText(text);
      return `已复制${label}`;
    });

  const convertToPreset = () => {
    if (!result) return;
    const base = blank();
    base.prompt = result.positive.trim();
    base.negative = result.negative.trim();
    base.roles = result.roles
      .filter((r) => r.prompt.trim() || r.negative.trim())
      .map((r, i) => ({
        name: r.name.trim() || `角色 ${i + 1}`,
        prompt: r.prompt.trim(),
        negative: r.negative.trim(),
        x: 50,
        y: 50,
      }));
    const p = fresh(base);
    p.name =
      (input.trim().slice(0, 18) || "AI 提示词") +
      (input.trim().length > 18 ? "…" : "");
    onCreatePreset(p);
  };

  const updateRole = (idx: number, patch: Partial<AiRoleResult>) => {
    if (!result) return;
    setResult({
      ...result,
      roles: result.roles.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    });
  };

  const removeRole = (idx: number) => {
    if (!result) return;
    setResult({
      ...result,
      roles: result.roles.filter((_, i) => i !== idx),
    });
  };

  if (!profiles.length) {
    return (
      <section className="empty ai-empty">
        <div className="orb">
          <Sparkles />
        </div>
        <h3>
          {hasPendingRemote
            ? "发现云端已同步的加密 AI 配置"
            : "接入 AI · 自然语言直转提示词"}
        </h3>
        <p>
          {hasPendingRemote
            ? "已从你的云端同步中收到加密的 AI 配置与 API Key，前往「设置 → AI」输入同步口令即可一键解锁导入。"
            : "支持 DeepSeek、OpenAI、Grok (xAI)、Gemini、Claude、中转站与本地 Ollama。用中文描述画面即可自动生成 NovelAI V4 / V4.5 / V5 正反向与多角色提示词，也支持读取并改写当前页面草稿。"}
        </p>
        <button type="button" className="primary" onClick={onOpenSettings}>
          <Settings2 />
          {hasPendingRemote ? "前往输入同步口令解锁" : "前往配置 AI 接口"}
        </button>
      </section>
    );
  }

  return (
    <div className="ai-workbench">
      <div className="ai-top-bar">
        <div className="ai-provider-select">
          <Bot />
          <select
            aria-label="选择 AI 配置"
            value={activeProfile?.id ?? ""}
            onChange={(e) => {
              const id = e.target.value;
              if (!id) return;
              run(async () => {
                await api("aiSelectProfile", { id });
                const chosen = profiles.find((p) => p.id === id);
                return chosen ? `已切换 AI：${chosen.name}` : "已切换 AI 配置";
              });
            }}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="icon"
          title="管理 AI 接口配置"
          aria-label="管理 AI 接口配置"
          onClick={onOpenSettings}
        >
          <Settings2 />
        </button>
      </div>

      <section className="ai-composer">
        <div className="ai-mode-switch" role="tablist" aria-label="AI 转换模式">
          <button
            type="button"
            aria-pressed={mode === "generate"}
            className={mode === "generate" ? "on" : ""}
            onClick={() => setMode("generate")}
          >
            <Sparkles />
            自然语言生成
          </button>
          <button
            type="button"
            aria-pressed={mode === "refine"}
            className={mode === "refine" ? "on" : ""}
            onClick={() => setMode("refine")}
          >
            <Wand2 />
            改写页面草稿
          </button>
        </div>

        {mode === "refine" && (
          <div className="ai-draft-box">
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="tonal" onClick={readPageDraft}>
                <FileDown />
                {draft ? "重新读取页面草稿" : "读取当前页面草稿"}
              </button>
              {draft && (
                <>
                  <button
                    type="button"
                    className="link"
                    onClick={() => setShowDraftPreview((v) => !v)}
                  >
                    {showDraftPreview ? <ChevronDown /> : <ChevronRight />}
                    预览
                  </button>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="icon"
                    title="清除已读草稿"
                    aria-label="清除已读草稿"
                    onClick={() => setDraft(null)}
                  >
                    <X />
                  </button>
                </>
              )}
            </div>
            {draft ? (
              <>
                <small style={{ display: "block", marginTop: 6 }}>
                  已读取：正向 {draft.prompt.length} 字
                  {draft.negative ? ` · 负面 ${draft.negative.length} 字` : ""}
                  {draft.roles.length ? ` · ${draft.roles.length} 角色` : ""}
                </small>
                {showDraftPreview && (
                  <div className="ai-draft-preview">
                    {draft.prompt && (
                      <div>
                        <b>正向：</b>
                        {draft.prompt}
                      </div>
                    )}
                    {draft.negative && (
                      <div>
                        <b>负面：</b>
                        {draft.negative}
                      </div>
                    )}
                    {draft.roles.map((r, i) => (
                      <div key={i}>
                        <b>{r.name}：</b>
                        {r.prompt}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <small style={{ display: "block", marginTop: 6 }}>
                只读采集生图页当前提示词，点击「生成」前不会修改网页内容。
              </small>
            )}
          </div>
        )}

        <label style={{ marginTop: 8 }}>
          {mode === "generate" ? "画面描述（支持中英文）" : "修改 / 扩写指令"}
          <textarea
            rows={4}
            placeholder={
              mode === "generate"
                ? "例如：雨夜霓虹东京街头，银发红瞳少女撑透明雨伞回眸微笑，电影级侧逆光与景深虚化…"
                : "例如：改成黄昏樱花飘落氛围，加强光影细节，把红发改成银白长发（留空则智能优化）"
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                generate();
              }
            }}
          />
        </label>

        {mode === "generate" && !input.trim() && (
          <div className="ai-examples">
            <span>示例：</span>
            {EXAMPLES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                className="pill-tab"
                onClick={() => setInput(ex.text)}
              >
                {ex.label}
              </button>
            ))}
          </div>
        )}

        <div className="cols ai-opt-grid">
          <label>
            画风倾向
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as AiStyle)}
            >
              {(Object.keys(AI_STYLE_LABELS) as AiStyle[]).map((k) => (
                <option key={k} value={k}>
                  {AI_STYLE_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            提示词语法
            <select
              value={syntax}
              onChange={(e) => setSyntax(e.target.value as AiSyntax)}
            >
              {(Object.keys(AI_SYNTAX_LABELS) as AiSyntax[]).map((k) => (
                <option key={k} value={k}>
                  {AI_SYNTAX_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="row wrap ai-toggle-row">
          <button
            type="button"
            aria-pressed={includeNegative}
            className={"chip" + (includeNegative ? " on" : "")}
            onClick={() => setIncludeNegative((v) => !v)}
          >
            {includeNegative && <Check />}
            生成反向词
          </button>
          <button
            type="button"
            aria-pressed={splitCharacters}
            className={"chip" + (splitCharacters ? " on" : "")}
            onClick={() => setSplitCharacters((v) => !v)}
          >
            {splitCharacters && <Check />}
            多角色拆分
          </button>
        </div>

        <button type="button" className="primary wide" onClick={generate}>
          <Sparkles />
          {mode === "generate" ? "AI 转换为提示词" : "AI 改写 / 扩写草稿"}
        </button>
      </section>

      {result && (
        <section className="ai-result">
          <div className="section-head">
            <h3>生成结果</h3>
            <div className="row" style={{ gap: 5 }}>
              <span className="tag-pill blue">{result.model}</span>
              <span className="tag-pill">
                {(result.elapsedMs / 1000).toFixed(1)}s
              </span>
              <button
                type="button"
                className="icon"
                title="重新生成"
                aria-label="重新生成"
                onClick={generate}
              >
                <RefreshCw />
              </button>
            </div>
          </div>

          {result.summary && (
            <div className="ai-summary-pill">{result.summary}</div>
          )}

          <div className="ai-field-block">
            <div className="ai-field-head">
              <b>正向提示词 (Base Prompt)</b>
              <div className="row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="icon"
                  title="复制正向词"
                  aria-label="复制正向词"
                  onClick={() => copyText(result.positive, "正向提示词")}
                >
                  <Copy />
                </button>
                <button
                  type="button"
                  className="icon"
                  title="存为正向词块"
                  aria-label="存为正向词块"
                  onClick={() =>
                    saveResultAsSnippet(
                      input.trim().slice(0, 18) || "AI 正向词",
                      "positive",
                      result.positive,
                    )
                  }
                >
                  <BookmarkPlus />
                </button>
              </div>
            </div>
            <textarea
              rows={4}
              aria-label="AI 生成的正向提示词"
              value={result.positive}
              onChange={(e) =>
                setResult({ ...result, positive: e.target.value })
              }
            />
          </div>

          {showNegativeBox || result.negative ? (
            <div className="ai-field-block">
              <div className="ai-field-head">
                <b>反向提示词 (Undesired Content)</b>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="icon"
                    title="复制反向词"
                    aria-label="复制反向词"
                    onClick={() => copyText(result.negative, "反向提示词")}
                  >
                    <Copy />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    title="存为反向词块"
                    aria-label="存为反向词块"
                    onClick={() =>
                      saveResultAsSnippet(
                        (input.trim().slice(0, 14) || "AI") + " 反向",
                        "negative",
                        result.negative,
                      )
                    }
                  >
                    <BookmarkPlus />
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                aria-label="AI 生成的反向提示词"
                value={result.negative}
                onChange={(e) =>
                  setResult({ ...result, negative: e.target.value })
                }
              />
            </div>
          ) : (
            <button
              type="button"
              className="link"
              style={{ padding: "2px 0", marginTop: 4 }}
              onClick={() => setShowNegativeBox(true)}
            >
              + 手动补充反向词
            </button>
          )}

          {result.roles.length > 0 && (
            <div className="ai-field-block">
              <div className="ai-field-head">
                <b>多角色提示词 ({result.roles.length})</b>
              </div>
              {result.roles.map((role, idx) => (
                <article key={idx} className="ai-role-card">
                  <div className="row" style={{ gap: 6, marginBottom: 6 }}>
                    <input
                      aria-label={`角色 ${idx + 1} 名称`}
                      className="ai-role-name"
                      value={role.name}
                      onChange={(e) =>
                        updateRole(idx, { name: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      className="icon"
                      title="存为人物词块"
                      aria-label={`保存 ${role.name} 为词块`}
                      onClick={() =>
                        saveResultAsSnippet(
                          role.name || `AI 角色 ${idx + 1}`,
                          "character",
                          role.prompt,
                        )
                      }
                    >
                      <BookmarkPlus />
                    </button>
                    <button
                      type="button"
                      className="icon danger"
                      title="移除该角色"
                      aria-label={`移除 ${role.name}`}
                      onClick={() => removeRole(idx)}
                    >
                      <X />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    aria-label={`角色 ${idx + 1} 正向提示词`}
                    value={role.prompt}
                    onChange={(e) =>
                      updateRole(idx, { prompt: e.target.value })
                    }
                  />
                  {role.negative && (
                    <textarea
                      rows={1}
                      style={{ marginTop: 6 }}
                      aria-label={`角色 ${idx + 1} 反向提示词`}
                      placeholder="角色反向词"
                      value={role.negative}
                      onChange={(e) =>
                        updateRole(idx, { negative: e.target.value })
                      }
                    />
                  )}
                </article>
              ))}
            </div>
          )}

          <div className="ai-apply-bar">
            <div
              className="ai-write-mode"
              role="group"
              aria-label="页面写入方式"
            >
              <button
                type="button"
                aria-pressed={writeMode === "append"}
                className={writeMode === "append" ? "on" : ""}
                onClick={() => setWriteMode("append")}
              >
                追加
              </button>
              <button
                type="button"
                aria-pressed={writeMode === "replace"}
                className={writeMode === "replace" ? "on" : ""}
                onClick={() => setWriteMode("replace")}
              >
                覆盖
              </button>
            </div>
            <button
              type="button"
              className="primary grow"
              onClick={applyToPage}
            >
              <ArrowDownToLine />
              填入生图页
            </button>
            <button
              type="button"
              className="tonal"
              title="将本次 AI 结果转为整套预设保存"
              onClick={convertToPreset}
            >
              <Layers />
              转预设
            </button>
          </div>
        </section>
      )}

      {history.length > 0 && (
        <section className="ai-history-section">
          <div className="row">
            <button
              type="button"
              className="link grow"
              style={{ justifyContent: "flex-start", padding: 0 }}
              onClick={() => setShowHistory((v) => !v)}
            >
              {showHistory ? <ChevronDown /> : <ChevronRight />}
              <History />
              最近生成 ({history.length})
            </button>
            {showHistory && (
              <button
                type="button"
                className="link"
                style={{ padding: 0 }}
                onClick={() => {
                  setHistory([]);
                  saveHistory([]);
                }}
              >
                <Trash2 />
                清空
              </button>
            )}
          </div>
          {showHistory && (
            <div className="ai-history-list">
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="ai-history-item"
                  onClick={() => {
                    setMode(item.mode);
                    setInput(item.input);
                    setResult(item.result);
                    setShowNegativeBox(Boolean(item.result.negative));
                  }}
                >
                  <div className="ai-history-title">
                    {item.input.slice(0, 42)}
                    {item.input.length > 42 ? "…" : ""}
                  </div>
                  <small>
                    {item.result.model} ·{" "}
                    {new Date(item.at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {item.result.roles.length
                      ? ` · ${item.result.roles.length}角色`
                      : ""}
                  </small>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
