import { useMemo, type RefObject } from "react";
import { AlertTriangle, Dices, Eraser, Minus, Plus } from "lucide-react";
import {
  cleanAndDedupePrompt,
  lintPrompt,
  stepSelectionWeight,
  wrapChoice,
} from "./prompt-tools.ts";

export function PromptBar({
  value,
  onChange,
  textareaRef,
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  compact?: boolean;
}) {
  const lint = useMemo(() => lintPrompt(value), [value]);

  const transformSelection = (fn: (selected: string) => string) => {
    const el = textareaRef.current;
    if (!el) {
      if (!value.trim()) return;
      onChange(fn(value));
      return;
    }
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    let nextValue: string;
    let nextStart = start;
    let nextEnd = end;
    if (end > start) {
      const selected = value.slice(start, end);
      const replaced = fn(selected);
      nextValue = value.slice(0, start) + replaced + value.slice(end);
      nextEnd = start + replaced.length;
    } else if (value.trim()) {
      // Transform the current line if nothing is selected
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const lineEndIdx = value.indexOf("\n", start);
      const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      const lineText = value.slice(lineStart, lineEnd);
      if (!lineText.trim()) return;
      const replaced = fn(lineText);
      nextValue = value.slice(0, lineStart) + replaced + value.slice(lineEnd);
      nextStart = lineStart;
      nextEnd = lineStart + replaced.length;
    } else {
      const replaced = fn("");
      if (!replaced) return;
      nextValue = replaced;
      nextStart = 0;
      nextEnd = replaced.length;
    }
    onChange(nextValue);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextStart, nextEnd);
      }
    });
  };

  return (
    <div className={"prompt-bar" + (compact ? " compact" : "")}>
      <div className="prompt-bar-actions">
        <button
          type="button"
          className="prompt-tool-btn"
          title="给选中词（或当前行）增加 NovelAI 权重 (+0.1)"
          onClick={() => transformSelection((s) => stepSelectionWeight(s, 0.1))}
        >
          <Plus />
          加权
        </button>
        <button
          type="button"
          className="prompt-tool-btn"
          title="给选中词（或当前行）降低 NovelAI 权重 (-0.1)"
          onClick={() =>
            transformSelection((s) => stepSelectionWeight(s, -0.1))
          }
        >
          <Minus />
          减权
        </button>
        <button
          type="button"
          className="prompt-tool-btn"
          title="将选中词转为随机抽选语法 ||a|b||"
          onClick={() => transformSelection(wrapChoice)}
        >
          <Dices />
          随机
        </button>
        <button
          type="button"
          className="prompt-tool-btn"
          title="清理多余逗号空格并去除重复词条"
          disabled={!value.trim()}
          onClick={() => onChange(cleanAndDedupePrompt(value))}
        >
          <Eraser />
          整理
        </button>
      </div>
      <div className="prompt-bar-meta">
        {lint.warnings.length > 0 ? (
          <span className="prompt-lint-warn" title={lint.warnings.join("；")}>
            <AlertTriangle />
            {lint.warnings[0]}
          </span>
        ) : (
          <small className="prompt-lint-ok">
            {lint.tags} 词 · {lint.chars} 字
          </small>
        )}
      </div>
    </div>
  );
}
