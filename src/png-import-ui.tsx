import { useEffect, useRef, useState } from "react";
import {
  Blocks,
  Check,
  ChevronLeft,
  ClipboardCopy,
  ImageUp,
  Layers,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  parseNovelAIMetadata,
  presetFromImageMeta,
  type ParsedImageMeta,
} from "./png-meta.ts";
import {
  fresh,
  type Key,
  type Preset,
  type Snippet,
  type SnippetTarget,
} from "./model.ts";
import { freshSnippet } from "./snippets.ts";
import type { Run } from "./panel.tsx";

export function PngImportPanel({
  close,
  run,
  onCreatePreset,
  onSaveSnippet,
  onApplyPreset,
}: {
  close: () => void;
  run: Run;
  onCreatePreset: (draft: Preset) => void;
  onSaveSnippet: (draft: Snippet) => Promise<void>;
  onApplyPreset: (p: Preset, partial?: boolean) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [meta, setMeta] = useState<ParsedImageMeta | null>(null);
  const [fileName, setFileName] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    setError("");
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = parseNovelAIMetadata(buf);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(file));
      setFileName(file.name);
      setMeta(parsed);
    } catch (e) {
      setMeta(null);
      setError(e instanceof Error ? e.message : "无法解析此图片");
    }
  };

  const applyParamsOnly = () => {
    if (!meta) return;
    const f = meta.fields;
    const paramKeys: Key[] = (
      [
        "model",
        "sampler",
        "width",
        "height",
        "steps",
        "guidance",
        "seed",
      ] as Key[]
    ).filter((k) => Boolean(f[k as keyof typeof f]));
    if (!paramKeys.length) return;
    const base = fresh(f);
    onApplyPreset(
      {
        ...base,
        name: fileName.replace(/\.(png|webp)$/i, "") || "图片参数",
        saved: paramKeys,
        apply: paramKeys,
      },
      true,
    );
  };

  const applyAll = () => {
    if (!meta) return;
    onApplyPreset(presetFromImageMeta(meta, fileName), false);
  };

  const quickSaveSnippet = (
    label: string,
    target: SnippetTarget,
    category: string,
    content: string,
  ) =>
    run(async () => {
      const clean = content.trim();
      if (!clean) throw Error("该项内容为空");
      const baseName =
        fileName.replace(/\.(png|webp)$/i, "").slice(0, 40) || "读图";
      const draft: Snippet = {
        ...freshSnippet(category, target),
        name: `${baseName} · ${label}`.slice(0, 120),
        content: clean,
      };
      await onSaveSnippet(draft);
      return `已将「${label}」收入词块库`;
    });

  return (
    <>
      <div className="row editor-bar">
        <button className="icon" aria-label="返回预设列表" onClick={close}>
          <ChevronLeft />
        </button>
        <h2>读图导参</h2>
        <span className="spacer" />
        <button className="tonal" onClick={() => inputRef.current?.click()}>
          <Upload />
          选择图片
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/webp"
        hidden
        aria-label="选择 NovelAI 原图"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <section
        className={"drop-zone" + (dragging ? " dragging" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFile(e.dataTransfer.files?.[0]);
        }}
        onClick={() => inputRef.current?.click()}
      >
        <ImageUp />
        <strong>拖入 NovelAI 原图（PNG / 无损 WebP）</strong>
        <small>
          仅在本机侧栏解析元数据，绝不修改当前生图页草稿；可预览后转为预设或词块。
        </small>
      </section>

      {error && <div className="warn">{error}</div>}

      {meta && (
        <section className="png-meta-card">
          <div className="png-meta-head">
            {previewUrl && (
              <img
                className="png-thumb"
                src={previewUrl}
                alt={fileName || "已导入图片预览"}
              />
            )}
            <div className="grow">
              <strong>{fileName || "已解析原图"}</strong>
              <div className="preset-meta">
                {meta.fields.model && (
                  <span className="tag-pill blue">{meta.fields.model}</span>
                )}
                {meta.fields.width && meta.fields.height && (
                  <span className="tag-pill">
                    {meta.fields.width}×{meta.fields.height}
                  </span>
                )}
                {meta.fields.steps && (
                  <span className="tag-pill">{meta.fields.steps} 步</span>
                )}
                {meta.fields.guidance && (
                  <span className="tag-pill">CFG {meta.fields.guidance}</span>
                )}
                {meta.fields.sampler && (
                  <span className="tag-pill">{meta.fields.sampler}</span>
                )}
                {meta.fields.seed && (
                  <button
                    type="button"
                    className="tag-pill mint seed-copy-btn"
                    title="点击复制 Seed"
                    onClick={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(meta.fields.seed);
                        return `已复制 Seed：${meta.fields.seed}`;
                      })
                    }
                  >
                    <ClipboardCopy />
                    Seed {meta.fields.seed}
                  </button>
                )}
              </div>
            </div>
          </div>

          {meta.fields.prompt && (
            <div className="png-meta-block">
              <div className="row" style={{ margin: "6px 0 4px" }}>
                <small>基础正向词</small>
                <span className="spacer" />
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    quickSaveSnippet(
                      "正向词",
                      "positive",
                      "主体",
                      meta.fields.prompt,
                    )
                  }
                >
                  <Blocks />
                  存为词块
                </button>
              </div>
              <div className="split-preview">{meta.fields.prompt}</div>
            </div>
          )}

          {meta.fields.negative && (
            <div className="png-meta-block">
              <div className="row" style={{ margin: "6px 0 4px" }}>
                <small>基础负面词</small>
                <span className="spacer" />
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    quickSaveSnippet(
                      "负面词",
                      "negative",
                      "负面词",
                      meta.fields.negative,
                    )
                  }
                >
                  <Blocks />
                  存为词块
                </button>
              </div>
              <div className="split-preview negative-preview">
                {meta.fields.negative}
              </div>
            </div>
          )}

          {meta.fields.roles.length > 0 && (
            <div className="png-meta-block">
              <small style={{ margin: "8px 0 4px" }}>
                多角色词（{meta.fields.roles.length} 名
                {meta.fields.custom ? " · 含自定义站位" : ""}）
              </small>
              {meta.fields.roles.map((r, i) => (
                <div key={i} className="png-role-item">
                  <div className="row" style={{ margin: "0 0 4px" }}>
                    <span className="tag-pill violet">角色 #{i + 1}</span>
                    {meta.fields.custom && (
                      <span className="tag-pill">
                        ({r.x}%, {r.y}%)
                      </span>
                    )}
                    <span className="spacer" />
                    {r.prompt && (
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          quickSaveSnippet(
                            `角色#${i + 1}`,
                            "character",
                            "人物词",
                            r.prompt,
                          )
                        }
                      >
                        <Blocks />
                        存为人物词块
                      </button>
                    )}
                  </div>
                  {r.prompt && (
                    <div className="split-preview character-preview">
                      {r.prompt}
                    </div>
                  )}
                  {r.negative && (
                    <div className="split-preview char-neg-preview">
                      {r.negative}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="row wrap" style={{ marginTop: 10, marginBottom: 0 }}>
            <button
              type="button"
              className="primary"
              onClick={() =>
                onCreatePreset(presetFromImageMeta(meta, fileName))
              }
            >
              <Layers />
              存为整套预设
            </button>
            <button type="button" className="tonal" onClick={applyParamsOnly}>
              <Sparkles />
              仅套用参数/Seed
            </button>
            <button type="button" onClick={applyAll}>
              <Check />
              全部应用到页面
            </button>
          </div>
        </section>
      )}
    </>
  );
}
