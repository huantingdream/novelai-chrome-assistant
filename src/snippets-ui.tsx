import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  Blocks,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Copy,
  CornerDownRight,
  Dices,
  FolderPlus,
  Layers,
  LayoutGrid,
  List,
  Minus,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { api, page, type State } from "./client.ts";
import {
  uid,
  type Fields,
  type Preset,
  type Snippet,
  type SnippetCategory,
  type SnippetTarget,
} from "./model.ts";
import {
  allCategories,
  assembleSnippets,
  defaultTargetForCategory,
  freshSnippet,
  normalizeSubgroups,
  presetFromAssembly,
  subgroupsForCategory,
  SUGGESTED_CATEGORIES,
  TARGET_LABELS,
} from "./snippets.ts";
import { clampWeight, formatWeightNumber } from "./prompt-tools.ts";
import { buildSnippetSpecs, type BlockSpec } from "./page-blocks.ts";
import { PromptBar } from "./prompt-bar.tsx";
import { lifetime, stamp } from "./time.ts";
import type { Run } from "./panel.tsx";

const SNIPPET_VIEW_KEY = "nai-snippet-view";
const SNIPPET_MODE_KEY = "nai-snippet-mode";
const SNIPPET_DIRECT_OP_KEY = "nai-snippet-direct-op";
function loadSnippetView(): "compact" | "cards" | null {
  try {
    const v = localStorage.getItem(SNIPPET_VIEW_KEY);
    return v === "compact" || v === "cards" ? v : null;
  } catch {
    return null;
  }
}
function saveSnippetView(v: "compact" | "cards") {
  try {
    localStorage.setItem(SNIPPET_VIEW_KEY, v);
  } catch {}
}
function loadSnippetMode(): "assemble" | "direct" {
  try {
    const v = localStorage.getItem(SNIPPET_MODE_KEY);
    return v === "direct" ? "direct" : "assemble";
  } catch {
    return "assemble";
  }
}
function saveSnippetMode(v: "assemble" | "direct") {
  try {
    localStorage.setItem(SNIPPET_MODE_KEY, v);
  } catch {}
}
function loadDirectOp(): "append" | "replace" {
  try {
    const v = localStorage.getItem(SNIPPET_DIRECT_OP_KEY);
    return v === "replace" ? "replace" : "append";
  } catch {
    return "append";
  }
}
function saveDirectOp(v: "append" | "replace") {
  try {
    localStorage.setItem(SNIPPET_DIRECT_OP_KEY, v);
  } catch {}
}
function loadWeights(owner: string): Record<string, number> {
  try {
    const raw = sessionStorage.getItem("nai-assembly-w:" + owner);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
function saveWeights(owner: string, weights: Record<string, number>) {
  try {
    sessionStorage.setItem("nai-assembly-w:" + owner, JSON.stringify(weights));
  } catch {}
}

const NEW_CATEGORY_SENTINEL = "__new_category__";
const NEW_SUBGROUP_SENTINEL = "__new_subgroup__";
const UNGROUPED_SENTINEL = "__ungrouped__";
const ALL_TARGETS: SnippetTarget[] = [
  "positive",
  "negative",
  "character",
  "characterNegative",
];

function targetTone(t: SnippetTarget): string {
  if (t === "negative") return "coral";
  if (t === "character") return "violet";
  if (t === "characterNegative") return "amber";
  return "blue";
}

function targetClass(t: SnippetTarget): string {
  if (t === "negative") return " negative";
  if (t === "character") return " character";
  if (t === "characterNegative") return " char-neg";
  return "";
}

function loadSelection(owner: string): string[] {
  try {
    const raw = sessionStorage.getItem("nai-assembly:" + owner);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function saveSelection(owner: string, ids: string[]) {
  try {
    sessionStorage.setItem("nai-assembly:" + owner, JSON.stringify(ids));
  } catch {}
}

function SnippetEditor({
  init,
  snippets,
  categories,
  customCategories,
  owner,
  close,
  onDelete,
  run,
}: {
  init: Snippet;
  snippets: Snippet[];
  categories: SnippetCategory[];
  customCategories: SnippetCategory[];
  owner: string;
  close: () => void;
  onDelete?: (item: Snippet) => void;
  run: Run;
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const [s, set] = useState<Snippet>(init);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const [creatingCat, setCreatingCat] = useState(
    () => !categories.length || !s.category.trim(),
  );
  const [newCatName, setNewCatName] = useState(() =>
    !categories.length ? s.category : "",
  );
  const [creatingSub, setCreatingSub] = useState(false);
  const [newSubName, setNewSubName] = useState("");

  const activeCatName = creatingCat ? newCatName.trim() : s.category.trim();
  const availableSubgroups = useMemo(
    () =>
      activeCatName
        ? subgroupsForCategory(activeCatName, snippets, customCategories)
        : [],
    [activeCatName, snippets, customCategories],
  );

  const handleCategorySelect = (value: string) => {
    if (value === NEW_CATEGORY_SENTINEL) {
      setCreatingCat(true);
      setNewCatName("");
      setCreatingSub(false);
      setNewSubName("");
      set((prev) => ({ ...prev, subgroup: undefined }));
      return;
    }
    setCreatingCat(false);
    setCreatingSub(false);
    setNewSubName("");
    const nextSubs = subgroupsForCategory(value, snippets, customCategories);
    set((prev) => ({
      ...prev,
      category: value,
      subgroup:
        prev.subgroup && nextSubs.includes(prev.subgroup)
          ? prev.subgroup
          : undefined,
      target: defaultTargetForCategory(value, categories),
    }));
  };

  const handleSubgroupSelect = (value: string) => {
    if (value === NEW_SUBGROUP_SENTINEL) {
      setCreatingSub(true);
      setNewSubName("");
      return;
    }
    setCreatingSub(false);
    setNewSubName("");
    set((prev) => ({ ...prev, subgroup: value || undefined }));
  };

  const readFromPage = (which: SnippetTarget) =>
    run(async () => {
      const f = await page<Fields>("read", { owner });
      if (which === "character" || which === "characterNegative") {
        const firstRole = f.roles[0];
        if (!firstRole) throw Error("当前页面尚未添加人物提示词");
        const text =
          which === "character" ? firstRole.prompt : firstRole.negative;
        if (!text.trim())
          throw Error(
            which === "character"
              ? "当前页面角色 #1 正向词为空"
              : "当前页面角色 #1 反向词为空",
          );
        set((prev) => ({ ...prev, content: text, target: which }));
        return which === "character"
          ? "已读取页面角色 #1 正向词，可删减保留需要的片段"
          : "已读取页面角色 #1 反向词，可删减保留需要的片段";
      }
      const text = which === "positive" ? f.prompt : f.negative;
      if (!text.trim())
        throw Error(
          which === "positive" ? "当前页面正向词为空" : "当前页面反向词为空",
        );
      set((prev) => ({ ...prev, content: text, target: which }));
      return which === "positive"
        ? "已读取页面正向词，可删减保留需要的片段"
        : "已读取页面反向词，可删减保留需要的片段";
    });

  const saveCurrent = () =>
    run(async () => {
      const finalCategory = creatingCat ? newCatName.trim() : s.category.trim();
      const finalSubgroup = creatingSub
        ? newSubName.trim()
        : (s.subgroup ?? "").trim();
      if (!s.name.trim()) throw Error("请填写词块名称");
      if (!finalCategory) throw Error("请选择或输入标签名称");
      if (!s.content.trim()) throw Error("请填写提示词内容");
      const existingCat = categories.find((c) => c.name === finalCategory);
      const needCatUpdate =
        !customCategories.some((c) => c.name === finalCategory) ||
        (Boolean(finalSubgroup) &&
          !(existingCat?.subgroups ?? []).includes(finalSubgroup));
      if (needCatUpdate) {
        const baseCats = categories.map((c) => ({
          name: c.name,
          target: c.target,
          ...(c.subgroups?.length ? { subgroups: c.subgroups } : {}),
        }));
        const nextCats = existingCat
          ? baseCats.map((c) =>
              c.name === finalCategory
                ? {
                    name: c.name,
                    target: c.target,
                    ...(finalSubgroup
                      ? {
                          subgroups: normalizeSubgroups([
                            ...(c.subgroups ?? []),
                            finalSubgroup,
                          ]),
                        }
                      : c.subgroups?.length
                        ? { subgroups: c.subgroups }
                        : {}),
                  }
                : c,
            )
          : [
              ...baseCats,
              {
                name: finalCategory,
                target: s.target,
                ...(finalSubgroup ? { subgroups: [finalSubgroup] } : {}),
              },
            ];
        await api("saveSnippetCategories", {
          owner,
          categories: nextCats,
        });
      }
      await api("saveSnippet", {
        owner,
        s: {
          ...s,
          category: finalCategory,
          subgroup: finalSubgroup || undefined,
        },
      });
      close();
      return "词块已保存";
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveCurrent();
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <div className="row editor-bar sticky-bar">
        <button className="icon" aria-label="返回词块库" onClick={close}>
          <ChevronLeft />
        </button>
        <h2>{init.createdAt ? "编辑词块" : "新建词块"}</h2>
        <span className="spacer" />
        <button
          className="primary"
          title="保存词块（Cmd / Ctrl + S）"
          onClick={saveCurrent}
        >
          <Check />
          保存词块
        </button>
      </div>

      <section>
        <div className="cols">
          <label>
            词块名称
            <input
              value={s.name}
              maxLength={120}
              placeholder="如 淡雅水彩 / 银发红瞳 / 仰视"
              onChange={(e) => set({ ...s, name: e.target.value })}
            />
          </label>
          {categories.length > 0 ? (
            <label>
              所属标签
              <select
                aria-label="所属标签"
                value={creatingCat ? NEW_CATEGORY_SENTINEL : s.category}
                onChange={(e) => handleCategorySelect(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
                <option value={NEW_CATEGORY_SENTINEL}>
                  ＋ 新建自定义标签…
                </option>
              </select>
            </label>
          ) : (
            <label>
              自定义标签
              <input
                aria-label="自定义标签"
                value={newCatName}
                maxLength={40}
                placeholder="如 画风 / 人物 / 负面"
                onChange={(e) => {
                  const val = e.target.value;
                  setNewCatName(val);
                  set((prev) => ({
                    ...prev,
                    target: defaultTargetForCategory(val, categories),
                  }));
                }}
              />
            </label>
          )}
        </div>

        {creatingCat && categories.length > 0 && (
          <label>
            新标签名称
            <input
              aria-label="新标签名称"
              value={newCatName}
              maxLength={40}
              placeholder="如 光影 / 构图 / 表情"
              onChange={(e) => {
                const val = e.target.value;
                setNewCatName(val);
                set((prev) => ({
                  ...prev,
                  target: defaultTargetForCategory(val, categories),
                }));
              }}
            />
          </label>
        )}

        {creatingCat && (
          <div className="row wrap" style={{ margin: "6px 0 2px" }}>
            <small style={{ marginRight: 2 }}>快捷填入：</small>
            {SUGGESTED_CATEGORIES.filter(
              (c) => !categories.some((x) => x.name === c.name),
            ).map((c) => (
              <button
                key={c.name}
                type="button"
                className="pill-tab"
                onClick={() => {
                  setNewCatName(c.name);
                  set((prev) => ({ ...prev, target: c.target }));
                }}
              >
                + {c.name}
              </button>
            ))}
          </div>
        )}

        {availableSubgroups.length > 0 ? (
          <>
            <label>
              所属小分组（可选）
              <select
                aria-label="所属小分组"
                value={creatingSub ? NEW_SUBGROUP_SENTINEL : (s.subgroup ?? "")}
                onChange={(e) => handleSubgroupSelect(e.target.value)}
              >
                <option value="">不分组（直接归属标签）</option>
                {availableSubgroups.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
                <option value={NEW_SUBGROUP_SENTINEL}>＋ 新建小分组…</option>
              </select>
            </label>
            {creatingSub && (
              <label>
                新小分组名称
                <input
                  aria-label="新小分组名称"
                  value={newSubName}
                  maxLength={40}
                  placeholder="如 发型 / 瞳色 / 表情"
                  onChange={(e) => setNewSubName(e.target.value)}
                />
              </label>
            )}
          </>
        ) : (
          <label>
            小分组（可选）
            <input
              aria-label="小分组（可选）"
              value={s.subgroup ?? ""}
              maxLength={40}
              placeholder="可选，大标签下的细分组，如 发型 / 瞳色 / 氛围光"
              onChange={(e) => set({ ...s, subgroup: e.target.value })}
            />
          </label>
        )}

        <div className="snippet-target-row">
          <small>拼装归属栏位</small>
          <div className="row wrap" style={{ margin: "4px 0 0" }}>
            {ALL_TARGETS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={s.target === k}
                className={
                  "chip" +
                  (s.target === k
                    ? k === "negative"
                      ? " on negative-chip"
                      : k === "character"
                        ? " on character-chip"
                        : k === "characterNegative"
                          ? " on char-neg-chip"
                          : " on"
                    : "")
                }
                onClick={() => set({ ...s, target: k })}
              >
                {s.target === k && <Check />}
                {TARGET_LABELS[k]}
              </button>
            ))}
          </div>
        </div>

        <label className="row" style={{ marginTop: 8, marginBottom: 4 }}>
          <input
            type="checkbox"
            checked={!!s.pinned}
            onChange={(e) => set({ ...s, pinned: e.target.checked })}
          />
          置顶此词块（优先显示在顶部）
        </label>

        {lifetime(init) && <small>{lifetime(init)}</small>}
      </section>

      <section>
        <div className="row wrap" style={{ margin: "0 0 6px" }}>
          <h3>提示词片段</h3>
          <span className="spacer" />
          <button
            type="button"
            className="link"
            onClick={() => readFromPage("positive")}
          >
            <ArrowDownToLine />
            读正向
          </button>
          <button
            type="button"
            className="link"
            onClick={() => readFromPage("negative")}
          >
            <ArrowDownToLine />
            读反向
          </button>
          <button
            type="button"
            className="link"
            onClick={() =>
              readFromPage(
                s.target === "characterNegative"
                  ? "characterNegative"
                  : "character",
              )
            }
          >
            <UserRound />
            读人物词
          </button>
        </div>
        <PromptBar
          value={s.content}
          onChange={(next) => set({ ...s, content: next })}
          textareaRef={contentRef}
        />
        <textarea
          ref={contentRef}
          aria-label="词块提示词内容"
          rows={5}
          placeholder={
            s.target === "negative" || s.target === "characterNegative"
              ? "如 lowres, bad anatomy, bad hands, blurry"
              : s.target === "character"
                ? "如 1girl, silver hair, red eyes, school uniform"
                : "如 watercolor (medium), soft lighting, painterly"
          }
          value={s.content}
          onChange={(e) => set({ ...s, content: e.target.value })}
        />
        <small>
          支持权重括号与多标签逗号分隔，拼装时自动在下一行用逗号衔接，方便逐行修改。
        </small>
      </section>

      <div className="row wrap">
        <button className="grow" onClick={close}>
          取消编辑
        </button>
        {init.createdAt && onDelete && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              close();
              onDelete(init);
            }}
          >
            <Trash2 />
            删除词块
          </button>
        )}
      </div>
    </>
  );
}

function serializeCategories(cats: SnippetCategory[]): SnippetCategory[] {
  return cats.map((c) => {
    const subs = normalizeSubgroups(c.subgroups);
    return {
      name: c.name,
      target: c.target,
      ...(subs.length ? { subgroups: subs } : {}),
    };
  });
}

function CategoryManager({
  snippets,
  categories,
  customCategories,
  counts,
  owner,
  run,
  close,
}: {
  snippets: Snippet[];
  categories: SnippetCategory[];
  customCategories: SnippetCategory[];
  counts: Map<string, number>;
  owner: string;
  run: Run;
  close: () => void;
}) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState<SnippetTarget>("positive");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const [renameTarget, setRenameTarget] = useState<SnippetTarget>("positive");
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState("");
  const [renamingSub, setRenamingSub] = useState<{
    cat: string;
    from: string;
  } | null>(null);
  const [renameSubTo, setRenameSubTo] = useState("");
  const [confirmRemoveSub, setConfirmRemoveSub] = useState<string | null>(null);

  const addCategory = (catName: string, catTarget: SnippetTarget) =>
    run(async () => {
      const clean = catName.trim();
      if (!clean) throw Error("请输入标签名称");
      if (categories.some((c) => c.name === clean)) throw Error("该标签已存在");
      const base = serializeCategories(categories);
      await api("saveSnippetCategories", {
        owner,
        categories: [...base, { name: clean, target: catTarget }],
      });
      setName("");
      return "已添加标签「" + clean + "」";
    });

  const remove = (catName: string) =>
    run(async () => {
      if ((counts.get(catName) ?? 0) > 0)
        throw Error("该标签下仍有词块，请先改名合并或移走词块");
      await api("saveSnippetCategories", {
        owner,
        categories: serializeCategories(
          customCategories.filter((c) => c.name !== catName),
        ),
      });
      if (expandedCat === catName) setExpandedCat(null);
      return "已删除标签「" + catName + "」";
    });

  const confirmRename = (from: string) =>
    run(async () => {
      const to = renameTo.trim();
      if (!to) throw Error("请输入新的标签名称");
      await api("renameSnippetCategory", {
        owner,
        from,
        to,
        target: renameTarget,
      });
      setRenaming(null);
      if (expandedCat === from) setExpandedCat(to);
      return from === to
        ? `已更新标签「${to}」的默认栏位`
        : `已将标签「${from}」更新为「${to}」`;
    });

  const addSubgroup = (catName: string, subName: string) =>
    run(async () => {
      const clean = subName.trim();
      if (!clean) throw Error("请输入小分组名称");
      const targetCat = categories.find((c) => c.name === catName);
      if (!targetCat) throw Error("未找到所属标签");
      if ((targetCat.subgroups ?? []).includes(clean))
        throw Error("该小分组已存在");
      const next = serializeCategories(
        categories.map((c) =>
          c.name === catName
            ? { ...c, subgroups: [...(c.subgroups ?? []), clean] }
            : c,
        ),
      );
      await api("saveSnippetCategories", { owner, categories: next });
      setNewSubName("");
      return `已在「${catName}」下添加小分组「${clean}」`;
    });

  const confirmRenameSub = (catName: string, from: string) =>
    run(async () => {
      const to = renameSubTo.trim();
      if (!to) throw Error("请输入新的小分组名称");
      await api("renameSnippetSubgroup", {
        owner,
        category: catName,
        from,
        to,
      });
      setRenamingSub(null);
      return from === to
        ? "小分组名称未变化"
        : `已将小分组「${from}」更新为「${to}」`;
    });

  const removeSub = (catName: string, subName: string, subCount: number) => {
    const key = catName + "::" + subName;
    if (subCount > 0 && confirmRemoveSub !== key) {
      setConfirmRemoveSub(key);
      return;
    }
    setConfirmRemoveSub(null);
    run(async () => {
      await api("removeSnippetSubgroup", {
        owner,
        category: catName,
        subgroup: subName,
      });
      return `已移除小分组「${subName}」（原有词块仍保留在「${catName}」下）`;
    });
  };

  const remainingSuggestions = SUGGESTED_CATEGORIES.filter(
    (s) => !categories.some((c) => c.name === s.name),
  );

  return (
    <section className="cat-manager">
      <div className="row">
        <FolderPlus />
        <h3>标签与小分组管理</h3>
        <span className="spacer" />
        <button className="icon" aria-label="收起标签管理" onClick={close}>
          <X />
        </button>
      </div>
      <div className="cat-add-row">
        <input
          aria-label="新建标签名称"
          maxLength={40}
          placeholder="新大标签名（如 画风、人物、光影）"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          aria-label="新标签默认栏位"
          value={target}
          onChange={(e) => setTarget(e.target.value as SnippetTarget)}
        >
          {ALL_TARGETS.map((k) => (
            <option key={k} value={k}>
              {TARGET_LABELS[k]}
            </option>
          ))}
        </select>
        <button className="primary" onClick={() => addCategory(name, target)}>
          添加
        </button>
      </div>
      {remainingSuggestions.length > 0 && (
        <div className="row wrap" style={{ margin: "8px 0 2px" }}>
          <small style={{ marginRight: 2 }}>快捷添加：</small>
          {remainingSuggestions.map((s) => (
            <button
              key={s.name}
              type="button"
              className="pill-tab"
              onClick={() => addCategory(s.name, s.target)}
            >
              + {s.name}
            </button>
          ))}
        </div>
      )}
      {categories.length > 0 ? (
        <div className="cat-list">
          {categories.map((c) => {
            const count = counts.get(c.name) ?? 0;
            const subs = c.subgroups ?? [];
            const isExpanded = expandedCat === c.name;
            return (
              <div
                className={"cat-item" + (isExpanded ? " expanded" : "")}
                key={c.name}
              >
                <div className="cat-item-head">
                  {renaming === c.name ? (
                    <div className="cat-edit-row grow">
                      <input
                        aria-label="重命名标签"
                        value={renameTo}
                        maxLength={40}
                        onChange={(e) => setRenameTo(e.target.value)}
                      />
                      <select
                        aria-label="标签默认栏位"
                        value={renameTarget}
                        onChange={(e) =>
                          setRenameTarget(e.target.value as SnippetTarget)
                        }
                      >
                        {ALL_TARGETS.map((k) => (
                          <option key={k} value={k}>
                            {TARGET_LABELS[k]}
                          </option>
                        ))}
                      </select>
                      <button
                        className="primary"
                        onClick={() => confirmRename(c.name)}
                      >
                        确定
                      </button>
                      <button onClick={() => setRenaming(null)}>取消</button>
                    </div>
                  ) : (
                    <>
                      <span className="grow cat-item-title">
                        {c.name}
                        <small style={{ display: "inline", marginLeft: 6 }}>
                          {TARGET_LABELS[c.target]} · {count} 块
                          {subs.length > 0 ? ` · ${subs.length} 组` : ""}
                        </small>
                      </span>
                      <button
                        type="button"
                        className={"cat-sub-toggle" + (isExpanded ? " on" : "")}
                        aria-expanded={isExpanded}
                        aria-label={"管理 " + c.name + " 的小分组"}
                        title="展开管理该标签下的小分组"
                        onClick={() => {
                          setExpandedCat(isExpanded ? null : c.name);
                          setNewSubName("");
                          setRenamingSub(null);
                        }}
                      >
                        {isExpanded ? <ChevronDown /> : <ChevronRight />}
                        小分组
                      </button>
                      <button
                        className="icon"
                        title="编辑或改名合并标签"
                        onClick={() => {
                          setRenaming(c.name);
                          setRenameTo(c.name);
                          setRenameTarget(c.target);
                        }}
                      >
                        <Pencil />
                      </button>
                      <button
                        className="icon danger"
                        title={
                          count > 0
                            ? "标签下仍有词块，可点编辑改名合并或先移走词块"
                            : "删除空标签"
                        }
                        disabled={count > 0}
                        onClick={() => remove(c.name)}
                      >
                        <Trash2 />
                      </button>
                    </>
                  )}
                </div>

                {isExpanded && (
                  <div className="cat-sub-panel">
                    <div className="cat-sub-add">
                      <input
                        aria-label={"在 " + c.name + " 下新建小分组"}
                        maxLength={40}
                        placeholder={`在「${c.name}」下添加小分组（如 发型、表情）`}
                        value={newSubName}
                        onChange={(e) => setNewSubName(e.target.value)}
                      />
                      <button
                        className="tonal"
                        onClick={() => addSubgroup(c.name, newSubName)}
                      >
                        <Plus />
                        添加
                      </button>
                    </div>
                    {subs.length > 0 ? (
                      <div className="cat-sub-list">
                        {subs.map((sub) => {
                          const subCount = snippets.filter(
                            (x) => x.category === c.name && x.subgroup === sub,
                          ).length;
                          const isRenamingThis =
                            renamingSub?.cat === c.name &&
                            renamingSub.from === sub;
                          return (
                            <div className="cat-sub-item" key={sub}>
                              {isRenamingThis ? (
                                <div className="cat-edit-row grow">
                                  <input
                                    aria-label="重命名小分组"
                                    value={renameSubTo}
                                    maxLength={40}
                                    onChange={(e) =>
                                      setRenameSubTo(e.target.value)
                                    }
                                  />
                                  <button
                                    className="primary"
                                    onClick={() =>
                                      confirmRenameSub(c.name, sub)
                                    }
                                  >
                                    确定
                                  </button>
                                  <button onClick={() => setRenamingSub(null)}>
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <CornerDownRight className="cat-sub-arrow" />
                                  <span className="grow cat-item-title">
                                    {sub}
                                    <small
                                      style={{
                                        display: "inline",
                                        marginLeft: 6,
                                      }}
                                    >
                                      {subCount} 块
                                    </small>
                                  </span>
                                  <button
                                    className="icon"
                                    aria-label={"重命名小分组 " + sub}
                                    title="重命名或合并小分组"
                                    onClick={() => {
                                      setRenamingSub({
                                        cat: c.name,
                                        from: sub,
                                      });
                                      setRenameSubTo(sub);
                                    }}
                                  >
                                    <Pencil />
                                  </button>
                                  <button
                                    className={
                                      confirmRemoveSub === c.name + "::" + sub
                                        ? "danger-confirm"
                                        : "icon danger"
                                    }
                                    aria-label={"移除小分组 " + sub}
                                    title={
                                      subCount > 0
                                        ? "移除小分组（保留词块在当前标签下）"
                                        : "删除空小分组"
                                    }
                                    onClick={() =>
                                      removeSub(c.name, sub, subCount)
                                    }
                                  >
                                    {confirmRemoveSub ===
                                    c.name + "::" + sub ? (
                                      "确认移除"
                                    ) : (
                                      <Trash2 />
                                    )}
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <small style={{ marginTop: 6 }}>
                        暂无小分组；添加后即可在「{c.name}
                        」大标签下按二级分组筛选与整理词块。
                      </small>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <small style={{ marginTop: 8 }}>
          所有标签均由你自由定制，每个大标签下还可细分子分组。上方输入标签名或点快捷添加即可开始。
        </small>
      )}
    </section>
  );
}

export function SnippetWorkbench({
  state,
  run,
  onCreatePreset,
}: {
  state: State;
  run: Run;
  onCreatePreset: (draft: Preset) => void;
}) {
  const snippets: Snippet[] = state.snippets ?? [];
  const customCategories: SnippetCategory[] =
    state.settings.snippetCategories ?? [];
  const { owner } = state;

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    loadSelection(owner),
  );
  const [weights, setWeights] = useState<Record<string, number>>(() =>
    loadWeights(owner),
  );
  const [roleIndex, setRoleIndex] = useState<number>(0);
  const [activeCategory, setActiveCategory] = useState<string>("全部");
  const [activeSubgroup, setActiveSubgroup] = useState<string>("全部");
  const [query, setQuery] = useState("");
  const [savedView, setSavedView] = useState<"compact" | "cards" | null>(() =>
    loadSnippetView(),
  );
  const [workMode, setWorkMode] = useState<"assemble" | "direct">(() =>
    loadSnippetMode(),
  );
  const [directOp, setDirectOp] = useState<"append" | "replace">(() =>
    loadDirectOp(),
  );
  const [editing, setEditing] = useState<Snippet | null>(null);
  const [manageCats, setManageCats] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditing(null);
    setManageCats(false);
    setActiveCategory("全部");
    setActiveSubgroup("全部");
    setSelectedIds(loadSelection(owner));
    setWeights(loadWeights(owner));
  }, [owner]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (e.key === "/" && !inInput && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
      } else if (e.key === "Escape" && query) {
        setQuery("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, query]);

  const categories = useMemo(
    () => allCategories(snippets, customCategories),
    [snippets, customCategories],
  );

  useEffect(() => {
    if (
      activeCategory !== "全部" &&
      !categories.some((c) => c.name === activeCategory)
    ) {
      setActiveCategory("全部");
      setActiveSubgroup("全部");
    }
  }, [activeCategory, categories]);

  const activeCategoryObj = useMemo(
    () =>
      activeCategory === "全部"
        ? undefined
        : categories.find((c) => c.name === activeCategory),
    [activeCategory, categories],
  );
  const activeSubgroups = activeCategoryObj?.subgroups ?? [];

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of snippets) {
      map.set(s.category, (map.get(s.category) ?? 0) + 1);
    }
    return map;
  }, [snippets]);

  const { subCounts, ungroupedInActive } = useMemo(() => {
    const map = new Map<string, number>();
    let ungrouped = 0;
    if (activeCategory !== "全部") {
      for (const s of snippets) {
        if (s.category !== activeCategory) continue;
        if (s.subgroup) map.set(s.subgroup, (map.get(s.subgroup) ?? 0) + 1);
        else ungrouped++;
      }
    }
    return { subCounts: map, ungroupedInActive: ungrouped };
  }, [activeCategory, snippets]);

  useEffect(() => {
    if (activeSubgroup === "全部") return;
    if (activeSubgroup === UNGROUPED_SENTINEL) {
      if (ungroupedInActive === 0) setActiveSubgroup("全部");
      return;
    }
    if (!activeSubgroups.includes(activeSubgroup)) setActiveSubgroup("全部");
  }, [activeSubgroup, activeSubgroups, ungroupedInActive]);

  const assembled = useMemo(
    () => assembleSnippets(selectedIds, snippets, weights),
    [selectedIds, snippets, weights],
  );

  const hasCharacterSelected = Boolean(
    assembled.character || assembled.characterNegative,
  );

  const updateSelected = (next: string[]) => {
    setSelectedIds(next);
    saveSelection(owner, next);
    if (!next.length) {
      setWeights({});
      saveWeights(owner, {});
    }
  };

  const adjustWeight = (id: string, delta: number) => {
    const cur = weights[id] ?? 1;
    const nextW = clampWeight(cur + delta);
    const next = { ...weights };
    if (Math.abs(nextW - 1) < 0.001) delete next[id];
    else next[id] = nextW;
    setWeights(next);
    saveWeights(owner, next);
  };

  const togglePin = (item: Snippet) =>
    run(async () => {
      await api("saveSnippet", {
        owner,
        s: { ...item, pinned: !item.pinned },
      });
      return item.pinned
        ? `已取消置顶词块「${item.name}」`
        : `已置顶词块「${item.name}」`;
    });

  const deleteSnippet = (item: Snippet, picked: boolean) =>
    run(async () => {
      const u = await api<{ snippets?: Snippet[] }>("saveSnippet", {
        owner,
        s: { ...item, deleted: true },
      });
      if (picked) updateSelected(selectedIds.filter((x) => x !== item.id));
      const deletedRow = u?.snippets?.find((x) => x.id === item.id);
      return {
        text: `已删除词块「${item.name}」`,
        actionLabel: "撤销",
        onAction: () =>
          run(async () => {
            if (!deletedRow) throw Error("无法恢复该词块");
            await api("saveSnippet", {
              owner,
              s: {
                ...item,
                rev: deletedRow.rev,
                history: deletedRow.history,
                deleted: undefined,
              },
            });
            return `已恢复词块「${item.name}」`;
          }),
      };
    });

  const toggleSelect = (id: string) => {
    updateSelected(
      selectedIds.includes(id)
        ? selectedIds.filter((x) => x !== id)
        : [...selectedIds, id],
    );
  };

  const moveSelected = (id: string, delta: number) => {
    const ids = assembled.items.map((x) => x.id);
    const idx = ids.indexOf(id);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return;
    const copy = [...ids];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    updateSelected(copy);
  };

  const undoPageWrite = () =>
    run(async () => {
      const errors = await page<string[]>("undo", { owner });
      return errors?.length
        ? "部分项未能恢复：" + errors.join("、")
        : "已撤回刚才的页面写入";
    });

  const applyToPage = (
    payload: {
      positive?: string;
      negative?: string;
      character?: string;
      characterNegative?: string;
      roleIndex?: number;
      blocks?: Partial<Record<SnippetTarget, BlockSpec[]>>;
    },
    mode: "replace" | "append",
    label?: string,
  ) =>
    run(async () => {
      if (
        !payload.positive &&
        !payload.negative &&
        !payload.character &&
        !payload.characterNegative
      )
        throw Error("请先勾选要拼装的词块");
      const errors = await page<string[]>("applySnippets", {
        owner,
        ...payload,
        mode,
      });
      if (errors?.length) return "未应用：" + errors.join("、");
      const text =
        label ||
        (mode === "append"
          ? "已追加拼装结果到生图页"
          : "已覆盖填入生图页对应栏位");
      return {
        text,
        actionLabel: "撤回",
        onAction: undoPageWrite,
      };
    });

  if (editing) {
    return (
      <SnippetEditor
        init={editing}
        snippets={snippets}
        categories={categories}
        customCategories={customCategories}
        owner={owner}
        close={() => setEditing(null)}
        onDelete={(item) => deleteSnippet(item, selectedIds.includes(item.id))}
        run={run}
      />
    );
  }

  const switchWorkMode = (next: "assemble" | "direct") => {
    setWorkMode(next);
    saveSnippetMode(next);
  };

  const switchDirectOp = (next: "append" | "replace") => {
    setDirectOp(next);
    saveDirectOp(next);
  };

  const sendSingleToPage = (item: Snippet, mode: "append" | "replace") => {
    const isChar =
      item.target === "character" || item.target === "characterNegative";
    const dest = isChar ? roleTargetLabel : "生图页";
    return applyToPage(
      {
        positive: item.target === "positive" ? item.content : undefined,
        negative: item.target === "negative" ? item.content : undefined,
        character: item.target === "character" ? item.content : undefined,
        characterNegative:
          item.target === "characterNegative" ? item.content : undefined,
        roleIndex,
        blocks: buildSnippetSpecs([item]),
      },
      mode,
      mode === "replace"
        ? `已将「${item.name}」覆盖填入${dest}`
        : `已追加「${item.name}」到${dest}`,
    );
  };

  const effectiveView: "compact" | "cards" =
    savedView ?? (snippets.length >= 10 ? "compact" : "cards");
  const toggleView = () => {
    const next = effectiveView === "compact" ? "cards" : "compact";
    setSavedView(next);
    saveSnippetView(next);
  };

  const q = query.trim().toLowerCase();
  const visible = snippets
    .filter((s) => {
      if (activeCategory !== "全部" && s.category !== activeCategory)
        return false;
      if (activeCategory !== "全部" && activeSubgroup !== "全部") {
        if (activeSubgroup === UNGROUPED_SENTINEL) {
          if (s.subgroup) return false;
        } else if (s.subgroup !== activeSubgroup) {
          return false;
        }
      }
      if (!q) return true;
      return [s.name, s.category, s.subgroup ?? "", s.content]
        .join(" ")
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff) return pinDiff;
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });

  const pickRandomFromVisible = () => {
    if (workMode === "direct") {
      if (!visible.length) {
        run(async () => {
          throw Error("当前筛选范围内没有可抽选的词块");
        });
        return;
      }
      const picked = visible[Math.floor(Math.random() * visible.length)];
      sendSingleToPage(picked, directOp);
      return;
    }
    run(async () => {
      const candidates = visible.filter((s) => !selectedIds.includes(s.id));
      if (!candidates.length)
        throw Error(
          visible.length
            ? "当前列表中的词块已全部选入拼装台"
            : "当前筛选范围内没有可抽选的词块",
        );
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      updateSelected([...selectedIds, picked.id]);
      return `已随机抽选词块「${picked.name}」`;
    });
  };

  const newDraftForCurrentCategory = () =>
    freshSnippet(
      activeCategory === "全部" ? (categories[0]?.name ?? "") : activeCategory,
      undefined,
      categories,
      activeCategory !== "全部" &&
        activeSubgroup !== "全部" &&
        activeSubgroup !== UNGROUPED_SENTINEL
        ? activeSubgroup
        : "",
    );

  const selectCategory = (cat: string) => {
    setActiveCategory(cat);
    setActiveSubgroup("全部");
  };

  const roleTargetLabel = roleIndex < 0 ? "新角色" : `角色 #${roleIndex + 1}`;
  const showSubgroupSections =
    activeCategory !== "全部" &&
    activeSubgroup === "全部" &&
    activeSubgroups.length > 0 &&
    !q;

  const groupedSections: { key: string; label: string; items: Snippet[] }[] =
    showSubgroupSections
      ? [
          ...activeSubgroups
            .map((sub) => ({
              key: sub,
              label: sub,
              items: visible.filter((x) => x.subgroup === sub),
            }))
            .filter((sec) => sec.items.length > 0),
          ...(visible.some((x) => !x.subgroup)
            ? [
                {
                  key: UNGROUPED_SENTINEL,
                  label: "未分组",
                  items: visible.filter((x) => !x.subgroup),
                },
              ]
            : []),
        ]
      : [];

  const renderSnippetCard = (item: Snippet) => {
    const orderIndex = assembled.items.findIndex((x) => x.id === item.id);
    const picked = orderIndex >= 0;
    const tone = targetTone(item.target);
    const cls = targetClass(item.target);
    const isChar =
      item.target === "character" || item.target === "characterNegative";
    const isDirect = workMode === "direct";
    const handlePrimaryClick = () => {
      if (isDirect) sendSingleToPage(item, directOp);
      else toggleSelect(item.id);
    };
    return (
      <section
        key={item.id}
        className={
          "snippet-card" + (!isDirect && picked ? " picked" + cls : "")
        }
      >
        <div className="row card-head">
          <button
            type="button"
            aria-pressed={isDirect ? undefined : picked}
            aria-label={
              isDirect
                ? `放入页面 ${item.name}`
                : (picked ? "移出拼装 " : "加入拼装 ") + item.name
            }
            className={
              "snippet-pick" + (!isDirect && picked ? " on" + cls : "")
            }
            title={
              isDirect
                ? directOp === "replace"
                  ? "点击直接覆盖填入生图页"
                  : "点击直接追加到生图页"
                : undefined
            }
            onClick={handlePrimaryClick}
          >
            {isDirect ? (
              <ArrowUpRight />
            ) : picked ? (
              `#${orderIndex + 1}`
            ) : (
              <Plus />
            )}
          </button>
          <div className="grow snippet-click-area" onClick={handlePrimaryClick}>
            <strong>{item.name}</strong>
            <div className="preset-meta">
              <span className={"tag-pill " + tone}>{item.category}</span>
              {item.subgroup && (
                <span className="tag-pill subgroup-pill">{item.subgroup}</span>
              )}
              {item.target !== "positive" &&
                item.category !== TARGET_LABELS[item.target] && (
                  <span className={"tag-pill " + tone}>
                    {TARGET_LABELS[item.target]}
                  </span>
                )}
              {item.updatedAt && (
                <span className="tag-pill" title={lifetime(item)}>
                  {stamp(item.updatedAt)}
                </span>
              )}
            </div>
          </div>
          <div className="preset-actions">
            <button
              className={"icon pin-btn" + (item.pinned ? " pinned" : "")}
              aria-label={(item.pinned ? "取消置顶 " : "置顶 ") + item.name}
              title={item.pinned ? "取消置顶" : "置顶常用词块"}
              onClick={() => togglePin(item)}
            >
              <Star />
            </button>
            <button
              className="icon"
              title="编辑"
              onClick={() => setEditing(item)}
            >
              <Pencil />
            </button>
            <button
              className="icon"
              title="复制"
              onClick={() =>
                setEditing({
                  ...item,
                  id: uid(),
                  rev: uid(),
                  history: [],
                  pinned: undefined,
                  createdAt: undefined,
                  updatedAt: undefined,
                  name: item.name + " 副本",
                })
              }
            >
              <Copy />
            </button>
            <button
              className="icon danger"
              title="删除（支持撤销）"
              onClick={() => deleteSnippet(item, picked)}
            >
              <Trash2 />
            </button>
          </div>
        </div>

        <div
          className="preset-snippet snippet-click-area"
          onClick={handlePrimaryClick}
        >
          {item.content}
        </div>

        <div className="row">
          <small>
            {isDirect
              ? directOp === "replace"
                ? "点击卡片直接覆盖填入页面"
                : "点击卡片直接追加到页面"
              : picked
                ? `已在拼装台第 ${orderIndex + 1} 位`
                : "点击卡片加入拼装"}
          </small>
          <span className="spacer" />
          <button
            className="link"
            onClick={() =>
              sendSingleToPage(item, isDirect ? directOp : "append")
            }
          >
            {isDirect && directOp === "replace"
              ? isChar
                ? `覆盖到${roleTargetLabel}`
                : "覆盖到页面"
              : isChar
                ? `+ 追加到${roleTargetLabel}`
                : "+ 追加到页面"}
          </button>
        </div>
      </section>
    );
  };

  const renderCompactChip = (item: Snippet) => {
    const orderIndex = assembled.items.findIndex((x) => x.id === item.id);
    const picked = orderIndex >= 0;
    const cls = targetClass(item.target);
    const isDirect = workMode === "direct";
    return (
      <div
        key={item.id}
        className={
          "snippet-chip-item" +
          cls +
          (!isDirect && picked ? " picked" : "") +
          (item.pinned ? " is-pinned" : "")
        }
        title={[
          item.name,
          item.subgroup ? `${item.category} / ${item.subgroup}` : item.category,
          item.content,
        ].join("\n")}
      >
        <button
          type="button"
          className="snippet-chip-main"
          aria-pressed={isDirect ? undefined : picked}
          aria-label={
            isDirect
              ? `放入页面 ${item.name}`
              : (picked ? "移出拼装 " : "加入拼装 ") + item.name
          }
          onClick={() =>
            isDirect ? sendSingleToPage(item, directOp) : toggleSelect(item.id)
          }
        >
          {!isDirect && picked ? (
            <span className="snippet-chip-order">#{orderIndex + 1}</span>
          ) : (
            <span className={"snippet-chip-dot" + cls} aria-hidden="true" />
          )}
          <span className="snippet-chip-name">{item.name}</span>
          {item.pinned && <Star className="snippet-chip-star" />}
        </button>
        {!isDirect && (
          <button
            type="button"
            className="snippet-chip-act send"
            aria-label={"直接放入页面 " + item.name}
            title="单独直接追加到生图页"
            onClick={() => sendSingleToPage(item, "append")}
          >
            <ArrowUpRight />
          </button>
        )}
        <button
          type="button"
          className="snippet-chip-act"
          aria-label={"编辑 " + item.name}
          title="编辑词块"
          onClick={() => setEditing(item)}
        >
          <Pencil />
        </button>
        <button
          type="button"
          className="snippet-chip-act del"
          aria-label={"删除词块 " + item.name}
          title="删除词块（支持撤销）"
          onClick={() => deleteSnippet(item, picked)}
        >
          <X />
        </button>
      </div>
    );
  };

  const renderSnippetList = (list: Snippet[]) =>
    effectiveView === "compact" ? (
      <div className="snippet-chip-grid">{list.map(renderCompactChip)}</div>
    ) : (
      list.map(renderSnippetCard)
    );

  const hasCharacterSnippets = snippets.some(
    (s) => s.target === "character" || s.target === "characterNegative",
  );

  return (
    <div
      className={
        workMode === "assemble" && assembled.items.length > 0
          ? "has-assembly-dock"
          : ""
      }
    >
      <div className="row title-bar">
        <h2>
          词块库 <em>{snippets.length}</em>
        </h2>
        <span className="spacer" />
        {snippets.length > 0 && (
          <>
            <button
              className="icon"
              aria-label={
                effectiveView === "compact"
                  ? "切换为词块卡片视图"
                  : "切换为词块紧凑胶囊视图"
              }
              title={
                effectiveView === "compact"
                  ? "切换为详细卡片视图"
                  : "切换为紧凑胶囊视图（一屏多选）"
              }
              onClick={toggleView}
            >
              {effectiveView === "compact" ? <LayoutGrid /> : <List />}
            </button>
            <button
              className="icon"
              aria-label="随机抽选词块"
              title="从当前筛选范围随机抽 1 个词块加入拼装"
              onClick={pickRandomFromVisible}
            >
              <Dices />
            </button>
          </>
        )}
        <button
          className={manageCats ? "tonal" : ""}
          onClick={() => setManageCats(!manageCats)}
        >
          <FolderPlus />
          标签
        </button>
        <button
          className="primary"
          onClick={() => setEditing(newDraftForCurrentCategory())}
        >
          <Plus />
          新建词块
        </button>
      </div>

      {manageCats && (
        <CategoryManager
          snippets={snippets}
          categories={categories}
          customCategories={customCategories}
          counts={counts}
          owner={owner}
          run={run}
          close={() => setManageCats(false)}
        />
      )}

      {snippets.length > 0 && (
        <div className="snippet-mode-bar">
          <div
            className="snippet-mode-seg"
            role="tablist"
            aria-label="词块点击行为"
          >
            <button
              type="button"
              role="tab"
              aria-selected={workMode === "direct"}
              className={workMode === "direct" ? "on" : ""}
              title="点击任意词块直接单独放入 NovelAI 生图页"
              onClick={() => switchWorkMode("direct")}
            >
              <Zap />
              直放页面
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={workMode === "assemble"}
              className={workMode === "assemble" ? "on" : ""}
              title="多选词块在拼装台组合、调序、调权后统一填入"
              onClick={() => switchWorkMode("assemble")}
            >
              <Blocks />
              多选拼装
            </button>
          </div>
          {workMode === "direct" && (
            <div
              className="snippet-mode-seg compact-seg"
              role="tablist"
              aria-label="直放写入方式"
            >
              <button
                type="button"
                role="tab"
                aria-selected={directOp === "append"}
                className={directOp === "append" ? "on" : ""}
                onClick={() => switchDirectOp("append")}
              >
                追加
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={directOp === "replace"}
                className={directOp === "replace" ? "on" : ""}
                onClick={() => switchDirectOp("replace")}
              >
                覆盖
              </button>
            </div>
          )}
        </div>
      )}

      {workMode === "direct" && snippets.length > 0 && (
        <div className="direct-hint-bar">
          <small className="grow">
            点任意词块即可单独{directOp === "replace" ? "覆盖填入" : "追加到"}
            生图页（支持顶部撤回）
          </small>
          {hasCharacterSnippets && (
            <select
              aria-label="直放人物目标"
              className="direct-role-select"
              value={String(roleIndex)}
              onChange={(e) => setRoleIndex(Number(e.target.value))}
            >
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <option key={i} value={String(i)}>
                  角色 #{i + 1}
                </option>
              ))}
              <option value="-1">＋ 新角色</option>
            </select>
          )}
        </div>
      )}

      {workMode === "assemble" && (
        <section
          className={
            "assembly-tray" + (assembled.items.length ? " active" : "")
          }
        >
          <div className="row">
            <Blocks />
            <h3>
              拼装台
              {assembled.items.length > 0 && (
                <em>{assembled.items.length} 块</em>
              )}
            </h3>
            <span className="spacer" />
            {assembled.items.length > 0 && (
              <>
                <button
                  className="link"
                  title="复制拼装后的提示词"
                  onClick={() =>
                    run(async () => {
                      const sections = [
                        assembled.positive && ["基础正向", assembled.positive],
                        assembled.negative && ["基础反向", assembled.negative],
                        assembled.character && [
                          "人物正向",
                          assembled.character,
                        ],
                        assembled.characterNegative && [
                          "人物反向",
                          assembled.characterNegative,
                        ],
                      ].filter(Boolean) as [string, string][];
                      const text =
                        sections.length === 1
                          ? sections[0][1]
                          : sections
                              .map(([title, body]) => `${title}：\n${body}`)
                              .join("\n\n");
                      await navigator.clipboard.writeText(text);
                      return "已复制拼装结果";
                    })
                  }
                >
                  <ClipboardCopy />
                  复制
                </button>
                <button className="link" onClick={() => updateSelected([])}>
                  清空
                </button>
              </>
            )}
          </div>

          {!assembled.items.length ? (
            <small style={{ marginTop: 4 }}>
              点击下方词块卡片即可勾选加入拼装，支持基础正向/反向与人物正向/反向词自由组合。
            </small>
          ) : (
            <>
              <div className="assembly-order">
                {assembled.items.map((item, idx) => {
                  const w = weights[item.id] ?? 1;
                  const hasCustomW = Math.abs(w - 1) >= 0.001;
                  return (
                    <div
                      key={item.id}
                      className={"assembly-chip" + targetClass(item.target)}
                    >
                      <span className="assembly-index">{idx + 1}</span>
                      <span className="assembly-label">
                        <b>
                          {item.category}
                          {item.subgroup ? ` / ${item.subgroup}` : ""}
                        </b>{" "}
                        · {item.name}
                      </span>
                      <span
                        className="weight-stepper"
                        title="临时微调此词块拼装权重"
                      >
                        <button
                          type="button"
                          className="icon"
                          aria-label={"降低权重 " + item.name}
                          onClick={() => adjustWeight(item.id, -0.1)}
                        >
                          <Minus />
                        </button>
                        {hasCustomW && (
                          <button
                            type="button"
                            className="weight-badge"
                            title="点击重置为 1.0"
                            onClick={() => adjustWeight(item.id, 1 - w)}
                          >
                            {formatWeightNumber(w)}x
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon"
                          aria-label={"增加权重 " + item.name}
                          onClick={() => adjustWeight(item.id, 0.1)}
                        >
                          <Plus />
                        </button>
                      </span>
                      <button
                        className="icon"
                        aria-label={"前移 " + item.name}
                        disabled={idx === 0}
                        onClick={() => moveSelected(item.id, -1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        className="icon"
                        aria-label={"后移 " + item.name}
                        disabled={idx === assembled.items.length - 1}
                        onClick={() => moveSelected(item.id, 1)}
                      >
                        <ArrowDown />
                      </button>
                      <button
                        className="icon danger"
                        aria-label={"移出 " + item.name}
                        onClick={() => toggleSelect(item.id)}
                      >
                        <X />
                      </button>
                    </div>
                  );
                })}
              </div>

              {hasCharacterSelected && (
                <label className="role-target-row">
                  <span className="row" style={{ gap: 5 }}>
                    <UserRound />
                    人物词写入目标
                  </span>
                  <select
                    aria-label="人物词写入目标"
                    value={String(roleIndex)}
                    onChange={(e) => setRoleIndex(Number(e.target.value))}
                  >
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <option key={i} value={String(i)}>
                        角色 #{i + 1}（无则自动创建）
                      </option>
                    ))}
                    <option value="-1">＋ 新增角色槽位</option>
                  </select>
                </label>
              )}

              {assembled.positive && (
                <div className="assembly-preview-block">
                  <small>基础正向预览</small>
                  <div
                    className="split-preview"
                    aria-label="正向拼接预览"
                    style={{ marginBottom: 4 }}
                  >
                    {assembled.positive}
                  </div>
                </div>
              )}

              {assembled.negative && (
                <div className="assembly-preview-block">
                  <small>基础反向预览</small>
                  <div
                    className="split-preview negative-preview"
                    aria-label="反向拼接预览"
                    style={{ marginBottom: 4 }}
                  >
                    {assembled.negative}
                  </div>
                </div>
              )}

              {assembled.character && (
                <div className="assembly-preview-block">
                  <small>人物正向预览（{roleTargetLabel}）</small>
                  <div
                    className="split-preview character-preview"
                    aria-label="人物正向拼接预览"
                    style={{ marginBottom: 4 }}
                  >
                    {assembled.character}
                  </div>
                </div>
              )}

              {assembled.characterNegative && (
                <div className="assembly-preview-block">
                  <small>人物反向预览（{roleTargetLabel}）</small>
                  <div
                    className="split-preview char-neg-preview"
                    aria-label="人物反向拼接预览"
                    style={{ marginBottom: 4 }}
                  >
                    {assembled.characterNegative}
                  </div>
                </div>
              )}

              <div className="row wrap" style={{ marginBottom: 0 }}>
                <button
                  className="primary"
                  onClick={() =>
                    applyToPage(
                      {
                        positive: assembled.positive,
                        negative: assembled.negative,
                        character: assembled.character,
                        characterNegative: assembled.characterNegative,
                        roleIndex,
                        blocks: buildSnippetSpecs(assembled.items, weights),
                      },
                      "append",
                    )
                  }
                >
                  <Plus />
                  追加到页面
                </button>
                <button
                  className="tonal"
                  onClick={() =>
                    applyToPage(
                      {
                        positive: assembled.positive,
                        negative: assembled.negative,
                        character: assembled.character,
                        characterNegative: assembled.characterNegative,
                        roleIndex,
                        blocks: buildSnippetSpecs(assembled.items, weights),
                      },
                      "replace",
                    )
                  }
                >
                  覆盖填入
                </button>
                <button
                  onClick={() =>
                    onCreatePreset(presetFromAssembly(assembled, "", weights))
                  }
                >
                  <Layers />
                  存为整套预设
                </button>
              </div>
              <small style={{ marginTop: 6 }}>
                仅写入本次选中的栏位，未选栏位保持生图页原样。
              </small>
            </>
          )}
        </section>
      )}

      {categories.length > 0 && (
        <div className="filter-bar" role="tablist" aria-label="词块标签筛选">
          <button
            className={"pill-tab" + (activeCategory === "全部" ? " on" : "")}
            onClick={() => selectCategory("全部")}
          >
            全部 ({snippets.length})
          </button>
          {categories.map((c) => {
            const count = counts.get(c.name) ?? 0;
            return (
              <button
                key={c.name}
                className={
                  "pill-tab" +
                  (activeCategory === c.name ? " on" : "") +
                  (c.target === "negative"
                    ? " neg-pill"
                    : c.target === "character"
                      ? " char-pill"
                      : c.target === "characterNegative"
                        ? " char-neg-pill"
                        : "")
                }
                onClick={() => selectCategory(c.name)}
              >
                {c.name}
                {count > 0 ? ` (${count})` : ""}
              </button>
            );
          })}
        </div>
      )}

      {activeCategory !== "全部" && activeSubgroups.length > 0 && (
        <div
          className="subgroup-bar"
          role="tablist"
          aria-label="词块小分组筛选"
        >
          <span className="subgroup-bar-icon" aria-hidden="true">
            <CornerDownRight />
          </span>
          <button
            className={
              "pill-tab sub-pill" + (activeSubgroup === "全部" ? " on" : "")
            }
            onClick={() => setActiveSubgroup("全部")}
          >
            全部 ({counts.get(activeCategory) ?? 0})
          </button>
          {activeSubgroups.map((sub) => {
            const subCount = subCounts.get(sub) ?? 0;
            return (
              <button
                key={sub}
                className={
                  "pill-tab sub-pill" + (activeSubgroup === sub ? " on" : "")
                }
                onClick={() => setActiveSubgroup(sub)}
              >
                {sub}
                {subCount > 0 ? ` (${subCount})` : ""}
              </button>
            );
          })}
          {ungroupedInActive > 0 && (
            <button
              className={
                "pill-tab sub-pill" +
                (activeSubgroup === UNGROUPED_SENTINEL ? " on" : "")
              }
              onClick={() => setActiveSubgroup(UNGROUPED_SENTINEL)}
            >
              未分组 ({ungroupedInActive})
            </button>
          )}
        </div>
      )}

      {snippets.length >= 4 && (
        <div className="search-box">
          <Search />
          <input
            ref={searchRef}
            aria-label="搜索词块"
            placeholder="搜索词块名称、标签、小分组或提示词… (按 / 聚焦)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              className="icon"
              aria-label="清空词块搜索"
              onClick={() => setQuery("")}
            >
              <X />
            </button>
          )}
        </div>
      )}

      {!snippets.length && (
        <section className="empty">
          <div className="orb">
            <Sparkles />
          </div>
          <h2>把常用提示词拆成积木存起来</h2>
          <p>
            按你的习惯自由创建大标签与二级小分组分类保存，拼装时按行自动换行衔接，方便逐行修改。
          </p>
          <button onClick={() => setEditing(newDraftForCurrentCategory())}>
            <Plus />
            新建第一个词块
          </button>
        </section>
      )}

      {!!snippets.length && !visible.length && (
        <section className="empty">
          <p>
            {query
              ? `未找到匹配「${query}」的词块`
              : activeSubgroup !== "全部" &&
                  activeSubgroup !== UNGROUPED_SENTINEL
                ? `「${activeCategory} / ${activeSubgroup}」下还没有词块`
                : `「${activeCategory}」标签下还没有词块`}
          </p>
          <div className="row" style={{ justifyContent: "center" }}>
            {query ? (
              <button onClick={() => setQuery("")}>显示全部词块</button>
            ) : (
              <button onClick={() => setEditing(newDraftForCurrentCategory())}>
                <Plus />
                在「
                {activeSubgroup !== "全部" &&
                activeSubgroup !== UNGROUPED_SENTINEL
                  ? `${activeCategory} / ${activeSubgroup}`
                  : activeCategory}
                」下新建词块
              </button>
            )}
          </div>
        </section>
      )}

      {showSubgroupSections
        ? groupedSections.map((sec) => (
            <div className="subgroup-section" key={sec.key}>
              <div className="subgroup-heading">
                <button
                  type="button"
                  className="subgroup-heading-btn"
                  onClick={() => setActiveSubgroup(sec.key)}
                >
                  <CornerDownRight />
                  <span>{sec.label}</span>
                  <em>{sec.items.length}</em>
                </button>
              </div>
              {renderSnippetList(sec.items)}
            </div>
          ))
        : renderSnippetList(visible)}

      {workMode === "assemble" && assembled.items.length > 0 && (
        <div className="assembly-dock" aria-label="快捷拼装操作条">
          <button
            type="button"
            className="dock-count"
            title="回到顶部查看拼装详情"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <Blocks />
            <span>已选 {assembled.items.length} 块</span>
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="primary"
            onClick={() =>
              applyToPage(
                {
                  positive: assembled.positive,
                  negative: assembled.negative,
                  character: assembled.character,
                  characterNegative: assembled.characterNegative,
                  roleIndex,
                  blocks: buildSnippetSpecs(assembled.items, weights),
                },
                "append",
              )
            }
          >
            <Plus />
            追加
          </button>
          <button
            type="button"
            className="tonal"
            onClick={() =>
              applyToPage(
                {
                  positive: assembled.positive,
                  negative: assembled.negative,
                  character: assembled.character,
                  characterNegative: assembled.characterNegative,
                  roleIndex,
                  blocks: buildSnippetSpecs(assembled.items, weights),
                },
                "replace",
              )
            }
          >
            覆盖
          </button>
          <button
            type="button"
            className="icon"
            aria-label="清空拼装台"
            title="清空已选词块"
            onClick={() => updateSelected([])}
          >
            <X />
          </button>
        </div>
      )}
    </div>
  );
}
