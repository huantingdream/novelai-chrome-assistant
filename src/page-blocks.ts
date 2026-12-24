import type { Preset, Snippet, SnippetTarget } from "./model.ts";
import {
  applyWeight,
  clampWeight,
  formatWeightNumber,
} from "./prompt-tools.ts";
import {
  cleanFragment,
  joinFragments,
  normalizePromptLines,
} from "./snippets.ts";

export type SlotKey =
  | "positive"
  | "negative"
  | `character:${number}`
  | `characterNegative:${number}`;

export interface BlockSpec {
  kind: "snippet" | "preset" | "custom";
  label: string;
  note?: string;
  category?: string;
  subgroup?: string;
  snippetId?: string;
  sourceText: string;
  weight?: number;
}

export interface PromptBlock {
  id: string;
  kind: "snippet" | "preset" | "custom";
  label: string;
  note?: string;
  category?: string;
  subgroup?: string;
  snippetId?: string;
  sourceText: string;
  weight: number;
  muted: boolean;
}

export interface LibrarySnippet {
  id: string;
  name: string;
  category: string;
  subgroup?: string;
  target: SnippetTarget;
  content: string;
}

const WEIGHT_RE = /^(-?\d+(?:\.\d+)?)::([\s\S]+)::$/;

export function targetForSlot(slot: SlotKey): SnippetTarget {
  if (slot === "positive") return "positive";
  if (slot === "negative") return "negative";
  return slot.startsWith("characterNegative:")
    ? "characterNegative"
    : "character";
}

export function unwrapWeight(text: string): { text: string; weight: number } {
  const clean = cleanFragment(text);
  const m = clean.match(WEIGHT_RE);
  if (!m) return { text: clean, weight: 1 };
  const w = Number(m[1]);
  if (!Number.isFinite(w) || w <= 0) return { text: clean, weight: 1 };
  return { text: cleanFragment(m[2]), weight: clampWeight(w) };
}

export function renderBlockText(block: PromptBlock): string {
  if (block.muted) return "";
  const clean = cleanFragment(block.sourceText);
  if (!clean) return "";
  if (Math.abs(block.weight - 1) >= 0.001)
    return applyWeight(clean, block.weight);
  return clean;
}

export function composeBlocksText(blocks: PromptBlock[]): string {
  return joinFragments(blocks.map(renderBlockText).filter(Boolean));
}

export function makeBlock(spec: BlockSpec, id?: string): PromptBlock {
  const raw = cleanFragment(spec.sourceText);
  const unwrapped =
    spec.weight === undefined
      ? unwrapWeight(raw)
      : { text: raw, weight: clampWeight(spec.weight) };
  return {
    id: id || crypto.randomUUID(),
    kind: spec.kind,
    label: spec.label.trim() || "自由词",
    ...(spec.note?.trim() ? { note: spec.note.trim() } : {}),
    ...(spec.category?.trim() ? { category: spec.category.trim() } : {}),
    ...(spec.subgroup?.trim() ? { subgroup: spec.subgroup.trim() } : {}),
    ...(spec.snippetId ? { snippetId: spec.snippetId } : {}),
    sourceText: unwrapped.text,
    weight: unwrapped.weight,
    muted: false,
  };
}

export function buildPresetBlocks(p: Preset): {
  positive?: BlockSpec[];
  negative?: BlockSpec[];
  roles?: { index: number; positive?: BlockSpec[]; negative?: BlockSpec[] }[];
} {
  const has = (k: Preset["saved"][number]) =>
    p.saved.includes(k) && p.apply.includes(k);
  const out: {
    positive?: BlockSpec[];
    negative?: BlockSpec[];
    roles?: { index: number; positive?: BlockSpec[]; negative?: BlockSpec[] }[];
  } = {};

  if (has("style") || has("prompt") || has("quality")) {
    const pos: BlockSpec[] = [];
    if (has("style") && p.values.style.trim()) {
      pos.push({
        kind: "preset",
        label: `${p.name} · 画风`,
        category: "画风",
        sourceText: p.values.style,
      });
    }
    if (has("prompt") && p.values.prompt.trim()) {
      pos.push({
        kind: "preset",
        label: `${p.name} · 主体`,
        category: "主体",
        sourceText: p.values.prompt,
      });
    }
    if (has("quality") && p.values.quality.trim()) {
      pos.push({
        kind: "preset",
        label: `${p.name} · 质量词`,
        category: "质量词",
        sourceText: p.values.quality,
      });
    }
    if (pos.length) out.positive = pos;
  }

  if (has("negative") && p.values.negative.trim()) {
    out.negative = [
      {
        kind: "preset",
        label: `${p.name} · 负面词`,
        category: "负面词",
        sourceText: p.values.negative,
      },
    ];
  }

  if ((has("roles") || has("roleUC")) && p.values.roles.length) {
    out.roles = p.values.roles.map((r, index) => {
      const rName = r.name.trim() || `角色 #${index + 1}`;
      return {
        index,
        ...(has("roles") && r.prompt.trim()
          ? {
              positive: [
                {
                  kind: "preset" as const,
                  label: `${p.name} · ${rName}`,
                  category: "人物词",
                  sourceText: r.prompt,
                },
              ],
            }
          : {}),
        ...(has("roleUC") && r.negative.trim()
          ? {
              negative: [
                {
                  kind: "preset" as const,
                  label: `${p.name} · ${rName}负面`,
                  category: "人物负面",
                  sourceText: r.negative,
                },
              ],
            }
          : {}),
      };
    });
  }

  return out;
}

export function buildSnippetSpecs(
  items: Pick<
    Snippet,
    "id" | "name" | "category" | "subgroup" | "target" | "content"
  >[],
  weights?: Record<string, number>,
): Record<SnippetTarget, BlockSpec[]> {
  const out: Record<SnippetTarget, BlockSpec[]> = {
    positive: [],
    negative: [],
    character: [],
    characterNegative: [],
  };
  for (const item of items) {
    const clean = cleanFragment(item.content);
    if (!clean) continue;
    const w = weights?.[item.id];
    out[item.target].push({
      kind: "snippet",
      label: item.name,
      category: item.category,
      subgroup: item.subgroup,
      snippetId: item.id,
      sourceText: clean,
      weight: w !== undefined && Number.isFinite(w) ? clampWeight(w) : 1,
    });
  }
  return out;
}

function normKey(s: string): string {
  return normalizePromptLines(cleanFragment(s))
    .split("\n")
    .map((line) => cleanFragment(line).replace(/\s+/g, " "))
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
}

function splitInputChunks(rawText: string): string[] {
  const normalized = normalizePromptLines(rawText);
  if (!normalized) return [];
  return normalized
    .split("\n")
    .map((line) => cleanFragment(line))
    .filter(Boolean);
}

/**
 * Reconciles the live ProseMirror text against existing tracked blocks and the user's
 * snippet library.
 * - Never loses muted blocks (they remain parked in order so the user can re-enable them).
 * - Matches multi-line blocks first, then single-line blocks, then library snippets (including weighted wrappers).
 * - Preserves any unrecognized user-typed lines as editable "自由词" blocks.
 */
export function reconcileBlocks(
  currentText: string,
  existingBlocks: PromptBlock[],
  library: LibrarySnippet[],
  target: SnippetTarget,
): PromptBlock[] {
  const cleanAll = normalizePromptLines(currentText);
  const mutedOnly = existingBlocks.filter((b) => b.muted);
  if (!cleanAll) {
    return mutedOnly;
  }

  // Fast path: if live text still equals the rendered existing blocks, preserve exact order & state.
  if (
    existingBlocks.length > 0 &&
    normKey(composeBlocksText(existingBlocks)) === normKey(cleanAll)
  ) {
    return existingBlocks;
  }

  const lines = splitInputChunks(cleanAll);
  const activeExisting = existingBlocks.filter((b) => !b.muted);
  const targetLibrary = library.filter((s) => s.target === target);

  // Build lookup maps for active existing blocks and library snippets by normalized text
  const usedExisting = new Set<string>();
  const matchExisting = (chunk: string): PromptBlock | undefined => {
    const chunkNorm = normKey(chunk);
    const unwrapped = unwrapWeight(chunk);
    const unwrappedNorm = normKey(unwrapped.text);
    for (const b of activeExisting) {
      if (usedExisting.has(b.id)) continue;
      if (normKey(renderBlockText(b)) === chunkNorm) {
        usedExisting.add(b.id);
        return b;
      }
      if (normKey(b.sourceText) === unwrappedNorm) {
        usedExisting.add(b.id);
        return { ...b, weight: unwrapped.weight };
      }
    }
    return undefined;
  };

  const matchLibrary = (chunk: string): PromptBlock | undefined => {
    const unwrapped = unwrapWeight(chunk);
    const unwrappedNorm = normKey(unwrapped.text);
    const rawNorm = normKey(chunk);
    for (const s of targetLibrary) {
      const sNorm = normKey(s.content);
      if (sNorm === unwrappedNorm) {
        return makeBlock({
          kind: "snippet",
          label: s.name,
          category: s.category,
          subgroup: s.subgroup,
          snippetId: s.id,
          sourceText: s.content,
          weight: unwrapped.weight,
        });
      }
      if (sNorm === rawNorm) {
        return makeBlock({
          kind: "snippet",
          label: s.name,
          category: s.category,
          subgroup: s.subgroup,
          snippetId: s.id,
          sourceText: s.content,
          weight: 1,
        });
      }
    }
    return undefined;
  };

  // Match multi-line existing blocks or library snippets spanning consecutive lines
  const result: PromptBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    let matchedMulti = false;
    // Try matching multi-line existing blocks first (both raw and weighted forms)
    for (const b of activeExisting) {
      if (usedExisting.has(b.id)) continue;
      const renderedLines = splitInputChunks(renderBlockText(b));
      const rawLines = splitInputChunks(b.sourceText);
      const count = Math.max(renderedLines.length, rawLines.length);
      if (count > 1 && i + count <= lines.length) {
        const sliceJoined = lines.slice(i, i + count).join("\n");
        const unwrappedSlice = unwrapWeight(sliceJoined);
        if (
          normKey(sliceJoined) === normKey(renderBlockText(b)) ||
          normKey(unwrappedSlice.text) === normKey(b.sourceText)
        ) {
          usedExisting.add(b.id);
          result.push({ ...b, weight: unwrappedSlice.weight });
          i += count;
          matchedMulti = true;
          break;
        }
      }
    }
    if (matchedMulti) continue;

    // Try matching multi-line library snippets (both raw and weighted forms)
    for (const s of targetLibrary) {
      const sLines = splitInputChunks(s.content);
      if (sLines.length > 1 && i + sLines.length <= lines.length) {
        const sliceJoined = lines.slice(i, i + sLines.length).join("\n");
        const unwrappedSlice = unwrapWeight(sliceJoined);
        if (
          normKey(sliceJoined) === normKey(s.content) ||
          normKey(unwrappedSlice.text) === normKey(s.content)
        ) {
          result.push(
            makeBlock({
              kind: "snippet",
              label: s.name,
              category: s.category,
              subgroup: s.subgroup,
              snippetId: s.id,
              sourceText: s.content,
              weight: unwrappedSlice.weight,
            }),
          );
          i += sLines.length;
          matchedMulti = true;
          break;
        }
      }
    }
    if (matchedMulti) continue;

    const line = lines[i];
    const fromOld = matchExisting(line);
    if (fromOld) {
      result.push(fromOld);
    } else {
      const fromLib = matchLibrary(line);
      if (fromLib) {
        result.push(fromLib);
      } else {
        const unwrapped = unwrapWeight(line);
        const reuseCustom = activeExisting.find(
          (b) =>
            b.kind === "custom" &&
            !usedExisting.has(b.id) &&
            normKey(b.sourceText) === normKey(unwrapped.text),
        );
        if (reuseCustom) {
          usedExisting.add(reuseCustom.id);
          result.push({ ...reuseCustom, weight: unwrapped.weight });
        } else {
          // Coalesce consecutive unrecognized custom lines (when unweighted) into a single
          // freehand block so existing multi-line drafts don't explode into many tiny cards.
          const prev = result[result.length - 1];
          if (
            prev &&
            prev.kind === "custom" &&
            !prev.muted &&
            Math.abs(prev.weight - 1) < 0.001 &&
            Math.abs(unwrapped.weight - 1) < 0.001 &&
            !usedExisting.has(prev.id)
          ) {
            prev.sourceText = cleanFragment(
              prev.sourceText + ",\n" + unwrapped.text,
            );
          } else {
            result.push({
              id: crypto.randomUUID(),
              kind: "custom",
              label: "自由词",
              sourceText: unwrapped.text,
              weight: unwrapped.weight,
              muted: false,
            });
          }
        }
      }
    }
    i++;
  }

  // Re-insert muted blocks roughly near their original relative index
  if (mutedOnly.length) {
    const out = [...result];
    for (const mb of mutedOnly) {
      const origIdx = existingBlocks.findIndex((x) => x.id === mb.id);
      const insertAt = Math.min(Math.max(0, origIdx), out.length);
      out.splice(insertAt, 0, mb);
    }
    return out;
  }

  return result;
}

export function mergeImportedBlocks(
  currentText: string,
  existingBlocks: PromptBlock[],
  incomingSpecs: BlockSpec[],
  mode: "append" | "replace",
  library: LibrarySnippet[],
  target: SnippetTarget,
): PromptBlock[] {
  const incoming = incomingSpecs
    .filter((s) => cleanFragment(s.sourceText))
    .map((s) => makeBlock(s));
  if (mode === "replace") {
    return incoming;
  }
  const base = reconcileBlocks(currentText, existingBlocks, library, target);
  return [...base, ...incoming];
}

export function moveBlock(
  blocks: PromptBlock[],
  fromId: string,
  toIndex: number,
): PromptBlock[] {
  const fromIndex = blocks.findIndex((b) => b.id === fromId);
  if (fromIndex < 0) return blocks;
  const clamped = Math.max(0, Math.min(blocks.length - 1, toIndex));
  if (fromIndex === clamped) return blocks;
  const next = [...blocks];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clamped, 0, moved);
  return next;
}

export function toggleMuteBlock(
  blocks: PromptBlock[],
  id: string,
): PromptBlock[] {
  return blocks.map((b) => (b.id === id ? { ...b, muted: !b.muted } : b));
}

export function stepBlockWeight(
  blocks: PromptBlock[],
  id: string,
  delta: number,
): PromptBlock[] {
  return blocks.map((b) =>
    b.id === id ? { ...b, weight: clampWeight(b.weight + delta) } : b,
  );
}

export function resetBlockWeight(
  blocks: PromptBlock[],
  id: string,
): PromptBlock[] {
  return blocks.map((b) => (b.id === id ? { ...b, weight: 1 } : b));
}

export function updateBlockText(
  blocks: PromptBlock[],
  id: string,
  nextText: string,
): PromptBlock[] {
  const clean = normalizePromptLines(nextText);
  return blocks.map((b) =>
    b.id === id ? { ...b, sourceText: cleanFragment(clean) } : b,
  );
}

export function updateBlockMeta(
  blocks: PromptBlock[],
  id: string,
  meta: { label?: string; note?: string },
): PromptBlock[] {
  return blocks.map((b) => {
    if (b.id !== id) return b;
    const next: PromptBlock = { ...b };
    if (meta.label !== undefined) {
      const cleanLabel = meta.label.trim();
      if (cleanLabel) next.label = cleanLabel.slice(0, 60);
    }
    if (meta.note !== undefined) {
      const cleanNote = meta.note.trim();
      if (cleanNote) next.note = cleanNote.slice(0, 120);
      else delete next.note;
    }
    return next;
  });
}

export function replaceBlockWithSnippet(
  blocks: PromptBlock[],
  id: string,
  snippet: LibrarySnippet,
): PromptBlock[] {
  return blocks.map((b) =>
    b.id === id
      ? {
          ...b,
          kind: "snippet",
          label: snippet.name,
          category: snippet.category,
          subgroup: snippet.subgroup,
          snippetId: snippet.id,
          sourceText: cleanFragment(snippet.content),
          muted: false,
        }
      : b,
  );
}

export function removeBlock(blocks: PromptBlock[], id: string): PromptBlock[] {
  return blocks.filter((b) => b.id !== id);
}

export function replacementCandidates(
  block: PromptBlock,
  library: LibrarySnippet[],
  target: SnippetTarget,
): LibrarySnippet[] {
  const pool = library.filter(
    (s) => s.target === target && s.id !== block.snippetId,
  );
  if (!pool.length) return [];
  if (block.category && block.subgroup) {
    const sameSub = pool.filter(
      (s) => s.category === block.category && s.subgroup === block.subgroup,
    );
    const sameCat = pool.filter(
      (s) => s.category === block.category && s.subgroup !== block.subgroup,
    );
    if (sameSub.length || sameCat.length) return [...sameSub, ...sameCat];
  }
  if (block.category) {
    const sameCat = pool.filter((s) => s.category === block.category);
    if (sameCat.length) return sameCat;
  }
  return pool.slice(0, 12);
}

export function formatBlockWeightLabel(w: number): string {
  return Math.abs(w - 1) >= 0.001 ? `${formatWeightNumber(w)}x` : "";
}
