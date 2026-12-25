import { splitPrompt, orderedPrompt, positive, type Parts } from "./prompt.ts";
import { z } from "zod";
export const labels = {
  prompt: "主体提示词",
  style: "画风",
  quality: "质量词",
  negative: "负面词",
  qualityMode: "质量预设",
  ucMode: "负面预设",
  roles: "角色与顺序",
  roleUC: "角色负面词",
  positions: "角色位置",
  model: "模型",
  width: "宽度",
  height: "高度",
  steps: "步数",
  guidance: "引导系数",
  sampler: "采样器",
  seed: "种子",
};
export type Key = keyof typeof labels;
export const keys = Object.keys(labels) as Key[];
const text = z.string().max(60000);
const name = z.string().trim().min(1).max(120);
const role = z.object({
  name: text,
  prompt: text,
  negative: text,
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
});
export const fields = z.object({
  prompt: text,
  style: text,
  quality: text,
  negative: text,
  model: text,
  width: text,
  height: text,
  steps: text,
  guidance: text,
  sampler: text,
  seed: text,
  qualityMode: text,
  ucMode: text,
  roles: role.array().max(22),
  custom: z.boolean(),
});
export type Fields = z.infer<typeof fields>;
export const modes = {
  restore: "打开时恢复",
  lock: "每次生成前套用",
  combine: "固定词 + 自由输入",
};
export const targets = {
  local: "本地目录",
  folder: "网盘同步目录",
  drive: "Google Drive",
  dav: "WebDAV",
};
export type Target = keyof typeof targets;
const target = z.enum(["local", "folder", "dav", "drive"]);
const archive = z.object({
  dest: target.array().max(4),
  dir: z.string().max(240),
  file: name,
});
export type Archive = z.infer<typeof archive>;
const mask = z.enum(keys).array().max(keys.length);
export const preset = z.object({
  id: z.uuid(),
  name,
  mode: z.enum(["restore", "lock", "combine"]),
  saved: mask,
  apply: mask,
  values: fields,
  layout: z
    .string()
    .max(60000)
    .regex(/^[PSQ,，、\s]*$/u)
    .optional(),
  archive: archive.nullable(),
  rev: z.uuid(),
  history: z.uuid().array().max(2048),
  deleted: z.boolean().optional(),
  pinned: z.boolean().optional(),
  group: z.string().trim().max(40).optional(),
  // Informational only. Older clients ignore these; merge decisions use rev/history.
  createdAt: z.number().int().positive().optional(),
  updatedAt: z.number().int().positive().optional(),
});
export type Preset = z.infer<typeof preset>;
export const snippetTarget = z.enum([
  "positive",
  "negative",
  "character",
  "characterNegative",
]);
export type SnippetTarget = z.infer<typeof snippetTarget>;
const categoryName = z.string().trim().min(1).max(40);
export const snippetCategory = z.object({
  name: categoryName,
  target: snippetTarget,
  subgroups: categoryName.array().max(64).optional(),
});
export type SnippetCategory = z.infer<typeof snippetCategory>;
export const branchMode = z.enum(["single", "multi"]);
export type BranchMode = z.infer<typeof branchMode>;
export const snippet = z.object({
  id: z.uuid(),
  name,
  category: categoryName,
  subgroup: z.string().trim().max(40).optional(),
  target: snippetTarget,
  content: text,
  pinned: z.boolean().optional(),
  parentId: z.uuid().optional(),
  branchGroup: z.string().trim().max(40).optional(),
  branchDefault: z.boolean().optional(),
  branchModes: z
    .record(z.string().trim().min(1).max(40), branchMode)
    .refine((v) => Object.keys(v).length <= 32)
    .optional(),
  rev: z.uuid(),
  history: z.uuid().array().max(2048),
  deleted: z.boolean().optional(),
  createdAt: z.number().int().positive().optional(),
  updatedAt: z.number().int().positive().optional(),
});
export type Snippet = z.infer<typeof snippet>;
const rule = z.enum(["auto", "ask"]);
export const prefs = z.object({
  archive,
  policy: z.object({
    draft: rule,
    model: rule,
    conflict: rule,
    file: rule,
    offline: rule,
  }),
  notify: z.boolean(),
  muteTrialAlert: z.boolean().optional(),
  anlas: z.number().int().nonnegative(),
  usage: z.number().min(0).max(100),
  days: z.number().int().min(0).max(365),
  zone: z
    .string()
    .max(80)
    .refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }),
  snippetCategories: snippetCategory.array().max(64).optional(),
  rev: z.uuid(),
  history: z.uuid().array().max(2048),
});
export type Prefs = z.infer<typeof prefs>;
export const defaultArchive = (): Archive => ({
  dest: ["local"],
  dir: "{date}/{preset}",
  file: "{time}_seed{seed}_{index}",
});
export function defaults(): Prefs {
  return {
    archive: defaultArchive(),
    policy: {
      draft: "auto",
      model: "auto",
      conflict: "auto",
      file: "auto",
      offline: "auto",
    },
    notify: false,
    anlas: 200,
    usage: 15,
    days: 3,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    rev: crypto.randomUUID(),
    history: [],
  };
}
export function blank(): Fields {
  return {
    prompt: "",
    style: "",
    quality: "",
    negative: "",
    model: "",
    width: "",
    height: "",
    steps: "",
    guidance: "",
    sampler: "",
    seed: "",
    qualityMode: "",
    ucMode: "",
    roles: [],
    custom: false,
  };
}
export function fresh(values = blank()): Preset {
  const saved = keys.filter(
    (k) =>
      ["prompt", "negative"].includes(k) ||
      (k === "roles" || k === "roleUC" || k === "positions"
        ? values.roles.length > 0
        : !!values[k]),
  );
  return {
    id: crypto.randomUUID(),
    name: "",
    mode: "restore",
    saved,
    apply: [...saved],
    values,
    archive: null,
    rev: crypto.randomUUID(),
    history: [],
  };
}
export function fromPage(values: Fields): Preset {
  const { layout, ...parts } = splitPrompt(values.prompt);
  const p = fresh({ ...values, ...parts });
  if (layout) p.layout = layout;
  return p;
}
export function editParts(p: Preset, changes: Partial<Parts>): Preset {
  const values = { ...p.values, ...changes };
  const added = positive.filter(
    (k) => changes[k]?.trim() && !p.saved.includes(k),
  );
  return {
    ...p,
    values,
    layout: undefined,
    saved: [...p.saved, ...added],
    apply: [...p.apply, ...added],
  };
}
export function snapshot(input: Preset): Preset {
  const p = preset.parse(input);
  if (!p.pinned) delete p.pinned;
  if (p.group !== undefined) {
    const g = p.group.trim();
    if (g) p.group = g;
    else delete p.group;
  }
  p.apply = p.apply.filter((k) => p.saved.includes(k));
  const empty = blank();
  for (const k of keys)
    if (
      !p.saved.includes(k) &&
      k !== "roles" &&
      k !== "positions" &&
      k !== "roleUC"
    )
      p.values[k] = empty[k];
  if (p.layout && orderedPrompt(p.values, p.layout) === undefined)
    delete p.layout;
  if (!p.saved.includes("positions")) p.values.custom = false;
  p.values.roles = p.saved.some((k) =>
    ["roles", "roleUC", "positions"].includes(k),
  )
    ? p.values.roles.map((r) => ({
        ...r,
        ...(!p.saved.includes("roles") ? { name: "", prompt: "" } : {}),
        ...(!p.saved.includes("roleUC") ? { negative: "" } : {}),
        ...(!p.saved.includes("positions") ? { x: 50, y: 50 } : {}),
      }))
    : [];
  return p;
}
export function change<T extends { rev: string; history: string[] }>(p: T): T {
  return {
    ...p,
    rev: crypto.randomUUID(),
    history: [...p.history, p.rev].slice(-2048),
  };
}
export function relation(
  local: { rev: string; history: string[] },
  other: typeof local,
) {
  if (local.rev === other.rev || local.history.includes(other.rev))
    return "keep";
  return other.history.includes(local.rev) ? "replace" : "conflict";
}
export interface Form {
  p: Preset | null;
  prefs: Prefs;
  owner: string;
  snippets?: {
    id: string;
    name: string;
    category: string;
    subgroup?: string;
    target: SnippetTarget;
    content: string;
  }[];
}
export const uid = () => crypto.randomUUID();
