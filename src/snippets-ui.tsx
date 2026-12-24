import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  Blocks,
  Check,
  ChevronLeft,
  ClipboardCopy,
  Copy,
  FolderPlus,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  X,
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
  presetFromAssembly,
  SUGGESTED_CATEGORIES,
  TARGET_LABELS,
} from "./snippets.ts";
import { lifetime, stamp } from "./time.ts";
import type { Run } from "./panel.tsx";

const NEW_CATEGORY_SENTINEL = "__new_category__";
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
  categories,
  customCategories,
  owner,
  close,
  run,
}: {
  init: Snippet;
  categories: SnippetCategory[];
  customCategories: SnippetCategory[];
  owner: string;
  close: () => void;
  run: Run;
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const [s, set] = useState<Snippet>(init);
  const [creatingCat, setCreatingCat] = useState(
    () => !categories.length || !s.category.trim(),
  );
  const [newCatName, setNewCatName] = useState(() =>
    !categories.length ? s.category : "",
  );

  const handleCategorySelect = (value: string) => {
    if (value === NEW_CATEGORY_SENTINEL) {
      setCreatingCat(true);
      setNewCatName("");
      return;
    }
    setCreatingCat(false);
    set({
      ...s,
      category: value,
      target: defaultTargetForCategory(value, categories),
    });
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

  return (
    <>
      <div className="row editor-bar">
        <button className="icon" aria-label="返回词块库" onClick={close}>
          <ChevronLeft />
        </button>
        <h2>{init.createdAt ? "编辑词块" : "新建词块"}</h2>
        <span className="spacer" />
        <button
          className="primary"
          onClick={() =>
            run(async () => {
              const finalCategory = creatingCat
                ? newCatName.trim()
                : s.category.trim();
              if (!s.name.trim()) throw Error("请填写词块名称");
              if (!finalCategory) throw Error("请选择或输入标签名称");
              if (!s.content.trim()) throw Error("请填写提示词内容");
              if (!customCategories.some((c) => c.name === finalCategory)) {
                await api("saveSnippetCategories", {
                  owner,
                  categories: [
                    ...customCategories,
                    { name: finalCategory, target: s.target },
                  ],
                });
              }
              await api("saveSnippet", {
                owner,
                s: { ...s, category: finalCategory },
              });
              close();
              return "词块已保存";
            })
          }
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
        <textarea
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

      <button className="wide" onClick={close}>
        取消编辑
      </button>
    </>
  );
}

function CategoryManager({
  categories,
  customCategories,
  counts,
  owner,
  run,
  close,
}: {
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

  const addCategory = (catName: string, catTarget: SnippetTarget) =>
    run(async () => {
      const clean = catName.trim();
      if (!clean) throw Error("请输入标签名称");
      if (categories.some((c) => c.name === clean)) throw Error("该标签已存在");
      const base = categories.map((c) => ({ name: c.name, target: c.target }));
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
        categories: customCategories.filter((c) => c.name !== catName),
      });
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
      return from === to
        ? `已更新标签「${to}」的默认栏位`
        : `已将标签「${from}」更新为「${to}」`;
    });

  const remainingSuggestions = SUGGESTED_CATEGORIES.filter(
    (s) => !categories.some((c) => c.name === s.name),
  );

  return (
    <section className="cat-manager">
      <div className="row">
        <FolderPlus />
        <h3>自定义标签管理</h3>
        <span className="spacer" />
        <button className="icon" aria-label="收起标签管理" onClick={close}>
          <X />
        </button>
      </div>
      <div className="cat-add-row">
        <input
          aria-label="新建标签名称"
          maxLength={40}
          placeholder="新标签名（如 画风、光影、人物）"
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
            return (
              <div className="cat-item" key={c.name}>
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
                    <span className="grow">
                      {c.name}
                      <small style={{ display: "inline", marginLeft: 6 }}>
                        {TARGET_LABELS[c.target]} · {count} 块
                      </small>
                    </span>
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
            );
          })}
        </div>
      ) : (
        <small style={{ marginTop: 8 }}>
          所有标签均由你自由定制。上方输入标签名或点快捷添加即可开始，已有词块的旧分类会自动归入此处统一管理。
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
  const [roleIndex, setRoleIndex] = useState<number>(0);
  const [activeCategory, setActiveCategory] = useState<string>("全部");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Snippet | null>(null);
  const [manageCats, setManageCats] = useState(false);

  useEffect(() => {
    setEditing(null);
    setManageCats(false);
    setSelectedIds(loadSelection(owner));
  }, [owner]);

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
    }
  }, [activeCategory, categories]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of snippets) {
      map.set(s.category, (map.get(s.category) ?? 0) + 1);
    }
    return map;
  }, [snippets]);

  const assembled = useMemo(
    () => assembleSnippets(selectedIds, snippets),
    [selectedIds, snippets],
  );

  const hasCharacterSelected = Boolean(
    assembled.character || assembled.characterNegative,
  );

  const updateSelected = (next: string[]) => {
    setSelectedIds(next);
    saveSelection(owner, next);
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

  const applyToPage = (
    payload: {
      positive?: string;
      negative?: string;
      character?: string;
      characterNegative?: string;
      roleIndex?: number;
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
      if (label) return label;
      return mode === "append"
        ? "已追加拼装结果到生图页"
        : "已覆盖填入生图页对应栏位";
    });

  if (editing) {
    return (
      <SnippetEditor
        init={editing}
        categories={categories}
        customCategories={customCategories}
        owner={owner}
        close={() => setEditing(null)}
        run={run}
      />
    );
  }

  const q = query.trim().toLowerCase();
  const visible = snippets.filter((s) => {
    if (activeCategory !== "全部" && s.category !== activeCategory)
      return false;
    if (!q) return true;
    return [s.name, s.category, s.content].join(" ").toLowerCase().includes(q);
  });

  const newDraftForCurrentCategory = () =>
    freshSnippet(
      activeCategory === "全部" ? (categories[0]?.name ?? "") : activeCategory,
      undefined,
      categories,
    );

  const roleTargetLabel = roleIndex < 0 ? "新角色" : `角色 #${roleIndex + 1}`;

  return (
    <>
      <div className="row title-bar">
        <h2>
          词块库 <em>{snippets.length}</em>
        </h2>
        <span className="spacer" />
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
          categories={categories}
          customCategories={customCategories}
          counts={counts}
          owner={owner}
          run={run}
          close={() => setManageCats(false)}
        />
      )}

      <section
        className={"assembly-tray" + (assembled.items.length ? " active" : "")}
      >
        <div className="row">
          <Blocks />
          <h3>
            拼装台
            {assembled.items.length > 0 && <em>{assembled.items.length} 块</em>}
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
                      assembled.character && ["人物正向", assembled.character],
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
              {assembled.items.map((item, idx) => (
                <div
                  key={item.id}
                  className={"assembly-chip" + targetClass(item.target)}
                >
                  <span className="assembly-index">{idx + 1}</span>
                  <span className="assembly-label">
                    <b>{item.category}</b> · {item.name}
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
              ))}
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
                    },
                    "replace",
                  )
                }
              >
                覆盖填入
              </button>
              <button
                onClick={() => onCreatePreset(presetFromAssembly(assembled))}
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

      {categories.length > 0 && (
        <div className="filter-bar" role="tablist" aria-label="词块标签筛选">
          <button
            className={"pill-tab" + (activeCategory === "全部" ? " on" : "")}
            onClick={() => setActiveCategory("全部")}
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
                onClick={() => setActiveCategory(c.name)}
              >
                {c.name}
                {count > 0 ? ` (${count})` : ""}
              </button>
            );
          })}
        </div>
      )}

      {snippets.length >= 4 && (
        <div className="search-box">
          <Search />
          <input
            aria-label="搜索词块"
            placeholder="搜索词块名称、标签或提示词…"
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
            按你的习惯自由创建自定义标签分类保存，拼装时按行自动换行衔接，方便逐行修改。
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
              : `「${activeCategory}」标签下还没有词块`}
          </p>
          <div className="row" style={{ justifyContent: "center" }}>
            {query ? (
              <button onClick={() => setQuery("")}>显示全部词块</button>
            ) : (
              <button onClick={() => setEditing(newDraftForCurrentCategory())}>
                <Plus />
                在「{activeCategory}」下新建词块
              </button>
            )}
          </div>
        </section>
      )}

      {visible.map((item) => {
        const orderIndex = assembled.items.findIndex((x) => x.id === item.id);
        const picked = orderIndex >= 0;
        const tone = targetTone(item.target);
        const cls = targetClass(item.target);
        const isChar =
          item.target === "character" || item.target === "characterNegative";
        return (
          <section
            key={item.id}
            className={"snippet-card" + (picked ? " picked" + cls : "")}
          >
            <div className="row">
              <button
                type="button"
                aria-pressed={picked}
                aria-label={(picked ? "移出拼装 " : "加入拼装 ") + item.name}
                className={"snippet-pick" + (picked ? " on" + cls : "")}
                onClick={() => toggleSelect(item.id)}
              >
                {picked ? `#${orderIndex + 1}` : <Plus />}
              </button>
              <div
                className="grow snippet-click-area"
                onClick={() => toggleSelect(item.id)}
              >
                <strong>{item.name}</strong>
                <div className="preset-meta">
                  <span className={"tag-pill " + tone}>{item.category}</span>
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
                  title="删除"
                  onClick={() => {
                    if (confirm("删除词块「" + item.name + "」？"))
                      run(async () => {
                        await api("saveSnippet", {
                          owner,
                          s: { ...item, deleted: true },
                        });
                        if (picked)
                          updateSelected(
                            selectedIds.filter((x) => x !== item.id),
                          );
                      });
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            </div>

            <div
              className="preset-snippet snippet-click-area"
              onClick={() => toggleSelect(item.id)}
            >
              {item.content}
            </div>

            <div className="row">
              <small>
                {picked
                  ? `已在拼装台第 ${orderIndex + 1} 位`
                  : "点击卡片加入拼装"}
              </small>
              <span className="spacer" />
              <button
                className="link"
                onClick={() =>
                  applyToPage(
                    {
                      positive:
                        item.target === "positive" ? item.content : undefined,
                      negative:
                        item.target === "negative" ? item.content : undefined,
                      character:
                        item.target === "character" ? item.content : undefined,
                      characterNegative:
                        item.target === "characterNegative"
                          ? item.content
                          : undefined,
                      roleIndex,
                    },
                    "append",
                    `已追加「${item.name}」到${isChar ? roleTargetLabel : "生图页"}`,
                  )
                }
              >
                {isChar ? `+ 追加到${roleTargetLabel}` : "+ 追加到页面"}
              </button>
            </div>
          </section>
        );
      })}
    </>
  );
}
