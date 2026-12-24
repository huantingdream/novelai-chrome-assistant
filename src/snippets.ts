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

export function allCategories(
  snippets: Snippet[],
  custom?: SnippetCategory[],
): SnippetCategory[] {
  const seen = new Map<string, SnippetCategory>();
  for (const c of custom ?? []) {
    const name = c.name.trim();
    if (name && !seen.has(name)) seen.set(name, { name, target: c.target });
  }
  for (const s of snippets) {
    if (s.deleted) continue;
    const name = s.category.trim();
    if (name && !seen.has(name)) seen.set(name, { name, target: s.target });
  }
  return Array.from(seen.values());
}

export function freshSnippet(
  category = "",
  target?: SnippetTarget,
  custom?: SnippetCategory[],
): Snippet {
  return {
    id: crypto.randomUUID(),
    name: "",
    category,
    target: target ?? defaultTargetForCategory(category, custom),
    content: "",
    rev: crypto.randomUUID(),
    history: [],
  };
}

export function sanitizeSnippet(input: Snippet): Snippet {
  const s = snippet.parse(input);
  return {
    ...s,
    name: s.name.trim(),
    category: s.category.trim(),
    content: normalizePromptLines(s.content),
  };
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
    positive: joinFragments(positiveItems.map((s) => s.content)),
    negative: joinFragments(negativeItems.map((s) => s.content)),
    character: joinFragments(characterItems.map((s) => s.content)),
    characterNegative: joinFragments(
      characterNegativeItems.map((s) => s.content),
    ),
  };
}

export function presetFromAssembly(
  assembled: AssemblyResult,
  name = "",
): Preset {
  const styleParts: string[] = [];
  const promptParts: string[] = [];
  const qualityParts: string[] = [];
  for (const s of assembled.positiveItems) {
    if (s.category === "画风") styleParts.push(s.content);
    else if (s.category === "质量词") qualityParts.push(s.content);
    else promptParts.push(s.content);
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
