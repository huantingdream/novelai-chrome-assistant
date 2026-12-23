import { useState } from "react";
import { ChevronDown, RotateCcw, WandSparkles } from "lucide-react";
import { blank, editParts, labels, type Preset } from "./model.ts";
import {
  moveTag,
  orderedPrompt,
  positive,
  splitPrompt,
  tagsOf,
  type Group,
} from "./prompt.ts";
import { compose } from "./compose.ts";

export function PromptTools({
  p,
  initial,
  fromPage,
  update,
}: {
  p: Preset;
  initial: Preset;
  fromPage: boolean;
  update: (next: Preset) => void;
}) {
  const [originalView, setOriginal] = useState(false);
  const raw =
    orderedPrompt(initial.values, initial.layout) ?? initial.values.prompt;
  const { values } = p;
  const enabled = (k: Group) => p.saved.includes(k) && p.apply.includes(k);
  const groups = positive.map((key) => ({ key, tags: tagsOf(values[key]) }));
  const [limit, setLimit] = useState(100);
  const tags = groups.flatMap(({ key, tags }) =>
    tags.map((tag, i) => ({ key, tag, i })),
  );
  const canSplit =
    p.saved.includes("prompt") &&
    !values.style.trim() &&
    !values.quality.trim() &&
    !!values.prompt.trim();
  const preview = positive.some(enabled)
    ? compose(p, { ...blank(), prompt: "〈网页主体〉" }).output
    : "";
  const keepOrder =
    p.layout &&
    p.mode !== "combine" &&
    enabled("prompt") &&
    positive.every((k) => !values[k] || enabled(k));
  const [notice, say] = useState("");
  function reset() {
    const edited = positive.some((k) => values[k] !== initial.values[k]);
    if (
      edited &&
      !confirm("恢复读取时的正向原文？当前三栏的手动调整将被替换。")
    )
      return;
    const next = editParts(p, { prompt: raw, style: "", quality: "" });
    next.saved = next.saved.filter((k) => k !== "style" && k !== "quality");
    next.apply = next.apply.filter((k) => k !== "style" && k !== "quality");
    update(next);
    setOriginal(false);
    say("已还原到主体栏");
  }
  function split() {
    const { layout, ...parts } = splitPrompt(values.prompt);
    if (!layout) {
      say("没有识别到独立的画风或质量词，可逐词调整。");
      return;
    }
    update({ ...editParts(p, parts), layout });
    setOriginal(false);
    say("");
  }
  return (
    <section className="prompt-tools">
      <div className="row">
        <WandSparkles />
        <h3>正向提示词工作台</h3>
        <span className="spacer" />
        {canSplit && (
          <button className="link" onClick={split}>
            自动拆分
          </button>
        )}
        {fromPage && (!canSplit || raw !== values.prompt) && (
          <button className="link" onClick={reset}>
            <RotateCcw />
            还原原文
          </button>
        )}
      </div>
      <div className="split-counts">
        {groups.map(({ key, tags }) => (
          <span key={key} data-part={key}>
            {key === "prompt" ? "主体" : labels[key]} <b>{tags.length}</b>
          </span>
        ))}
      </div>
      <small>
        {(canSplit && notice) ||
          (fromPage && canSplit
            ? "未单独识别的词将保留在主体栏。"
            : keepOrder
              ? "完整套用时保留原词序；调整词项后按画风 → 主体 → 质量词拼接。"
              : "按画风 → 主体 → 质量词顺序拼接输出。")}
      </small>
      <div className="split-tabs">
        <button aria-pressed={!originalView} onClick={() => setOriginal(false)}>
          拼接预览
        </button>
        {fromPage && (
          <button aria-pressed={originalView} onClick={() => setOriginal(true)}>
            页面原文
          </button>
        )}
      </div>
      <div
        className="split-preview"
        aria-label={originalView ? "页面正向原文" : "正向拼接预览"}
      >
        {originalView
          ? raw || "网页正向词为空"
          : preview || "未选择要应用的正向词"}
      </div>
      <details className="split-list">
        <summary>
          <ChevronDown />
          逐词调整<small>或直接编辑下方三栏</small>
        </summary>
        <div>
          {tags.slice(0, limit).map(({ key, tag, i }) => (
            <label key={key + "-" + i}>
              <span>{tag}</span>
              <select
                aria-label={"分类 " + tag}
                disabled={!p.saved.includes(key)}
                value={key}
                onChange={(e) => {
                  const dest = e.target.value as Group;
                  const moved = editParts(p, moveTag(values, key, i, dest));
                  update(moved);
                  setOriginal(false);
                  say("");
                }}
              >
                {positive.map((k) => (
                  <option value={k} key={k}>
                    {k === "prompt" ? "主体" : labels[k]}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {tags.length > limit && (
            <button className="wide" onClick={() => setLimit(limit + 100)}>
              显示更多词
            </button>
          )}
        </div>
      </details>
    </section>
  );
}
