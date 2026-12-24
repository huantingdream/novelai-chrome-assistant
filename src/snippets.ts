import {
  blank,
  fresh,
  snippet,
  type Key,
  type Preset,
  type Snippet,
  type SnippetCategory,
  type SnippetTarget,
} from "./model.ts";
import { applyWeight } from "./prompt-tools.ts";

export const TARGET_LABELS: Record<SnippetTarget, string> = {
  positive: "基础正向",
  negative: "基础反向",
  character: "人物正向",
  characterNegative: "人物反向",
};

// Optional one-click starter suggestions; never injected automatically into user tags.
export const SUGGESTED_CATEGORIES: readonly SnippetCategory[] = [
  { name: "画风", target: "positive" },
  { name: "主体", target: "positive" },
  { name: "质量词", target: "positive" },
  { name: "负面词", target: "negative" },
  { name: "人物词", target: "character" },
  { name: "人物负面", target: "characterNegative" },
];

export function defaultTargetForCategory(
  category: string,
  custom?: SnippetCategory[],
): SnippetTarget {
  const clean = category.trim();
  const defined = custom?.find((c) => c.name === clean);
  if (defined) return defined.target;
  if (/(?:人物|角色).*(?:反向|负面)|character.*(?:neg|uc)/i.test(clean))
    return "characterNegative";
  if (/人物|角色|character/i.test(clean)) return "character";
  return /反向|负面|negative|\buc\b/i.test(clean) ? "negative" : "positive";
}

export function normalizeSubgroups(subgroups?: string[]): string[] {
  const seen = new Set<string>();
  for (const raw of subgroups ?? []) {
    const clean = raw.trim();
    if (clean) seen.add(clean);
  }
  return Array.from(seen);
}

export function allCategories(
  snippets: Snippet[],
  custom?: SnippetCategory[],
): SnippetCategory[] {
  const seen = new Map<string, SnippetCategory>();
  for (const c of custom ?? []) {
    const name = c.name.trim();
    if (!name) continue;
    const subs = normalizeSubgroups(c.subgroups);
    if (!seen.has(name)) {
      seen.set(name, {
        name,
        target: c.target,
        ...(subs.length ? { subgroups: subs } : {}),
      });
    } else if (subs.length) {
      const prev = seen.get(name)!;
      const merged = normalizeSubgroups([...(prev.subgroups ?? []), ...subs]);
      seen.set(name, {
        ...prev,
        ...(merged.length ? { subgroups: merged } : {}),
      });
    }
  }
  for (const s of snippets) {
    if (s.deleted) continue;
    const name = s.category.trim();
    if (!name) continue;
    const sub = s.subgroup?.trim();
    const existing = seen.get(name);
    if (!existing) {
      seen.set(name, {
        name,
        target: s.target,
        ...(sub ? { subgroups: [sub] } : {}),
      });
    } else if (sub && !(existing.subgroups ?? []).includes(sub)) {
      seen.set(name, {
        ...existing,
        subgroups: [...(existing.subgroups ?? []), sub],
      });
    }
  }
  return Array.from(seen.values());
}

export function subgroupsForCategory(
  category: string,
  snippets: Snippet[],
  custom?: SnippetCategory[],
): string[] {
  const clean = category.trim();
  if (!clean) return [];
  const found = allCategories(snippets, custom).find((c) => c.name === clean);
  return found?.subgroups ?? [];
}

export function freshSnippet(
  category = "",
  target?: SnippetTarget,
  custom?: SnippetCategory[],
  subgroup = "",
): Snippet {
  const cleanSub = subgroup.trim();
  return {
    id: crypto.randomUUID(),
    name: "",
    category,
    ...(cleanSub ? { subgroup: cleanSub } : {}),
    target: target ?? defaultTargetForCategory(category, custom),
    content: "",
    rev: crypto.randomUUID(),
    history: [],
  };
}

export function sanitizeSnippet(input: Snippet): Snippet {
  const s = snippet.parse(input);
  const sub = s.subgroup?.trim();
  const out: Snippet = {
    ...s,
    name: s.name.trim(),
    category: s.category.trim(),
    content: normalizePromptLines(s.content),
  };
  if (sub) out.subgroup = sub;
  else delete out.subgroup;
  if (!out.pinned) delete out.pinned;
  return out;
}

// Normalize line endings, convert non-breaking spaces, trim per-line padding,
// and remove empty spacer lines so repeated ProseMirror read/writes never grow.
export function normalizePromptLines(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b\ufeff]/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

export function cleanFragment(text: string): string {
  return normalizePromptLines(text)
    .replace(/^[,，、\s]+/, "")
    .replace(/[,，、\s]+$/, "")
    .trim();
}

export function joinFragments(parts: string[]): string {
  return parts.map(cleanFragment).filter(Boolean).join(",\n");
}

export function mergePromptText(
  existing: string,
  addition: string,
  mode: "replace" | "append",
): string {
  const cleanAdd = cleanFragment(addition);
  if (!cleanAdd) return existing;
  if (mode === "replace") return cleanAdd;
  const cleanOld = normalizePromptLines(existing).replace(/[,，、\s]+$/, "");
  if (!cleanOld) return cleanAdd;
  return cleanOld + ",\n" + cleanAdd;
}

export interface AssemblyResult {
  items: Snippet[];
  positiveItems: Snippet[];
  negativeItems: Snippet[];
  characterItems: Snippet[];
  characterNegativeItems: Snippet[];
  positive: string;
  negative: string;
  character: string;
  characterNegative: string;
}

export function assembleSnippets(
  selectedIds: string[],
  snippets: Snippet[],
  weights?: Record<string, number>,
): AssemblyResult {
  const byId = new Map(
    snippets.filter((s) => !s.deleted).map((s) => [s.id, s]),
  );
  const seen = new Set<string>();
  const items: Snippet[] = [];
  for (const id of selectedIds) {
    if (seen.has(id)) continue;
    const item = byId.get(id);
    if (!item) continue;
    seen.add(id);
    items.push(item);
  }
  const renderContent = (s: Snippet) => {
    const w = weights?.[s.id];
    const clean = cleanFragment(s.content);
    if (!clean) return "";
    if (w !== undefined && Number.isFinite(w) && Math.abs(w - 1) >= 0.001)
      return applyWeight(clean, w);
    return clean;
  };
  const positiveItems = items.filter((s) => s.target === "positive");
  const negativeItems = items.filter((s) => s.target === "negative");
  const characterItems = items.filter((s) => s.target === "character");
  const characterNegativeItems = items.filter(
    (s) => s.target === "characterNegative",
  );
  return {
    items,
    positiveItems,
    negativeItems,
    characterItems,
    characterNegativeItems,
    positive: joinFragments(positiveItems.map(renderContent)),
    negative: joinFragments(negativeItems.map(renderContent)),
    character: joinFragments(characterItems.map(renderContent)),
    characterNegative: joinFragments(characterNegativeItems.map(renderContent)),
  };
}

export function presetFromAssembly(
  assembled: AssemblyResult,
  name = "",
  weights?: Record<string, number>,
): Preset {
  const render = (s: Snippet) => {
    const w = weights?.[s.id];
    const clean = cleanFragment(s.content);
    if (!clean) return "";
    return w !== undefined && Number.isFinite(w) && Math.abs(w - 1) >= 0.001
      ? applyWeight(clean, w)
      : clean;
  };
  const styleParts: string[] = [];
  const promptParts: string[] = [];
  const qualityParts: string[] = [];
  for (const s of assembled.positiveItems) {
    const text = render(s);
    if (s.category === "画风") styleParts.push(text);
    else if (s.category === "质量词") qualityParts.push(text);
    else promptParts.push(text);
  }
  const values = blank();
  values.style = joinFragments(styleParts);
  values.prompt = joinFragments(promptParts);
  values.quality = joinFragments(qualityParts);
  values.negative = assembled.negative;
  const saved: Key[] = [];
  if (values.style) saved.push("style");
  if (values.prompt) saved.push("prompt");
  if (values.quality) saved.push("quality");
  if (values.negative) saved.push("negative");
  if (assembled.character || assembled.characterNegative) {
    values.roles = [
      {
        name: "",
        prompt: assembled.character,
        negative: assembled.characterNegative,
        x: 50,
        y: 50,
      },
    ];
    if (assembled.character) saved.push("roles");
    if (assembled.characterNegative) saved.push("roleUC");
  }
  const base = fresh(values);
  return {
    ...base,
    name:
      name.trim() ||
      assembled.items
        .slice(0, 3)
        .map((s) => s.name)
        .join(" + ")
        .slice(0, 120),
    saved: saved.length ? saved : ["prompt"],
    apply: saved.length ? [...saved] : ["prompt"],
  };
}
