import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  Ban,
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
  GitBranch,
  Layers,
  LayoutGrid,
  Link2,
  List,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Unlink,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { api, page, type State } from "./client.ts";
import {
  uid,
  type BranchMode,
  type Fields,
  type Preset,
  type Snippet,
  type SnippetCategory,
  type SnippetTarget,
} from "./model.ts";
import {
  allCategories,
  assembleSnippets,
  branchGroupLabel,
  buildBranchTree,
  defaultBranchSelection,
  defaultTargetForCategory,
  freshSnippet,
  negativeTargetForMaster,
  normalizeSubgroups,
  presetFromAssembly,
  resolveMasterBundle,
  subgroupsForCategory,
  SUGGESTED_BRANCH_GROUPS,
  SUGGESTED_CATEGORIES,
  TARGET_LABELS,
  toggleBranchInSelection,
  type BranchGroupBucket,
  type BranchTree,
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

function loadBranchPicks(owner: string): Record<string, string[]> {
  try {
    const raw = sessionStorage.getItem("nai-branch-picks:" + owner);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        out[k] = v.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveBranchPicks(owner: string, picks: Record<string, string[]>) {
  try {
    sessionStorage.setItem("nai-branch-picks:" + owner, JSON.stringify(picks));
  } catch {}
}

function SnippetEditor({
  init,
  snippets,
  branchTree,
  categories,
  customCategories,
  owner,
  close,
  onDelete,
  run,
}: {
  init: Snippet;
  snippets: Snippet[];
  branchTree: BranchTree;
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

  const ownChildren = branchTree.childrenByParent.get(init.id) ?? [];
  const ownGroups = branchTree.groupsByParent.get(init.id) ?? [];
  const masterCandidates = useMemo(
    () => branchTree.roots.filter((r) => r.id !== s.id),
    [branchTree.roots, s.id],
  );
  const selectedParent = useMemo(
    () =>
      s.parentId
        ? masterCandidates.find((m) => m.id === s.parentId)
        : undefined,
    [s.parentId, masterCandidates],
  );
  const parentExistingGroups = useMemo(
    () =>
      selectedParent
        ? (branchTree.groupsByParent.get(selectedParent.id) ?? []).map(
            (g) => g.name,
          )
        : [],
    [selectedParent, branchTree.groupsByParent],
  );
  const suggestedGroups = useMemo(() => {
    const seen = new Set(parentExistingGroups);
    return [
      ...parentExistingGroups.map((name) => ({ name, negative: false })),
      ...SUGGESTED_BRANCH_GROUPS.filter((g) => !seen.has(g.name)).map((g) => ({
        name: g.name,
        negative: Boolean(g.negative),
      })),
    ];
  }, [parentExistingGroups]);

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
      const finalParentId = s.parentId?.trim() || undefined;
      const finalBranchGroup = finalParentId
        ? (s.branchGroup ?? "").trim()
        : undefined;
      if (finalParentId && !finalBranchGroup)
        throw Error("请填写分支分组名（如 服装 / 发型 / 专属反向）");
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
          parentId: finalParentId,
          branchGroup: finalBranchGroup,
          branchDefault: finalParentId ? Boolean(s.branchDefault) : undefined,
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

        {ownChildren.length > 0 ? (
          <div className="branch-editor-info">
            <div className="row" style={{ gap: 6 }}>
              <GitBranch />
              <strong>主词块（已关联 {ownChildren.length} 个分支）</strong>
            </div>
            <small>
              包含分组：
              {ownGroups
                .map((g) => `${g.name} (${g.items.length})`)
                .join(" · ")}
              。返回词块库后可展开管理分支、切换单/多选或继续收编词块。
            </small>
          </div>
        ) : (
          masterCandidates.length > 0 && (
            <div className="branch-editor-box">
              <div className="row" style={{ gap: 6, marginBottom: 6 }}>
                <GitBranch />
                <strong>主分关联（可选）</strong>
              </div>
              <label>
                归属主词块
                <select
                  aria-label="归属主词块"
                  value={s.parentId ?? ""}
                  onChange={(e) => {
                    const pid = e.target.value || undefined;
                    const nextParent = pid
                      ? masterCandidates.find((m) => m.id === pid)
                      : undefined;
                    set((prev) => ({
                      ...prev,
                      parentId: pid,
                      branchGroup: pid
                        ? prev.branchGroup?.trim() ||
                          (prev.target === "negative" ||
                          prev.target === "characterNegative"
                            ? "专属反向"
                            : "服装")
                        : undefined,
                      branchDefault: pid ? prev.branchDefault : undefined,
                      ...(nextParent && !prev.createdAt && !prev.branchGroup
                        ? {
                            category: nextParent.category,
                            subgroup: nextParent.subgroup,
                          }
                        : {}),
                    }));
                  }}
                >
                  <option value="">独立词块（不归属主词块）</option>
                  {masterCandidates.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}（{m.category}
                      {m.subgroup ? ` / ${m.subgroup}` : ""}）
                    </option>
                  ))}
                </select>
              </label>

              {selectedParent && (
                <>
                  <label>
                    分支分组名
                    <input
                      aria-label="分支分组名"
                      maxLength={40}
                      placeholder="如 服装 / 发型 / 表情 / 配饰 / 专属反向"
                      value={s.branchGroup ?? ""}
                      onChange={(e) =>
                        set({ ...s, branchGroup: e.target.value })
                      }
                    />
                  </label>
                  <div className="row wrap" style={{ margin: "4px 0 8px" }}>
                    <small style={{ marginRight: 2 }}>快捷分组：</small>
                    {suggestedGroups.map((g) => (
                      <button
                        key={g.name}
                        type="button"
                        className={
                          "pill-tab" +
                          ((s.branchGroup ?? "").trim() === g.name ? " on" : "")
                        }
                        onClick={() =>
                          set((prev) => ({
                            ...prev,
                            branchGroup: g.name,
                            ...(g.negative
                              ? {
                                  target: negativeTargetForMaster(
                                    selectedParent.target,
                                  ),
                                  branchDefault: prev.branchDefault ?? true,
                                }
                              : {}),
                          }))
                        }
                      >
                        {g.name}
                      </button>
                    ))}
                  </div>
                  <label className="row" style={{ margin: "2px 0 0" }}>
                    <input
                      type="checkbox"
                      checked={!!s.branchDefault}
                      onChange={(e) =>
                        set({ ...s, branchDefault: e.target.checked })
                      }
                    />
                    设为「{s.branchGroup?.trim() || "该分组"}
                    」默认搭配（使用主词块时自动带出）
                  </label>
                </>
              )}
              <small style={{ marginTop: 4 }}>
                归属到主词块后，此词块平时会收纳在主词块内部，展开角色即可一键换装或切换特征。
              </small>
            </div>
          )
        )}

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

function AttachBranchPanel({
  master,
  candidates,
  existingGroups,
  owner,
  run,
  onDone,
  close,
}: {
  master: Snippet;
  candidates: Snippet[];
  existingGroups: string[];
  owner: string;
  run: Run;
  onDone: () => void;
  close: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState(existingGroups[0] || "服装");
  const [asDefault, setAsDefault] = useState(false);
  const [syncTarget, setSyncTarget] = useState(false);

  const q = filter.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return candidates;
    return candidates.filter((s) =>
      [s.name, s.category, s.subgroup ?? "", s.content]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [candidates, q]);

  const pickedSet = useMemo(() => new Set(pickedIds), [pickedIds]);
  const hasTargetDiff = useMemo(
    () =>
      candidates.some(
        (s) =>
          pickedSet.has(s.id) &&
          s.target !== master.target &&
          s.target !== negativeTargetForMaster(master.target),
      ),
    [candidates, pickedSet, master.target],
  );

  const quickGroups = useMemo(() => {
    const seen = new Set(existingGroups);
    return [
      ...existingGroups,
      ...SUGGESTED_BRANCH_GROUPS.map((g) => g.name).filter((n) => !seen.has(n)),
    ];
  }, [existingGroups]);

  const togglePick = (id: string) =>
    setPickedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const submit = () =>
    run(async () => {
      const grp = groupName.trim();
      if (!grp) throw Error("请填写分支分组名（如 服装 / 发型）");
      if (!pickedIds.length) throw Error("请先勾选至少一个已有词块");
      await api("attachSnippets", {
        owner,
        parentId: master.id,
        snippetIds: pickedIds,
        branchGroup: grp,
        syncTarget: hasTargetDiff && syncTarget,
        branchDefault: asDefault ? true : undefined,
      });
      onDone();
      return `已将 ${pickedIds.length} 个词块收编到「${master.name} / ${grp}」`;
    });

  return (
    <div className="attach-panel">
      <div className="row" style={{ marginBottom: 6 }}>
        <Link2 />
        <strong>收编已有词块到「{master.name}」</strong>
        <span className="spacer" />
        <button
          type="button"
          className="icon"
          aria-label="关闭收编面板"
          onClick={close}
        >
          <X />
        </button>
      </div>

      {!candidates.length ? (
        <small>
          当前没有其他可收编的独立词块，可以直接点击「新建分支」创建专属服装或发型。
        </small>
      ) : (
        <>
          <label style={{ marginBottom: 6 }}>
            归入分支分组
            <input
              aria-label="收编目标分支分组"
              maxLength={40}
              placeholder="如 服装 / 发型 / 表情 / 专属反向"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
          </label>
          <div className="row wrap" style={{ marginBottom: 8 }}>
            {quickGroups.map((g) => (
              <button
                key={g}
                type="button"
                className={"pill-tab" + (groupName.trim() === g ? " on" : "")}
                onClick={() => setGroupName(g)}
              >
                {g}
              </button>
            ))}
          </div>

          {candidates.length >= 4 && (
            <div className="search-box compact-search">
              <Search />
              <input
                aria-label="筛选可收编词块"
                placeholder="筛选要收编的已有词块…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {filter && (
                <button
                  type="button"
                  className="icon"
                  aria-label="清空筛选"
                  onClick={() => setFilter("")}
                >
                  <X />
                </button>
              )}
            </div>
          )}

          <div
            className="attach-list"
            role="listbox"
            aria-label="可收编词块列表"
          >
            {filtered.map((item) => {
              const checked = pickedSet.has(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  className={"attach-row" + (checked ? " on" : "")}
                  onClick={() => togglePick(item.id)}
                >
                  <span className={"attach-check" + (checked ? " on" : "")}>
                    {checked && <Check />}
                  </span>
                  <span className="attach-row-body">
                    <span className="attach-row-title">
                      <b>{item.name}</b>
                      <span className={"tag-pill " + targetTone(item.target)}>
                        {item.category}
                      </span>
                      {item.target !== master.target && (
                        <span className={"tag-pill " + targetTone(item.target)}>
                          {TARGET_LABELS[item.target]}
                        </span>
                      )}
                    </span>
                    <span className="attach-row-preview">{item.content}</span>
                  </span>
                </button>
              );
            })}
            {!filtered.length && (
              <small style={{ padding: "8px 4px", display: "block" }}>
                未找到匹配的独立词块
              </small>
            )}
          </div>

          <label className="row" style={{ marginTop: 6, marginBottom: 4 }}>
            <input
              type="checkbox"
              checked={asDefault}
              onChange={(e) => setAsDefault(e.target.checked)}
            />
            同时设为该组默认搭配
          </label>
          {hasTargetDiff && (
            <label className="row" style={{ marginTop: 2, marginBottom: 4 }}>
              <input
                type="checkbox"
                checked={syncTarget}
                onChange={(e) => setSyncTarget(e.target.checked)}
              />
              将跨栏位词块对齐为「{TARGET_LABELS[master.target]}」
            </label>
          )}

          <div className="row wrap" style={{ marginTop: 8, marginBottom: 0 }}>
            <button
              type="button"
              className="primary"
              disabled={!pickedIds.length}
              onClick={submit}
            >
              <Link2 />
              收编已选 ({pickedIds.length})
            </button>
            <button type="button" onClick={close}>
              取消
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function RoleTargetBar({
  pageRoles,
  roleIndex,
  onSelect,
  compact,
}: {
  pageRoles: { count: number; names: string[] };
  roleIndex: number;
  onSelect: (index: number) => void;
  compact?: boolean;
}) {
  const slotCount = Math.min(
    22,
    Math.max(1, pageRoles.count, roleIndex >= 0 ? roleIndex + 1 : 1),
  );
  return (
    <div
      className={"role-bar" + (compact ? " compact" : "")}
      role="group"
      aria-label={compact ? "快捷选择目标角色" : "目标角色选择"}
    >
      <span className="role-bar-label">
        <UserRound />
        {compact ? "放入目标" : "人物目标"}
      </span>
      <div className="role-bar-pills">
        {Array.from({ length: slotCount }, (_, i) => {
          const exists = i < pageRoles.count;
          const rawName = (pageRoles.names[i] ?? "").trim();
          const shortName =
            rawName.length > 8 ? rawName.slice(0, 8) + "…" : rawName;
          const active = roleIndex === i;
          return (
            <button
              key={i}
              type="button"
              aria-pressed={active}
              className={
                "role-pill" + (active ? " on" : "") + (exists ? " live" : "")
              }
              title={
                exists
                  ? rawName
                    ? `页面已有角色 #${i + 1}（${rawName}）`
                    : `页面已有角色 #${i + 1}`
                  : `角色 #${i + 1}（页面尚未创建，放入时自动新建）`
              }
              onClick={() => onSelect(i)}
            >
              {exists && <span className="role-live-dot" aria-hidden="true" />}
              角色 #{i + 1}
              {shortName && (
                <span className="role-pill-name">· {shortName}</span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={roleIndex < 0}
          className={"role-pill new-role" + (roleIndex < 0 ? " on" : "")}
          title="放入时在生图页自动新增一个新角色槽位"
          onClick={() => onSelect(-1)}
        >
          ＋ 新角色
        </button>
      </div>
    </div>
  );
}

function BranchDrawer({
  master,
  groups,
  activeIds,
  defaultIds,
  inChipGrid,
  workMode,
  directOp,
  masterPicked,
  roleTargetLabel,
  roleIndex,
  pageRoles,
  onSelectRole,
  searchQuery,
  attaching,
  attachCandidates,
  owner,
  run,
  onToggleBranch,
  onToggleGroupMode,
  onResetDefaults,
  onCreateBranch,
  onToggleAttach,
  onCloseAttach,
  onEditBranch,
  onDetachBranch,
  onDeleteBranch,
  onSendBundle,
  onSendMasterOnly,
  onToggleMasterAssemble,
}: {
  master: Snippet;
  groups: BranchGroupBucket[];
  activeIds: string[];
  defaultIds: string[];
  inChipGrid?: boolean;
  workMode: "assemble" | "direct";
  directOp: "append" | "replace";
  masterPicked: boolean;
  roleTargetLabel: string;
  roleIndex: number;
  pageRoles: { count: number; names: string[] };
  onSelectRole: (index: number) => void;
  searchQuery: string;
  attaching: boolean;
  attachCandidates: Snippet[];
  owner: string;
  run: Run;
  onToggleBranch: (branch: Snippet, group: BranchGroupBucket) => void;
  onToggleGroupMode: (group: BranchGroupBucket) => void;
  onResetDefaults: () => void;
  onCreateBranch: (presetGroup?: string, negative?: boolean) => void;
  onToggleAttach: () => void;
  onCloseAttach: () => void;
  onEditBranch: (branch: Snippet) => void;
  onDetachBranch: (branch: Snippet) => void;
  onDeleteBranch: (branch: Snippet) => void;
  onSendBundle: (mode: "append" | "replace") => void;
  onSendMasterOnly: (mode: "append" | "replace") => void;
  onToggleMasterAssemble: () => void;
}) {
  const activeSet = useMemo(() => new Set(activeIds), [activeIds]);
  const bundle = useMemo(
    () => resolveMasterBundle(master, activeIds, groups),
    [master, activeIds, groups],
  );
  const isCustomSelection = useMemo(() => {
    if (activeIds.length !== defaultIds.length) return true;
    const defSet = new Set(defaultIds);
    return activeIds.some((id) => !defSet.has(id));
  }, [activeIds, defaultIds]);

  const hasCharInBundle = bundle.some(
    (x) => x.target === "character" || x.target === "characterNegative",
  );
  const q = searchQuery.trim().toLowerCase();
  const isHit = (item: Snippet) =>
    Boolean(q) &&
    [item.name, branchGroupLabel(item), item.content]
      .join(" ")
      .toLowerCase()
      .includes(q);

  return (
    <div className={"branch-drawer" + (inChipGrid ? " in-chip-grid" : "")}>
      <div className="branch-drawer-head">
        <span className="row" style={{ gap: 5 }}>
          <GitBranch />
          <strong>
            {inChipGrid ? `${master.name} · 分支搭配` : "专属分支搭配"}
          </strong>
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="link"
          title="在此主词块下新建服装/发型等分支词块"
          onClick={() => onCreateBranch()}
        >
          <Plus />
          新建分支
        </button>
        <button
          type="button"
          className="link"
          title="为此主词块添加专属负面修正词（默认自动带出）"
          onClick={() => onCreateBranch("专属反向", true)}
        >
          <Ban />
          专属反向
        </button>
        <button
          type="button"
          className="link"
          title="把词块库里已保存的词块收编到该主词块下"
          onClick={onToggleAttach}
        >
          <Link2 />
          收编已有
        </button>
      </div>

      {attaching && (
        <AttachBranchPanel
          master={master}
          candidates={attachCandidates}
          existingGroups={groups.map((g) => g.name)}
          owner={owner}
          run={run}
          onDone={onCloseAttach}
          close={onCloseAttach}
        />
      )}

      {!groups.length && !attaching && (
        <small className="branch-empty-hint">
          还没有关联任何分支，可点击上方「新建分支」「专属反向」或「收编已有」为「
          {master.name}」挂载服装、发型或专属负面词。
        </small>
      )}

      {groups.map((group) => (
        <div className="branch-group" key={group.name}>
          <div className="branch-group-head">
            <span className="branch-group-title">{group.name}</span>
            <button
              type="button"
              className={
                "branch-mode-pill" + (group.mode === "multi" ? " multi" : "")
              }
              title={
                group.mode === "single"
                  ? "当前单选互斥（点新款自动换旧款），点击切换为多选叠加"
                  : "当前多选叠加（可同时选多个），点击切换为单选互斥"
              }
              onClick={() => onToggleGroupMode(group)}
            >
              {group.mode === "single" ? "单选互斥" : "多选叠加"}
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="link branch-group-add"
              title={`在「${group.name}」分组下新建分支`}
              onClick={() =>
                onCreateBranch(group.name, /反向|负面|修正/i.test(group.name))
              }
            >
              <Plus />
            </button>
          </div>

          <div className="branch-chip-list">
            {group.items.map((item) => {
              const on = activeSet.has(item.id);
              const cls = targetClass(item.target);
              const hit = isHit(item);
              return (
                <div
                  key={item.id}
                  className={
                    "branch-chip" +
                    cls +
                    (on ? " on" : "") +
                    (hit ? " search-hit" : "")
                  }
                  title={[
                    item.name + (item.branchDefault ? "（默认）" : ""),
                    `${group.name} · ${TARGET_LABELS[item.target]}`,
                    item.content,
                  ].join("\n")}
                >
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`${group.name} ${item.name}`}
                    className="branch-chip-main"
                    onClick={() => onToggleBranch(item, group)}
                  >
                    <span
                      className={
                        "branch-indicator " +
                        (group.mode === "single" ? "radio" : "check") +
                        (on ? " on" : "") +
                        cls
                      }
                      aria-hidden="true"
                    >
                      {group.mode === "multi" && on && <Check />}
                    </span>
                    <span className="branch-chip-name">{item.name}</span>
                    {item.branchDefault && (
                      <span className="branch-default-tag" title="该组默认搭配">
                        默认
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="branch-chip-act"
                    aria-label={"编辑分支 " + item.name}
                    title="编辑分支词块"
                    onClick={() => onEditBranch(item)}
                  >
                    <Pencil />
                  </button>
                  <button
                    type="button"
                    className="branch-chip-act"
                    aria-label={"移出主词块 " + item.name}
                    title="移出主词块（恢复为独立词块）"
                    onClick={() => onDetachBranch(item)}
                  >
                    <Unlink />
                  </button>
                  <button
                    type="button"
                    className="branch-chip-act del"
                    aria-label={"删除分支 " + item.name}
                    title="删除分支词块（支持撤销）"
                    onClick={() => onDeleteBranch(item)}
                  >
                    <X />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {groups.length > 0 && (
        <div className="branch-drawer-foot">
          <div className="branch-summary">
            <small>
              当前搭配（{bundle.length} 块）：
              <b>{bundle.map((x) => x.name).join(" + ")}</b>
            </small>
            {isCustomSelection && (
              <button
                type="button"
                className="link"
                title="恢复为各分组默认搭配"
                onClick={onResetDefaults}
              >
                <RotateCcw />
                重置默认
              </button>
            )}
          </div>
          {hasCharInBundle && (pageRoles.count > 1 || roleIndex !== 0) && (
            <RoleTargetBar
              pageRoles={pageRoles}
              roleIndex={roleIndex}
              onSelect={onSelectRole}
              compact
            />
          )}
          <div className="row wrap" style={{ margin: 0 }}>
            {workMode === "direct" ? (
              <>
                <button
                  type="button"
                  className="primary"
                  onClick={() => onSendBundle(directOp)}
                >
                  <ArrowUpRight />
                  {directOp === "replace"
                    ? hasCharInBundle
                      ? `整组覆盖到${roleTargetLabel}`
                      : "整组覆盖到页面"
                    : hasCharInBundle
                      ? `整组追加到${roleTargetLabel}`
                      : "整组追加到页面"}
                </button>
                <button
                  type="button"
                  onClick={() => onSendMasterOnly(directOp)}
                >
                  仅放主词块
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={masterPicked ? "tonal" : "primary"}
                  onClick={onToggleMasterAssemble}
                >
                  <Blocks />
                  {masterPicked ? "从拼装台整组移出" : "整组加入拼装台"}
                </button>
                <button type="button" onClick={() => onSendBundle("append")}>
                  <ArrowUpRight />
                  {hasCharInBundle
                    ? `直接追加到${roleTargetLabel}`
                    : "直接追加到页面"}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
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
  const [branchPicks, setBranchPicks] = useState<Record<string, string[]>>(() =>
    loadBranchPicks(owner),
  );
  const [expandedMasters, setExpandedMasters] = useState<
    Record<string, boolean>
  >({});
  const [attachingMasterId, setAttachingMasterId] = useState<string | null>(
    null,
  );
  const [roleIndex, setRoleIndex] = useState<number>(0);
  const [pageRoles, setPageRoles] = useState<{
    count: number;
    names: string[];
  }>({ count: 0, names: [] });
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

  const branchTree = useMemo(() => buildBranchTree(snippets), [snippets]);

  const refreshPageRoles = async (): Promise<{
    count: number;
    names: string[];
  } | null> => {
    try {
      const res = await page<{ count?: number; names?: string[] }>("roles");
      if (res && typeof res.count === "number") {
        const next = {
          count: Math.max(0, Math.floor(res.count)),
          names: Array.isArray(res.names) ? res.names.map(String) : [],
        };
        setPageRoles(next);
        return next;
      }
    } catch {}
    return null;
  };

  useEffect(() => {
    void refreshPageRoles();
    const boundTabId =
      typeof location !== "undefined"
        ? Number(new URLSearchParams(location.search).get("tab")) || 0
        : 0;
    const onMsg = (m: any, sender: chrome.runtime.MessageSender) => {
      if (m?.op !== "pageRoles" || !m.roles) return;
      if (boundTabId > 0 && sender?.tab?.id && sender.tab.id !== boundTabId)
        return;
      const count = Math.max(0, Math.floor(Number(m.roles.count) || 0));
      const names = Array.isArray(m.roles.names)
        ? m.roles.names.map(String)
        : [];
      setPageRoles({ count, names });
    };
    const onFocus = () => {
      void refreshPageRoles();
    };
    const onVis = () => {
      if (!document.hidden) void refreshPageRoles();
    };
    chrome.runtime?.onMessage?.addListener(onMsg);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      chrome.runtime?.onMessage?.removeListener(onMsg);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [owner]);

  useEffect(() => {
    setEditing(null);
    setManageCats(false);
    setAttachingMasterId(null);
    setExpandedMasters({});
    setActiveCategory("全部");
    setActiveSubgroup("全部");
    setSelectedIds(loadSelection(owner));
    setWeights(loadWeights(owner));
    setBranchPicks(loadBranchPicks(owner));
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
    for (const s of branchTree.roots) {
      map.set(s.category, (map.get(s.category) ?? 0) + 1);
    }
    return map;
  }, [branchTree.roots]);

  const { subCounts, ungroupedInActive } = useMemo(() => {
    const map = new Map<string, number>();
    let ungrouped = 0;
    if (activeCategory !== "全部") {
      for (const s of branchTree.roots) {
        if (s.category !== activeCategory) continue;
        if (s.subgroup) map.set(s.subgroup, (map.get(s.subgroup) ?? 0) + 1);
        else ungrouped++;
      }
    }
    return { subCounts: map, ungroupedInActive: ungrouped };
  }, [activeCategory, branchTree.roots]);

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

  const q = query.trim().toLowerCase();
  const branchSearchHits = useMemo(() => {
    const hits = new Set<string>();
    if (!q) return hits;
    for (const [pid, children] of branchTree.childrenByParent) {
      if (
        children.some((c) =>
          [c.name, branchGroupLabel(c), c.category, c.subgroup ?? "", c.content]
            .join(" ")
            .toLowerCase()
            .includes(q),
        )
      ) {
        hits.add(pid);
      }
    }
    return hits;
  }, [q, branchTree.childrenByParent]);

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
      const childCount = (branchTree.childrenByParent.get(item.id) ?? [])
        .length;
      const u = await api<{ snippets?: Snippet[] }>("saveSnippet", {
        owner,
        s: { ...item, deleted: true },
      });
      if (picked) updateSelected(selectedIds.filter((x) => x !== item.id));
      const deletedRow = u?.snippets?.find((x) => x.id === item.id);
      return {
        text: childCount
          ? `已删除主词块「${item.name}」（其下 ${childCount} 个分支暂转为独立词块）`
          : `已删除词块「${item.name}」`,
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

  const detachBranch = (branch: Snippet) =>
    run(async () => {
      await api("detachSnippet", { owner, snippetId: branch.id });
      return `已将「${branch.name}」移出主词块，恢复为独立词块`;
    });

  const activeBranchIdsFor = (master: Snippet): string[] => {
    const groups = branchTree.groupsByParent.get(master.id) ?? [];
    if (!groups.length) return [];
    const validIds = new Set(
      (branchTree.childrenByParent.get(master.id) ?? []).map((x) => x.id),
    );
    const saved = branchPicks[master.id];
    if (saved !== undefined) {
      return saved.filter((id) => validIds.has(id));
    }
    return defaultBranchSelection(master, groups);
  };

  const setMasterBranchPick = (masterId: string, ids: string[] | undefined) => {
    setBranchPicks((prev) => {
      const next = { ...prev };
      if (ids === undefined) delete next[masterId];
      else next[masterId] = ids;
      saveBranchPicks(owner, next);
      return next;
    });
  };

  const toggleMasterExpand = (masterId: string) => {
    setExpandedMasters((prev) => {
      const nextOpen = !prev[masterId];
      if (!nextOpen && attachingMasterId === masterId) {
        setAttachingMasterId(null);
      }
      return { ...prev, [masterId]: nextOpen };
    });
  };

  const toggleBranchPick = (
    master: Snippet,
    branch: Snippet,
    group: BranchGroupBucket,
  ) => {
    const current = activeBranchIdsFor(master);
    const nextBranchIds = toggleBranchInSelection(
      current,
      branch,
      group.items,
      group.mode,
    );
    setMasterBranchPick(master.id, nextBranchIds);

    // If this master is already in the assembly tray, live-sync its branch selection
    // (including in-place replacement for single-select groups).
    if (workMode === "assemble" && selectedIds.includes(master.id)) {
      const siblingSet = new Set(group.items.map((x) => x.id));
      const hadSibling = selectedIds.some((id) => siblingSet.has(id));
      if (
        hadSibling ||
        group.mode === "multi" ||
        selectedIds.includes(branch.id)
      ) {
        updateSelected(
          toggleBranchInSelection(selectedIds, branch, group.items, group.mode),
        );
      } else {
        // Insert new branch right after master & its currently assembled children
        const childSet = new Set(
          (branchTree.childrenByParent.get(master.id) ?? []).map((x) => x.id),
        );
        let insertAt = selectedIds.indexOf(master.id) + 1;
        for (let i = insertAt; i < selectedIds.length; i++) {
          if (childSet.has(selectedIds[i])) insertAt = i + 1;
        }
        const copy = [...selectedIds];
        copy.splice(insertAt, 0, branch.id);
        updateSelected(copy);
      }
    }
  };

  const toggleBranchGroupMode = (master: Snippet, group: BranchGroupBucket) =>
    run(async () => {
      const nextMode: BranchMode = group.mode === "single" ? "multi" : "single";
      const nextModes: Record<string, BranchMode> = {
        ...(master.branchModes ?? {}),
        [group.name]: nextMode,
      };
      await api("saveSnippet", {
        owner,
        s: { ...master, branchModes: nextModes },
      });
      if (nextMode === "single") {
        // Keep at most one active pick in this group
        const cur = activeBranchIdsFor(master);
        const grpSet = new Set(group.items.map((x) => x.id));
        let kept = false;
        const trimmed = cur.filter((id) => {
          if (!grpSet.has(id)) return true;
          if (!kept) {
            kept = true;
            return true;
          }
          return false;
        });
        if (trimmed.length !== cur.length) {
          setMasterBranchPick(master.id, trimmed);
        }
      }
      return `「${master.name} / ${group.name}」已切为${nextMode === "single" ? "单选互斥" : "多选叠加"}`;
    });

  const resetMasterDefaults = (master: Snippet) => {
    const groups = branchTree.groupsByParent.get(master.id) ?? [];
    const defs = defaultBranchSelection(master, groups);
    setMasterBranchPick(master.id, undefined);
    if (workMode === "assemble" && selectedIds.includes(master.id)) {
      const childSet = new Set(
        (branchTree.childrenByParent.get(master.id) ?? []).map((x) => x.id),
      );
      const withoutChildren = selectedIds.filter((id) => !childSet.has(id));
      const idx = withoutChildren.indexOf(master.id);
      if (idx >= 0) {
        const copy = [...withoutChildren];
        copy.splice(idx + 1, 0, ...defs);
        updateSelected(copy);
      }
    }
  };

  const toggleMasterBundleInAssembly = (master: Snippet) => {
    const children = branchTree.childrenByParent.get(master.id) ?? [];
    if (!children.length) {
      toggleSelect(master.id);
      return;
    }
    const childSet = new Set(children.map((x) => x.id));
    if (selectedIds.includes(master.id)) {
      updateSelected(
        selectedIds.filter((id) => id !== master.id && !childSet.has(id)),
      );
      return;
    }
    const groups = branchTree.groupsByParent.get(master.id) ?? [];
    const bundle = resolveMasterBundle(
      master,
      activeBranchIdsFor(master),
      groups,
    );
    const existing = new Set(selectedIds);
    const additions = bundle.map((x) => x.id).filter((id) => !existing.has(id));
    updateSelected([...selectedIds, ...additions]);
  };

  const createBranchDraft = (
    master: Snippet,
    presetGroup?: string,
    isNegative = false,
  ): Snippet => {
    const target = isNegative
      ? negativeTargetForMaster(master.target)
      : master.target;
    const base = freshSnippet(
      master.category,
      target,
      categories,
      master.subgroup ?? "",
    );
    return {
      ...base,
      parentId: master.id,
      branchGroup: presetGroup ?? (isNegative ? "专属反向" : "服装"),
      ...(isNegative ? { branchDefault: true } : {}),
    };
  };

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
      let resolvedLabel = label;
      if (payload.character || payload.characterNegative) {
        const latest = await refreshPageRoles();
        if (
          payload.roleIndex !== undefined &&
          payload.roleIndex < 0 &&
          latest &&
          latest.count > 0
        ) {
          const createdIdx = latest.count - 1;
          setRoleIndex(createdIdx);
          if (resolvedLabel) {
            resolvedLabel = resolvedLabel.replace(
              "新角色",
              `角色 #${createdIdx + 1}`,
            );
          }
        }
      }
      const text =
        resolvedLabel ||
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
        branchTree={branchTree}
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

  const sendMasterBundleToPage = (
    master: Snippet,
    mode: "append" | "replace",
  ) => {
    const groups = branchTree.groupsByParent.get(master.id) ?? [];
    const bundle = resolveMasterBundle(
      master,
      activeBranchIdsFor(master),
      groups,
    );
    if (bundle.length <= 1) return sendSingleToPage(master, mode);
    const res = assembleSnippets(
      bundle.map((x) => x.id),
      bundle,
    );
    const hasChar = Boolean(res.character || res.characterNegative);
    const dest = hasChar ? roleTargetLabel : "生图页";
    const branchNames = bundle
      .slice(1)
      .map((x) => x.name)
      .join(" + ");
    return applyToPage(
      {
        positive: res.positive || undefined,
        negative: res.negative || undefined,
        character: res.character || undefined,
        characterNegative: res.characterNegative || undefined,
        roleIndex,
        blocks: buildSnippetSpecs(res.items),
      },
      mode,
      mode === "replace"
        ? `已将「${master.name} + ${branchNames}」（${bundle.length} 块）覆盖填入${dest}`
        : `已追加「${master.name} + ${branchNames}」（${bundle.length} 块）到${dest}`,
    );
  };

  const effectiveView: "compact" | "cards" =
    savedView ?? (branchTree.roots.length >= 10 ? "compact" : "cards");
  const toggleView = () => {
    const next = effectiveView === "compact" ? "cards" : "compact";
    setSavedView(next);
    saveSnippetView(next);
  };

  const visible = branchTree.roots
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
      if (branchSearchHits.has(s.id)) return true;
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
      sendMasterBundleToPage(picked, directOp);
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
      const groups = branchTree.groupsByParent.get(picked.id) ?? [];
      if (groups.length) {
        toggleMasterBundleInAssembly(picked);
        const count = resolveMasterBundle(
          picked,
          activeBranchIdsFor(picked),
          groups,
        ).length;
        return `已随机抽选主词块「${picked.name}」（含搭配共 ${count} 块）`;
      }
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

  const attachCandidatesFor = (master: Snippet) =>
    branchTree.roots.filter(
      (r) =>
        r.id !== master.id &&
        !(branchTree.childrenByParent.get(r.id)?.length ?? 0),
    );

  const renderBranchDrawer = (master: Snippet, inChipGrid = false) => {
    const groups = branchTree.groupsByParent.get(master.id) ?? [];
    const activeIds = activeBranchIdsFor(master);
    const defaultIds = defaultBranchSelection(master, groups);
    const masterPicked = selectedIds.includes(master.id);
    return (
      <BranchDrawer
        master={master}
        groups={groups}
        activeIds={activeIds}
        defaultIds={defaultIds}
        inChipGrid={inChipGrid}
        workMode={workMode}
        directOp={directOp}
        masterPicked={masterPicked}
        roleTargetLabel={roleTargetLabel}
        roleIndex={roleIndex}
        pageRoles={pageRoles}
        onSelectRole={setRoleIndex}
        searchQuery={query}
        attaching={attachingMasterId === master.id}
        attachCandidates={attachCandidatesFor(master)}
        owner={owner}
        run={run}
        onToggleBranch={(branch, group) =>
          toggleBranchPick(master, branch, group)
        }
        onToggleGroupMode={(group) => toggleBranchGroupMode(master, group)}
        onResetDefaults={() => resetMasterDefaults(master)}
        onCreateBranch={(presetGroup, isNeg) =>
          setEditing(createBranchDraft(master, presetGroup, isNeg))
        }
        onToggleAttach={() =>
          setAttachingMasterId((cur) => (cur === master.id ? null : master.id))
        }
        onCloseAttach={() => setAttachingMasterId(null)}
        onEditBranch={(branch) => setEditing(branch)}
        onDetachBranch={(branch) => detachBranch(branch)}
        onDeleteBranch={(branch) =>
          deleteSnippet(branch, selectedIds.includes(branch.id))
        }
        onSendBundle={(mode) => sendMasterBundleToPage(master, mode)}
        onSendMasterOnly={(mode) => sendSingleToPage(master, mode)}
        onToggleMasterAssemble={() => toggleMasterBundleInAssembly(master)}
      />
    );
  };

  const renderSnippetCard = (item: Snippet) => {
    const orderIndex = assembled.items.findIndex((x) => x.id === item.id);
    const picked = orderIndex >= 0;
    const tone = targetTone(item.target);
    const cls = targetClass(item.target);
    const isChar =
      item.target === "character" || item.target === "characterNegative";
    const isDirect = workMode === "direct";
    const groups = branchTree.groupsByParent.get(item.id) ?? [];
    const childCount = (branchTree.childrenByParent.get(item.id) ?? []).length;
    const activeIds = activeBranchIdsFor(item);
    const isExpanded =
      Boolean(expandedMasters[item.id]) ||
      branchSearchHits.has(item.id) ||
      attachingMasterId === item.id;
    const handlePrimaryClick = () => {
      if (isDirect) {
        if (childCount > 0) sendMasterBundleToPage(item, directOp);
        else sendSingleToPage(item, directOp);
      } else {
        toggleMasterBundleInAssembly(item);
      }
    };
    return (
      <section
        key={item.id}
        className={
          "snippet-card" +
          (!isDirect && picked ? " picked" + cls : "") +
          (childCount > 0 ? " has-branches" : "")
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
                ? childCount > 0
                  ? directOp === "replace"
                    ? `点击按当前搭配（含 ${activeIds.length} 分支）覆盖填入生图页`
                    : `点击按当前搭配（含 ${activeIds.length} 分支）追加到生图页`
                  : directOp === "replace"
                    ? "点击直接覆盖填入生图页"
                    : "点击直接追加到生图页"
                : childCount > 0
                  ? `点击整组加入/移出拼装（含 ${activeIds.length} 分支）`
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
              {childCount > 0 && (
                <span
                  className="tag-pill branch-badge-pill"
                  title={groups
                    .map((g) => `${g.name} (${g.items.length})`)
                    .join(" · ")}
                >
                  <GitBranch />
                  {groups
                    .slice(0, 2)
                    .map((g) => `${g.name} ${g.items.length}`)
                    .join(" · ")}
                  {groups.length > 2 ? ` +${groups.length - 2}` : ""}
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
              type="button"
              className={"icon branch-toggle-btn" + (isExpanded ? " on" : "")}
              aria-expanded={isExpanded}
              aria-label={
                childCount > 0
                  ? (isExpanded ? "收起分支 " : "展开分支 ") + item.name
                  : "为词块添加分支 " + item.name
              }
              title={
                childCount > 0
                  ? isExpanded
                    ? "收起分支搭配"
                    : `展开分支搭配（${childCount} 个分支）`
                  : "添加分支（服装 / 发型 / 专属反向）"
              }
              onClick={() => toggleMasterExpand(item.id)}
            >
              {childCount > 0 ? (
                isExpanded ? (
                  <ChevronDown />
                ) : (
                  <ChevronRight />
                )
              ) : (
                <GitBranch />
              )}
            </button>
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
                  branchModes: undefined,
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

        {isExpanded && renderBranchDrawer(item, false)}

        <div className="row">
          <small>
            {childCount > 0
              ? activeIds.length > 0
                ? `已搭 ${activeIds.length} 分支 · 点卡片${isDirect ? "整组填入" : picked ? "整组移出" : "整组加入拼装"}`
                : `含 ${childCount} 个分支 · 点右侧箭头展开换装`
              : isDirect
                ? directOp === "replace"
                  ? "点击卡片直接覆盖填入页面"
                  : "点击卡片直接追加到页面"
                : picked
                  ? `已在拼装台第 ${orderIndex + 1} 位`
                  : "点击卡片加入拼装"}
          </small>
          <span className="spacer" />
          {childCount > 0 && (
            <button
              type="button"
              className="link"
              onClick={() => toggleMasterExpand(item.id)}
            >
              {isExpanded ? "收起分支" : `换装 / 分支 (${childCount})`}
            </button>
          )}
          <button
            className="link"
            onClick={() =>
              childCount > 0
                ? sendMasterBundleToPage(item, isDirect ? directOp : "append")
                : sendSingleToPage(item, isDirect ? directOp : "append")
            }
          >
            {childCount > 0
              ? isDirect && directOp === "replace"
                ? isChar
                  ? `整组覆盖到${roleTargetLabel}`
                  : "整组覆盖到页面"
                : isChar
                  ? `+ 整组追加到${roleTargetLabel}`
                  : "+ 整组追加到页面"
              : isDirect && directOp === "replace"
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
    const childCount = (branchTree.childrenByParent.get(item.id) ?? []).length;
    const groups = branchTree.groupsByParent.get(item.id) ?? [];
    const isExpanded =
      Boolean(expandedMasters[item.id]) ||
      branchSearchHits.has(item.id) ||
      attachingMasterId === item.id;
    return (
      <Fragment key={item.id}>
        <div
          className={
            "snippet-chip-item" +
            cls +
            (!isDirect && picked ? " picked" : "") +
            (item.pinned ? " is-pinned" : "") +
            (childCount > 0 ? " has-branches" : "") +
            (isExpanded ? " expanded" : "")
          }
          title={[
            item.name,
            item.subgroup
              ? `${item.category} / ${item.subgroup}`
              : item.category,
            childCount > 0
              ? `分支：${groups.map((g) => `${g.name}(${g.items.length})`).join(" · ")}`
              : "",
            item.content,
          ]
            .filter(Boolean)
            .join("\n")}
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
              isDirect
                ? childCount > 0
                  ? sendMasterBundleToPage(item, directOp)
                  : sendSingleToPage(item, directOp)
                : toggleMasterBundleInAssembly(item)
            }
          >
            {!isDirect && picked ? (
              <span className="snippet-chip-order">#{orderIndex + 1}</span>
            ) : (
              <span className={"snippet-chip-dot" + cls} aria-hidden="true" />
            )}
            <span className="snippet-chip-name">{item.name}</span>
            {childCount > 0 && (
              <span
                className="snippet-chip-branch-count"
                title={`含 ${childCount} 个分支`}
              >
                <GitBranch />
                {childCount}
              </span>
            )}
            {item.pinned && <Star className="snippet-chip-star" />}
          </button>
          <button
            type="button"
            className={"snippet-chip-act branch" + (isExpanded ? " on" : "")}
            aria-expanded={isExpanded}
            aria-label={
              childCount > 0
                ? (isExpanded ? "收起分支 " : "展开分支 ") + item.name
                : "添加分支 " + item.name
            }
            title={
              childCount > 0
                ? isExpanded
                  ? "收起分支面板"
                  : `展开切换分支（${childCount} 个）`
                : "为此词块添加或收编分支"
            }
            onClick={() => toggleMasterExpand(item.id)}
          >
            {childCount > 0 ? (
              isExpanded ? (
                <ChevronDown />
              ) : (
                <ChevronRight />
              )
            ) : (
              <GitBranch />
            )}
          </button>
          {!isDirect && (
            <button
              type="button"
              className="snippet-chip-act send"
              aria-label={"直接放入页面 " + item.name}
              title={
                childCount > 0
                  ? "按当前搭配整组追加到生图页"
                  : "单独直接追加到生图页"
              }
              onClick={() =>
                childCount > 0
                  ? sendMasterBundleToPage(item, "append")
                  : sendSingleToPage(item, "append")
              }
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
        {isExpanded && renderBranchDrawer(item, true)}
      </Fragment>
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
          词块库 <em>{branchTree.roots.length}</em>
          {branchTree.isChildId.size > 0 && (
            <small className="branch-title-sub">
              含 {branchTree.isChildId.size} 分支
            </small>
          )}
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
        </div>
      )}

      {snippets.length > 0 && (hasCharacterSnippets || pageRoles.count > 0) && (
        <RoleTargetBar
          pageRoles={pageRoles}
          roleIndex={roleIndex}
          onSelect={setRoleIndex}
        />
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
                  const parentMaster = branchTree.parentById.get(item.id);
                  return (
                    <div
                      key={item.id}
                      className={"assembly-chip" + targetClass(item.target)}
                    >
                      <span className="assembly-index">{idx + 1}</span>
                      <span className="assembly-label">
                        <b>
                          {parentMaster
                            ? `${parentMaster.name} / ${branchGroupLabel(item)}`
                            : `${item.category}${item.subgroup ? ` / ${item.subgroup}` : ""}`}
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
                    {Array.from(
                      { length: Math.min(22, Math.max(6, pageRoles.count)) },
                      (_, i) => (
                        <option key={i} value={String(i)}>
                          角色 #{i + 1}
                          {pageRoles.names[i]?.trim()
                            ? ` · ${pageRoles.names[i].trim().slice(0, 12)}`
                            : ""}
                          {i < pageRoles.count
                            ? "（页面已有）"
                            : "（无则自动创建）"}
                        </option>
                      ),
                    )}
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
            全部 ({branchTree.roots.length})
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
            placeholder="搜索词块名称、分支、标签或提示词… (按 / 聚焦)"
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
