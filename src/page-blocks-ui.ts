import {
  listVisibleSlots,
  readSlotText,
  writeSlotText,
  type VisibleSlot,
} from "./dom.ts";
import {
  composeBlocksText,
  formatBlockWeightLabel,
  makeBlock,
  mergeImportedBlocks,
  moveBlock,
  reconcileBlocks,
  removeBlock,
  replaceBlockWithSnippet,
  replacementCandidates,
  resetBlockWeight,
  stepBlockWeight,
  targetForSlot,
  toggleMuteBlock,
  updateBlockMeta,
  updateBlockText,
  type BlockSpec,
  type LibrarySnippet,
  type PromptBlock,
  type SlotKey,
} from "./page-blocks.ts";
import type { SnippetTarget } from "./model.ts";

const HOST_ATTR = "data-nai-blocks-slot";
const MASK_ATTR = "data-nai-raw-masked";
const MASK_STYLE_ID = "nai-assistant-raw-mask-style";

const MASK_CSS = `
[${MASK_ATTR}="1"] {
  height: 1px !important;
  min-height: 1px !important;
  max-height: 1px !important;
  padding: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  opacity: 0 !important;
  overflow: hidden !important;
  pointer-events: none !important;
}
`;

const SHADOW_CSS = `
:host {
  all: initial;
  display: block;
  margin: 0 0 8px 0;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
  color: #f1f0e8;
}
*, *::before, *::after {
  box-sizing: border-box;
}
.shell {
  background: #13162b;
  border: 1px solid rgba(245, 243, 194, 0.22);
  border-radius: 11px;
  padding: 8px;
  box-shadow: 0 6px 22px rgba(5, 7, 20, 0.42);
}
.shell.raw-ribbon {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 9px;
  background: rgba(20, 24, 48, 0.9);
  border-color: rgba(245, 243, 194, 0.14);
  box-shadow: none;
}
.topbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(245, 243, 194, 0.1);
}
.title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: #f5f3c2;
}
.badge {
  background: rgba(245, 243, 194, 0.14);
  color: #f5f3c2;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.sync-pill {
  font-size: 10.5px;
  color: #89d9a4;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.sync-pill.dirty {
  color: #f7c96d;
}
.sync-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}
.spacer {
  flex: 1;
}
button {
  font: inherit;
  cursor: pointer;
  border: 1px solid rgba(245, 243, 194, 0.16);
  background: rgba(34, 40, 74, 0.88);
  color: #e6e5dc;
  border-radius: 7px;
  padding: 2px 8px;
  font-size: 11px;
  line-height: 1.5;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
button:hover:not(:disabled) {
  background: rgba(50, 58, 102, 0.96);
  border-color: rgba(245, 243, 194, 0.36);
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
button.ghost {
  background: transparent;
  border-color: transparent;
  color: #a9add0;
  padding: 2px 6px;
}
button.ghost:hover:not(:disabled) {
  background: rgba(245, 243, 194, 0.1);
  color: #f5f3c2;
}
button.accent {
  background: #f5f3c2;
  color: #151830;
  border-color: transparent;
  font-weight: 600;
}
button.accent:hover:not(:disabled) {
  background: #fffde0;
}
button.icon-btn {
  padding: 1px 5px;
  min-width: 22px;
  justify-content: center;
  background: transparent;
  border-color: transparent;
  color: #a4a8c8;
  font-size: 11px;
}
button.icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
button.icon-btn.del:hover:not(:disabled) {
  background: rgba(242, 139, 146, 0.22);
  color: #f28b92;
}
button.icon-btn.active {
  color: #f5f3c2;
  background: rgba(245, 243, 194, 0.14);
}
.blocks {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.block {
  position: relative;
  border-radius: 9px;
  background: #1a1f3c;
  border: 1px solid rgba(245, 243, 194, 0.14);
  border-left: 3px solid #a8c7fa;
  padding: 6px 8px 7px 9px;
  transition: border-color 0.14s ease, opacity 0.14s ease, box-shadow 0.14s ease;
}
.block:focus-within {
  border-color: rgba(245, 243, 194, 0.34);
  box-shadow: 0 0 0 1px rgba(245, 243, 194, 0.12);
}
.block.kind-preset {
  border-left-color: #89d9a4;
}
.block.kind-custom {
  border-left-color: #8f93b0;
}
.block.slot-negative.kind-snippet {
  border-left-color: #f28b92;
}
.block.slot-character.kind-snippet {
  border-left-color: #ceb3ff;
}
.block.slot-characterNegative.kind-snippet {
  border-left-color: #f7c96d;
}
.block.muted {
  opacity: 0.48;
  border-style: dashed;
  border-left-style: solid;
}
.block.dragging {
  opacity: 0.4;
}
.block.drag-over {
  border-color: #f5f3c2;
  box-shadow: 0 0 0 2px rgba(245, 243, 194, 0.28);
}
.blk-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 5px;
}
.drag-handle {
  cursor: grab;
  color: #7c81a4;
  font-size: 12px;
  padding: 0 2px;
  user-select: none;
  line-height: 1;
}
.drag-handle:hover {
  color: #f5f3c2;
}
.blk-title {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  color: #f5f3c2;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 1px 5px;
  width: auto;
  min-width: 56px;
  max-width: 170px;
  outline: none;
}
.blk-title:hover {
  border-color: rgba(245, 243, 194, 0.18);
  background: rgba(13, 16, 34, 0.5);
}
.blk-title:focus {
  border-color: #f5f3c2;
  background: #0d1022;
}
.blk-cat {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(168, 199, 250, 0.14);
  color: #cfe0ff;
  white-space: nowrap;
}
.kind-preset .blk-cat {
  background: rgba(137, 217, 164, 0.14);
  color: #a6e9be;
}
.slot-negative .blk-cat {
  background: rgba(242, 139, 146, 0.16);
  color: #f7b1b6;
}
.slot-character .blk-cat {
  background: rgba(206, 179, 255, 0.16);
  color: #e2d0ff;
}
.slot-characterNegative .blk-cat {
  background: rgba(247, 201, 109, 0.16);
  color: #fae0a5;
}
.blk-note {
  flex: 1;
  min-width: 90px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  color: #a9add0;
  font: inherit;
  font-size: 11px;
  padding: 1px 6px;
  outline: none;
}
.blk-note::placeholder {
  color: rgba(169, 173, 208, 0.45);
}
.blk-note:hover {
  border-color: rgba(245, 243, 194, 0.14);
  background: rgba(13, 16, 34, 0.4);
}
.blk-note:focus {
  border-color: rgba(245, 243, 194, 0.45);
  background: #0d1022;
  color: #f1f0e8;
}
.blk-tools {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.weight-box {
  display: inline-flex;
  align-items: center;
  background: rgba(13, 16, 34, 0.65);
  border: 1px solid rgba(245, 243, 194, 0.12);
  border-radius: 6px;
  padding: 0 1px;
}
.weight-val {
  border: 0;
  background: transparent;
  padding: 1px 4px;
  font-size: 10.5px;
  color: #9da3bf;
  font-variant-numeric: tabular-nums;
}
.weight-val.weighted {
  color: #151830;
  background: #f5f3c2;
  border-radius: 4px;
  font-weight: 700;
}
.blk-text {
  width: 100%;
  display: block;
  background: #0f1226;
  color: #f1f0e8;
  border: 1px solid rgba(245, 243, 194, 0.11);
  border-radius: 7px;
  padding: 6px 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.48;
  resize: vertical;
  outline: none;
  min-height: 36px;
}
.blk-text:focus {
  border-color: rgba(245, 243, 194, 0.52);
  background: #0b0e1f;
}
.block.muted .blk-text {
  text-decoration: line-through;
  color: #8f93b0;
}
.swap-drawer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed rgba(245, 243, 194, 0.12);
}
.swap-label {
  font-size: 10.5px;
  color: #9da3bf;
  margin-right: 2px;
}
.swap-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  background: rgba(40, 48, 88, 0.85);
  border: 1px solid rgba(168, 199, 250, 0.25);
  color: #dce6ff;
}
.swap-pill:hover:not(:disabled) {
  border-color: #f5f3c2;
  color: #f5f3c2;
}
.blk-subfoot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
}
.save-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px solid rgba(245, 243, 194, 0.12);
}
.save-input {
  flex: 1;
  min-width: 96px;
  background: #0d1022;
  color: #f1f0e8;
  border: 1px solid rgba(245, 243, 194, 0.2);
  border-radius: 6px;
  padding: 3px 6px;
  font: inherit;
  font-size: 11px;
  outline: none;
}
.save-input:focus {
  border-color: #f5f3c2;
}
.foot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.foot-hint {
  font-size: 10.5px;
  color: #8489aa;
}
`;

export interface PageBlocksCallbacks {
  onBeforeWrite: () => Promise<void>;
  onSaveAsSnippet: (draft: {
    name: string;
    category: string;
    target: SnippetTarget;
    content: string;
  }) => Promise<void>;
  onNotice: (text: string) => void;
}

interface SlotState {
  blocks: PromptBlock[];
  undoBlocks?: PromptBlock[];
  blockMode: boolean; // true = replaces raw box visually with unified block editor; false = raw ProseMirror shown
  swapOpenId: string | null;
  savingSnippetFor: string | null;
  imported: boolean;
  dirty: boolean;
  host?: HTMLDivElement;
  shadow?: ShadowRoot;
  maskedAnchor?: HTMLElement;
}

function ensureMaskStyle() {
  if (document.getElementById(MASK_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = MASK_STYLE_ID;
  style.textContent = MASK_CSS;
  (document.head || document.documentElement).append(style);
}

function estimateRows(text: string): number {
  const lines = text.split("\n");
  let total = 0;
  for (const l of lines) {
    total += Math.max(1, Math.ceil(l.length / 54));
  }
  return Math.max(1, Math.min(6, total));
}

export class PageBlocksController {
  private slots = new Map<SlotKey, SlotState>();
  private library: LibrarySnippet[] = [];
  private suppressUntil = 0;
  private dragBlockId: string | null = null;
  private dragSlotKey: SlotKey | null = null;
  private callbacks: PageBlocksCallbacks;

  constructor(callbacks: PageBlocksCallbacks) {
    this.callbacks = callbacks;
  }

  setLibrary(snippets: LibrarySnippet[]) {
    this.library = snippets;
    this.syncAllFromDom();
  }

  private unmaskSlot(state: SlotState) {
    if (state.maskedAnchor) {
      state.maskedAnchor.removeAttribute(MASK_ATTR);
      state.maskedAnchor = undefined;
    }
  }

  private maskSlot(slot: VisibleSlot, state: SlotState) {
    ensureMaskStyle();
    if (state.maskedAnchor && state.maskedAnchor !== slot.anchor) {
      state.maskedAnchor.removeAttribute(MASK_ATTR);
    }
    slot.anchor.setAttribute(MASK_ATTR, "1");
    state.maskedAnchor = slot.anchor;
  }

  reset() {
    for (const s of this.slots.values()) {
      this.unmaskSlot(s);
      s.host?.remove();
    }
    this.slots.clear();
    this.library = [];
  }

  /**
   * Immediately flushes any in-progress textarea edits inside the block editor
   * back to the underlying ProseMirror editor (e.g. right before Generate or read).
   */
  flushPendingEdits() {
    const visible = listVisibleSlots();
    for (const v of visible) {
      const state = this.slots.get(v.key);
      if (!state || !state.dirty) continue;
      state.dirty = false;
      const text = composeBlocksText(state.blocks);
      this.suppressUntil = Date.now() + 450;
      writeSlotText(v, text);
      this.updateSyncBadge(state);
    }
  }

  private isEditingInsideSlot(state: SlotState): boolean {
    if (!state.host || !state.shadow) return false;
    return (
      document.activeElement === state.host &&
      Boolean(state.shadow.activeElement)
    );
  }

  private getOrCreateSlot(key: SlotKey): SlotState {
    let s = this.slots.get(key);
    if (!s) {
      s = {
        blocks: [],
        blockMode: true,
        swapOpenId: null,
        savingSnippetFor: null,
        imported: false,
        dirty: false,
      };
      this.slots.set(key, s);
    }
    return s;
  }

  recordImport(
    key: SlotKey,
    specs: BlockSpec[],
    mode: "append" | "replace",
    previousText: string,
  ) {
    const state = this.getOrCreateSlot(key);
    const target = targetForSlot(key);
    const merged = mergeImportedBlocks(
      previousText,
      state.blocks,
      specs,
      mode,
      this.library,
      target,
    );
    const liveSlot = listVisibleSlots().find((v) => v.key === key);
    state.blocks = liveSlot
      ? reconcileBlocks(readSlotText(liveSlot), merged, this.library, target)
      : merged;
    state.imported = true;
    state.blockMode = true;
    state.dirty = false;
    state.swapOpenId = null;
    this.suppressUntil = Date.now() + 450;
    this.renderAll();
  }

  syncAllFromDom() {
    if (Date.now() < this.suppressUntil) return;
    const visible = listVisibleSlots();
    const visibleKeys = new Set(visible.map((v) => v.key));
    for (const [k, st] of this.slots.entries()) {
      if (!visibleKeys.has(k)) {
        this.unmaskSlot(st);
        if (st.host?.isConnected) st.host.remove();
      }
    }
    for (const v of visible) {
      const state = this.getOrCreateSlot(v.key);
      // Never re-render and disrupt cursor while the user is actively typing inside our block editor
      if (this.isEditingInsideSlot(state) || state.dirty) continue;
      const liveText = readSlotText(v);
      const next = reconcileBlocks(
        liveText,
        state.blocks,
        this.library,
        targetForSlot(v.key),
      );
      if (JSON.stringify(next) !== JSON.stringify(state.blocks)) {
        state.blocks = next;
      }
      this.renderSlot(v, state);
    }
  }

  renderAll() {
    const visible = listVisibleSlots();
    for (const v of visible) {
      const state = this.slots.get(v.key);
      if (state) this.renderSlot(v, state);
    }
  }

  private shouldShow(state: SlotState): boolean {
    if (!state.blocks.length) return false;
    if (state.imported) return true;
    if (state.blocks.some((b) => b.kind !== "custom" || b.muted)) return true;
    return state.blocks.length >= 2;
  }

  private ensureHost(slot: VisibleSlot, state: SlotState): ShadowRoot | null {
    const parent = slot.anchor.parentElement;
    if (!parent) return null;
    if (!state.host) {
      const host = document.createElement("div");
      host.setAttribute(HOST_ATTR, slot.key);
      host.className = "nai-assistant-blocks-host";
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = SHADOW_CSS;
      const root = document.createElement("div");
      root.className = "root";
      shadow.append(style, root);
      state.host = host;
      state.shadow = shadow;
    }
    if (
      !state.host.isConnected ||
      state.host.nextElementSibling !== slot.anchor
    ) {
      parent.insertBefore(state.host, slot.anchor);
    }
    return state.shadow!;
  }

  private updateSyncBadge(state: SlotState) {
    const pill = state.shadow?.querySelector(".sync-pill");
    if (!pill) return;
    pill.className = "sync-pill" + (state.dirty ? " dirty" : "");
    pill.innerHTML = `<span class="sync-dot"></span>${state.dirty ? "编辑中…" : "已同步"}`;
  }

  private async commitBlocks(
    slot: VisibleSlot,
    state: SlotState,
    nextBlocks: PromptBlock[],
    recordUndo = true,
    rerender = true,
  ) {
    if (recordUndo) {
      state.undoBlocks = state.blocks.map((b) => ({ ...b }));
    }
    await this.callbacks.onBeforeWrite().catch(() => {});
    state.blocks = nextBlocks;
    state.dirty = false;
    state.imported = nextBlocks.length > 0;
    const text = composeBlocksText(nextBlocks);
    this.suppressUntil = Date.now() + 450;
    writeSlotText(slot, text);
    if (rerender) {
      this.renderSlot(slot, state);
    } else {
      this.updateSyncBadge(state);
    }
  }

  private attachDragEvents(
    el: HTMLElement,
    slot: VisibleSlot,
    state: SlotState,
    block: PromptBlock,
    index: number,
  ) {
    el.draggable = true;
    el.addEventListener("dragstart", (e) => {
      // Do not hijack text selection dragging inside inputs/textareas
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) {
        e.preventDefault();
        return;
      }
      this.dragBlockId = block.id;
      this.dragSlotKey = slot.key;
      el.classList.add("dragging");
      e.dataTransfer?.setData("text/plain", block.id);
    });
    el.addEventListener("dragend", () => {
      el.classList.remove("dragging");
      this.dragBlockId = null;
      this.dragSlotKey = null;
    });
    el.addEventListener("dragover", (e) => {
      if (this.dragSlotKey !== slot.key || this.dragBlockId === block.id)
        return;
      e.preventDefault();
      el.classList.add("drag-over");
    });
    el.addEventListener("dragleave", () => {
      el.classList.remove("drag-over");
    });
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      el.classList.remove("drag-over");
      if (
        this.dragSlotKey === slot.key &&
        this.dragBlockId &&
        this.dragBlockId !== block.id
      ) {
        const next = moveBlock(state.blocks, this.dragBlockId, index);
        void this.commitBlocks(slot, state, next);
      }
    });
  }

  private renderSlot(slot: VisibleSlot, state: SlotState) {
    if (!this.shouldShow(state)) {
      this.unmaskSlot(state);
      state.host?.remove();
      return;
    }
    const shadow = this.ensureHost(slot, state);
    if (!shadow) return;
    const root = shadow.querySelector(".root") as HTMLDivElement;
    root.innerHTML = "";

    const activeCount = state.blocks.filter((b) => !b.muted).length;
    const target = targetForSlot(slot.key);

    // Raw mode: show native ProseMirror box untouched + compact top toggle ribbon
    if (!state.blockMode) {
      this.unmaskSlot(state);
      const ribbon = document.createElement("div");
      ribbon.className = "shell raw-ribbon";
      ribbon.setAttribute("aria-label", slot.title);

      const title = document.createElement("span");
      title.className = "title";
      title.textContent = `✦ ${slot.title}`;
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = `${activeCount}/${state.blocks.length} 块`;
      title.append(badge);
      ribbon.append(title);

      const sp = document.createElement("span");
      sp.className = "spacer";
      ribbon.append(sp);

      const toBlocksBtn = document.createElement("button");
      toBlocksBtn.type = "button";
      toBlocksBtn.className = "accent";
      toBlocksBtn.textContent = "切换积木输入框";
      toBlocksBtn.addEventListener("click", () => {
        state.blocks = reconcileBlocks(
          readSlotText(slot),
          state.blocks,
          this.library,
          target,
        );
        state.blockMode = true;
        this.renderSlot(slot, state);
      });
      ribbon.append(toBlocksBtn);

      root.append(ribbon);
      return;
    }

    // Unified Block Editor mode: visually replaces raw ProseMirror box with titled/annotated blocks
    this.maskSlot(slot, state);

    const shell = document.createElement("div");
    shell.className = "shell";
    shell.setAttribute("aria-label", slot.title);

    // Topbar
    const topbar = document.createElement("div");
    topbar.className = "topbar";

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = `✦ ${slot.title}`;
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent =
      activeCount === state.blocks.length
        ? `${state.blocks.length} 块`
        : `${activeCount}/${state.blocks.length} 启用`;
    title.append(badge);
    topbar.append(title);

    const syncPill = document.createElement("span");
    syncPill.className = "sync-pill" + (state.dirty ? " dirty" : "");
    syncPill.innerHTML = `<span class="sync-dot"></span>${state.dirty ? "编辑中…" : "已同步"}`;
    topbar.append(syncPill);

    const sp = document.createElement("span");
    sp.className = "spacer";
    topbar.append(sp);

    if (state.undoBlocks) {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "ghost";
      undoBtn.textContent = "↩ 撤销";
      undoBtn.title = "恢复上一步积木变更";
      undoBtn.addEventListener("click", () => {
        const prev = state.undoBlocks;
        state.undoBlocks = undefined;
        if (prev) void this.commitBlocks(slot, state, prev, false);
      });
      topbar.append(undoBtn);
    }

    const rawBtn = document.createElement("button");
    rawBtn.type = "button";
    rawBtn.className = "ghost";
    rawBtn.textContent = "原版框";
    rawBtn.title = "切回 NovelAI 原生纯文本输入框";
    rawBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      state.blockMode = false;
      this.renderSlot(slot, state);
    });
    topbar.append(rawBtn);
    shell.append(topbar);

    // Unified block cards list
    const list = document.createElement("div");
    list.className = "blocks";

    state.blocks.forEach((block, idx) => {
      const card = document.createElement("div");
      card.className =
        `block kind-${block.kind} slot-${target}` +
        (block.muted ? " muted" : "");
      card.setAttribute("data-block-id", block.id);
      this.attachDragEvents(card, slot, state, block, idx);

      // Block header: drag handle + editable title + category badge + editable note + compact controls
      const head = document.createElement("div");
      head.className = "blk-head";

      const handle = document.createElement("span");
      handle.className = "drag-handle";
      handle.textContent = "⋮⋮";
      handle.title = "拖拽上下调序";
      head.append(handle);

      const titleInput = document.createElement("input");
      titleInput.type = "text";
      titleInput.className = "blk-title";
      titleInput.value = block.label;
      titleInput.placeholder = "块标题";
      titleInput.setAttribute("aria-label", "块标题 " + block.label);
      titleInput.title = "点击修改标题（仅显示用，不发给 AI）";
      titleInput.size = Math.max(4, Math.min(20, block.label.length + 2));
      titleInput.addEventListener("input", () => {
        titleInput.size = Math.max(
          4,
          Math.min(20, titleInput.value.length + 2),
        );
        state.blocks = updateBlockMeta(state.blocks, block.id, {
          label: titleInput.value,
        });
      });
      titleInput.addEventListener("blur", () => {
        if (!titleInput.value.trim()) {
          titleInput.value = block.label;
        }
      });
      head.append(titleInput);

      if (block.category) {
        const cat = document.createElement("span");
        cat.className = "blk-cat";
        cat.textContent = block.subgroup
          ? `${block.category} / ${block.subgroup}`
          : block.category;
        head.append(cat);
      }

      const noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.className = "blk-note";
      noteInput.value = block.note ?? "";
      noteInput.placeholder = "添加注释（不发给 AI）…";
      noteInput.setAttribute("aria-label", "块注释 " + block.label);
      noteInput.title = "仅本地备注说明，绝不会写入发给 NovelAI 的提示词";
      noteInput.addEventListener("input", () => {
        state.blocks = updateBlockMeta(state.blocks, block.id, {
          note: noteInput.value,
        });
      });
      head.append(noteInput);

      const tools = document.createElement("div");
      tools.className = "blk-tools";

      // Weight stepper
      const wBox = document.createElement("span");
      wBox.className = "weight-box";
      const wMinus = document.createElement("button");
      wMinus.type = "button";
      wMinus.className = "icon-btn";
      wMinus.textContent = "−";
      wMinus.setAttribute("aria-label", "降低块权重 " + block.label);
      wMinus.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          stepBlockWeight(state.blocks, block.id, -0.1),
        );
      });
      const wLabel = formatBlockWeightLabel(block.weight);
      const wVal = document.createElement("button");
      wVal.type = "button";
      wVal.className = "weight-val" + (wLabel ? " weighted" : "");
      wVal.textContent = wLabel || "1.0x";
      wVal.title = "点击重置权重为 1.0";
      wVal.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          resetBlockWeight(state.blocks, block.id),
        );
      });
      const wPlus = document.createElement("button");
      wPlus.type = "button";
      wPlus.className = "icon-btn";
      wPlus.textContent = "+";
      wPlus.setAttribute("aria-label", "增加块权重 " + block.label);
      wPlus.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          stepBlockWeight(state.blocks, block.id, 0.1),
        );
      });
      wBox.append(wMinus, wVal, wPlus);
      tools.append(wBox);

      // Same-category quick swap button
      const candidates = replacementCandidates(block, this.library, target);
      if (candidates.length > 0) {
        const swapBtn = document.createElement("button");
        swapBtn.type = "button";
        swapBtn.className =
          "icon-btn" + (state.swapOpenId === block.id ? " active" : "");
        swapBtn.textContent = "⇄";
        swapBtn.setAttribute("aria-label", "替换词块 " + block.label);
        swapBtn.title = "同组一键替换为其他词块";
        swapBtn.addEventListener("click", () => {
          state.swapOpenId = state.swapOpenId === block.id ? null : block.id;
          this.renderSlot(slot, state);
        });
        tools.append(swapBtn);
      }

      // Mute toggle
      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = "icon-btn";
      muteBtn.textContent = block.muted ? "○" : "●";
      muteBtn.setAttribute(
        "aria-label",
        (block.muted ? "启用 " : "静音 ") + block.label,
      );
      muteBtn.title = block.muted
        ? "重新启用此块"
        : "临时静音（暂不发给 AI，保留块内容）";
      muteBtn.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          toggleMuteBlock(state.blocks, block.id),
        );
      });
      tools.append(muteBtn);

      // Move up / down
      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "icon-btn";
      upBtn.textContent = "↑";
      upBtn.disabled = idx === 0;
      upBtn.setAttribute("aria-label", "上移 " + block.label);
      upBtn.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          moveBlock(state.blocks, block.id, idx - 1),
        );
      });
      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.className = "icon-btn";
      downBtn.textContent = "↓";
      downBtn.disabled = idx === state.blocks.length - 1;
      downBtn.setAttribute("aria-label", "下移 " + block.label);
      downBtn.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          moveBlock(state.blocks, block.id, idx + 1),
        );
      });
      tools.append(upBtn, downBtn);

      // Delete block
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "icon-btn del";
      delBtn.textContent = "×";
      delBtn.setAttribute("aria-label", "删除 " + block.label);
      delBtn.title = "整块删除（可点顶部撤销恢复）";
      delBtn.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          removeBlock(state.blocks, block.id),
        );
      });
      tools.append(delBtn);

      head.append(tools);
      card.append(head);

      // Block prompt textarea (directly editable without losing focus!)
      const ta = document.createElement("textarea");
      ta.className = "blk-text";
      ta.rows = estimateRows(block.sourceText);
      ta.value = block.sourceText;
      ta.placeholder = "在此输入该块的英文提示词…";
      ta.setAttribute("aria-label", "块内容 " + block.label);
      ta.addEventListener("input", () => {
        state.blocks = updateBlockText(state.blocks, block.id, ta.value);
        state.dirty = true;
        ta.rows = estimateRows(ta.value);
        this.updateSyncBadge(state);
      });
      ta.addEventListener("blur", () => {
        if (!state.dirty) return;
        const cleaned = state.blocks.filter(
          (b) => b.sourceText.trim() || b.muted,
        );
        void this.commitBlocks(slot, state, cleaned, true, false);
      });
      ta.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          this.flushPendingEdits();
        }
      });
      card.append(ta);

      // Optional quick-swap drawer
      if (state.swapOpenId === block.id && candidates.length > 0) {
        const drawer = document.createElement("div");
        drawer.className = "swap-drawer";
        const lbl = document.createElement("span");
        lbl.className = "swap-label";
        lbl.textContent = block.category ? "同组替换：" : "替换为词块：";
        drawer.append(lbl);
        for (const cand of candidates.slice(0, 12)) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "swap-pill";
          pill.textContent = cand.name;
          pill.title = cand.content;
          pill.setAttribute("aria-label", "替换为 " + cand.name);
          pill.addEventListener("click", () => {
            state.swapOpenId = null;
            void this.commitBlocks(
              slot,
              state,
              replaceBlockWithSnippet(state.blocks, block.id, cand),
            );
          });
          drawer.append(pill);
        }
        card.append(drawer);
      }

      // Optional save-as-snippet button for custom freehand blocks
      if (block.kind === "custom") {
        const subfoot = document.createElement("div");
        subfoot.className = "blk-subfoot";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "ghost";
        saveBtn.textContent = "＋ 存进词块库";
        saveBtn.addEventListener("click", () => {
          state.savingSnippetFor =
            state.savingSnippetFor === block.id ? null : block.id;
          this.renderSlot(slot, state);
        });
        subfoot.append(saveBtn);
        card.append(subfoot);

        if (state.savingSnippetFor === block.id) {
          const form = document.createElement("div");
          form.className = "save-inline";
          const nameInput = document.createElement("input");
          nameInput.className = "save-input";
          nameInput.placeholder = "词块名称";
          nameInput.value =
            block.label !== "自由词"
              ? block.label
              : block.sourceText.split(",")[0]?.trim().slice(0, 24) || "";
          const catInput = document.createElement("input");
          catInput.className = "save-input";
          catInput.placeholder = "所属大标签";
          catInput.value =
            target === "negative"
              ? "负面词"
              : target === "character"
                ? "人物词"
                : target === "characterNegative"
                  ? "人物负面"
                  : "主体";
          const okBtn = document.createElement("button");
          okBtn.type = "button";
          okBtn.className = "accent";
          okBtn.textContent = "保存";
          okBtn.addEventListener("click", () => {
            const name = nameInput.value.trim();
            const category = catInput.value.trim();
            const content = ta.value.trim() || block.sourceText;
            if (!name || !category || !content) {
              this.callbacks.onNotice("请填写词块名称和标签");
              return;
            }
            void this.callbacks
              .onSaveAsSnippet({ name, category, target, content })
              .then(() => {
                state.savingSnippetFor = null;
                state.blocks = state.blocks.map((b) =>
                  b.id === block.id
                    ? {
                        ...b,
                        kind: "snippet",
                        label: name,
                        category,
                        sourceText: content,
                      }
                    : b,
                );
                this.renderSlot(slot, state);
              })
              .catch((e) =>
                this.callbacks.onNotice(
                  e instanceof Error ? e.message : "保存词块失败",
                ),
              );
          });
          form.append(nameInput, catInput, okBtn);
          card.append(form);
        }
      }

      list.append(card);
    });

    shell.append(list);

    // Bottom footer: add new block + clear note about titles/notes never sent to AI
    const foot = document.createElement("div");
    foot.className = "foot";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.textContent = "＋ 添加新块";
    addBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      const created = makeBlock({
        kind: "custom",
        label: "新词块",
        sourceText: "",
      });
      state.blocks = [...state.blocks, created];
      state.imported = true;
      this.renderSlot(slot, state);
      // Focus the newly added textarea right away
      const newTa = state.shadow?.querySelector(
        `[data-block-id="${created.id}"] textarea`,
      ) as HTMLTextAreaElement | null;
      newTa?.focus();
    });
    foot.append(addBtn);

    const hint = document.createElement("span");
    hint.className = "foot-hint";
    hint.textContent = "标题与注释仅本地展示，生图只发送英文词内容";
    foot.append(hint);
    shell.append(foot);

    root.append(shell);
  }
}
