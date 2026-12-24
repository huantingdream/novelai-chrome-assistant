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

// Crisp Lucide-style inline SVG icons (14px stroke 1.75) for refined native feel
const SVG_ATTRS =
  'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICONS = {
  sparkles: `<svg ${SVG_ATTRS}><path d="M9.9 3.2 11.4 8l4.8 1.5-4.8 1.5-1.5 4.8-1.5-4.8-4.8-1.5L8.4 8z"/><path d="M18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8z"/></svg>`,
  grip: `<svg ${SVG_ATTRS}><circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/></svg>`,
  eye: `<svg ${SVG_ATTRS}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  eyeOff: `<svg ${SVG_ATTRS}><path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a18.2 18.2 0 0 1-3.2 4.3"/><path d="M6.6 6.6A17.8 17.8 0 0 0 2 12s3.5 7 10 7a10.2 10.2 0 0 0 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="m2 2 20 20"/></svg>`,
  swap: `<svg ${SVG_ATTRS}><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>`,
  minus: `<svg ${SVG_ATTRS}><path d="M5 12h14"/></svg>`,
  plus: `<svg ${SVG_ATTRS}><path d="M12 5v14"/><path d="M5 12h14"/></svg>`,
  x: `<svg ${SVG_ATTRS}><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
  undo: `<svg ${SVG_ATTRS}><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>`,
  code: `<svg ${SVG_ATTRS}><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
  layers: `<svg ${SVG_ATTRS}><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
  note: `<svg ${SVG_ATTRS}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  bookmark: `<svg ${SVG_ATTRS}><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
};

const SHADOW_CSS = `
:host {
  all: initial;
  display: block;
  margin: 0 0 8px 0;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
  color: #f1f0e8;
  -webkit-font-smoothing: antialiased;
}
*, *::before, *::after {
  box-sizing: border-box;
}
svg {
  width: 13px;
  height: 13px;
  display: block;
  flex: none;
}
.shell {
  background: rgba(16, 19, 36, 0.88);
  border: 1px solid rgba(245, 243, 194, 0.14);
  border-radius: 12px;
  padding: 8px 9px 9px;
  box-shadow: 0 6px 24px rgba(5, 7, 18, 0.34);
  backdrop-filter: blur(8px);
}
.shell.raw-ribbon {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 9px;
  background: rgba(20, 24, 46, 0.85);
  border-color: rgba(245, 243, 194, 0.12);
  box-shadow: none;
}
.topbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
  padding: 0 2px 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.065);
}
.title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: #f5f3c2;
  white-space: nowrap;
}
.title svg {
  width: 13px;
  height: 13px;
  color: #f5f3c2;
}
.badge {
  background: rgba(245, 243, 194, 0.12);
  color: rgba(245, 243, 194, 0.92);
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.sync-pill {
  font-size: 10.5px;
  color: rgba(137, 217, 164, 0.85);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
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
  min-width: 4px;
}
button {
  font: inherit;
  cursor: pointer;
  border: 1px solid transparent;
  background: transparent;
  color: #b7bad4;
  border-radius: 7px;
  padding: 3px 7px;
  font-size: 11px;
  line-height: 1.3;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}
button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.08);
  color: #f5f4ee;
}
button:disabled {
  opacity: 0.3;
  cursor: default;
}
button.pill-btn {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.09);
  color: #d6d8ea;
}
button.pill-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.11);
  border-color: rgba(245, 243, 194, 0.28);
  color: #f5f3c2;
}
button.accent {
  background: #f5f3c2;
  color: #14172b;
  font-weight: 600;
}
button.accent:hover:not(:disabled) {
  background: #fffde2;
  color: #14172b;
}
button.icon-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 6px;
  justify-content: center;
  color: #969bb9;
}
button.icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
button.icon-btn.del:hover:not(:disabled) {
  background: rgba(242, 139, 146, 0.18);
  color: #f28b92;
}
button.icon-btn.active {
  background: rgba(245, 243, 194, 0.15);
  color: #f5f3c2;
}
.blocks {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.block {
  position: relative;
  border-radius: 10px;
  background: rgba(28, 33, 60, 0.68);
  border: 1px solid rgba(255, 255, 255, 0.07);
  padding: 7px 9px 7px 10px;
  transition:
    background 0.14s ease,
    border-color 0.14s ease,
    box-shadow 0.14s ease,
    opacity 0.14s ease;
}
.block:hover {
  background: rgba(32, 38, 68, 0.82);
  border-color: rgba(255, 255, 255, 0.12);
}
.block:focus-within {
  background: rgba(26, 31, 58, 0.95);
  border-color: rgba(245, 243, 194, 0.34);
  box-shadow: 0 0 0 1px rgba(245, 243, 194, 0.1);
}
.block.muted {
  opacity: 0.46;
  background: rgba(22, 26, 48, 0.45);
  border-style: dashed;
  border-color: rgba(255, 255, 255, 0.12);
}
.block.dragging {
  opacity: 0.35;
}
.block.drag-over {
  box-shadow: 0 -2px 0 0 #f5f3c2;
}
.blk-head {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 5px;
  min-height: 22px;
}
.drag-handle {
  cursor: grab;
  color: rgba(154, 160, 194, 0.45);
  display: inline-flex;
  align-items: center;
  padding: 2px 1px;
  margin-left: -3px;
  flex: none;
  transition: color 0.12s ease;
}
.block:hover .drag-handle {
  color: rgba(245, 243, 194, 0.72);
}
.drag-handle:active {
  cursor: grabbing;
}
.kind-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: #8ab4f8;
  box-shadow: 0 0 0 2.5px rgba(138, 180, 248, 0.16);
}
.kind-preset .kind-dot {
  background: #89d9a4;
  box-shadow: 0 0 0 2.5px rgba(137, 217, 164, 0.16);
}
.kind-custom .kind-dot {
  background: #9aa0be;
  box-shadow: 0 0 0 2.5px rgba(154, 160, 190, 0.14);
}
.slot-negative.kind-snippet .kind-dot {
  background: #f28b92;
  box-shadow: 0 0 0 2.5px rgba(242, 139, 146, 0.18);
}
.slot-character.kind-snippet .kind-dot {
  background: #ceb3ff;
  box-shadow: 0 0 0 2.5px rgba(206, 179, 255, 0.18);
}
.slot-characterNegative.kind-snippet .kind-dot {
  background: #f7c96d;
  box-shadow: 0 0 0 2.5px rgba(247, 201, 109, 0.18);
}
.blk-title {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  color: #f4f2e6;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 1px 4px;
  width: 112px;
  min-width: 52px;
  flex: 0 1 auto;
  outline: none;
  overflow: hidden;
  text-overflow: ellipsis;
}
.blk-title:hover {
  background: rgba(255, 255, 255, 0.05);
}
.blk-title:focus {
  background: rgba(11, 14, 28, 0.85);
  border-color: rgba(245, 243, 194, 0.42);
  color: #f5f3c2;
}
.blk-cat {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(138, 180, 248, 0.12);
  color: #b7d2fc;
  white-space: nowrap;
  flex: none;
}
.kind-preset .blk-cat {
  background: rgba(137, 217, 164, 0.12);
  color: #9fe3b7;
}
.slot-negative .blk-cat {
  background: rgba(242, 139, 146, 0.14);
  color: #f6b0b6;
}
.slot-character .blk-cat {
  background: rgba(206, 179, 255, 0.14);
  color: #dfd0ff;
}
.slot-characterNegative .blk-cat {
  background: rgba(247, 201, 109, 0.14);
  color: #f8dda1;
}
.muted-tag {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: #9da3bf;
  white-space: nowrap;
  flex: none;
}
.blk-tools {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
  opacity: 0.45;
  transition: opacity 0.14s ease;
}
.block:hover .blk-tools,
.block:focus-within .blk-tools,
.block.muted .blk-tools,
.block.has-weight .blk-tools {
  opacity: 1;
}
.weight-box {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  border-radius: 6px;
  padding: 0 1px;
}
.weight-box .icon-btn {
  width: 18px;
  height: 18px;
}
.weight-box .icon-btn svg {
  width: 11px;
  height: 11px;
}
.weight-val {
  border: 0;
  background: transparent;
  padding: 1px 4px;
  font-size: 10.5px;
  color: #969bb9;
  border-radius: 5px;
  font-variant-numeric: tabular-nums;
}
.weight-val.weighted {
  color: #151830;
  background: #f5f3c2;
  font-weight: 700;
}
.blk-note-row {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 2px 0 3px 16px;
  min-height: 19px;
  opacity: 0.92;
}
.blk-note-row.empty-note {
  opacity: 0.42;
  transition: opacity 0.14s ease;
}
.block:hover .blk-note-row.empty-note,
.block:focus-within .blk-note-row.empty-note {
  opacity: 0.88;
}
.blk-note-row svg {
  width: 11px;
  height: 11px;
  color: #8489aa;
}
.blk-note {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 0;
  border-bottom: 1px solid transparent;
  border-radius: 0;
  color: #b9bdd8;
  font: inherit;
  font-size: 11px;
  font-style: italic;
  padding: 0 2px 1px;
  outline: none;
}
.blk-note::placeholder {
  color: rgba(154, 160, 194, 0.52);
  font-style: normal;
}
.blk-note:focus {
  color: #f1f0e8;
  font-style: normal;
  border-bottom-color: rgba(245, 243, 194, 0.45);
}
.blk-text {
  width: 100%;
  display: block;
  background: transparent;
  color: #e9e8e0;
  border: 0;
  border-radius: 6px;
  padding: 3px 4px 2px 16px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  resize: none;
  overflow: hidden;
  outline: none;
  min-height: 26px;
}
.blk-text::placeholder {
  color: rgba(154, 160, 194, 0.42);
  font-family: inherit;
}
.blk-text:focus {
  color: #ffffff;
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
  margin: 6px 0 0 16px;
  padding-top: 6px;
  border-top: 1px dashed rgba(255, 255, 255, 0.08);
}
.swap-label {
  font-size: 10.5px;
  color: #8d93b2;
  margin-right: 2px;
}
.swap-pill {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #dde3f8;
}
.swap-pill:hover:not(:disabled) {
  background: rgba(245, 243, 194, 0.14);
  border-color: rgba(245, 243, 194, 0.45);
  color: #f5f3c2;
}
.save-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 6px 0 0 16px;
  padding-top: 6px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.save-input {
  flex: 1;
  min-width: 96px;
  background: rgba(11, 14, 28, 0.85);
  color: #f1f0e8;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  padding: 3px 7px;
  font: inherit;
  font-size: 11px;
  outline: none;
}
.save-input:focus {
  border-color: rgba(245, 243, 194, 0.55);
}
.foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 7px;
  padding: 0 2px;
}
.foot-hint {
  font-size: 10.5px;
  color: rgba(154, 160, 194, 0.6);
  margin-left: auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
  blockMode: boolean;
  swapOpenId: string | null;
  savingSnippetFor: string | null;
  imported: boolean;
  dirty: boolean;
  lastRenderSig: string;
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

function autoSizeTextarea(ta: HTMLTextAreaElement) {
  ta.style.height = "auto";
  const h = ta.scrollHeight;
  if (h > 0) ta.style.height = Math.min(220, Math.max(26, h)) + "px";
}

function renderSignature(state: SlotState, libCount: number): string {
  return JSON.stringify({
    m: state.blockMode,
    u: Boolean(state.undoBlocks),
    sw: state.swapOpenId,
    sv: state.savingSnippetFor,
    lc: libCount,
    b: state.blocks.map((x) => [
      x.id,
      x.kind,
      x.label,
      x.note ?? "",
      x.category ?? "",
      x.subgroup ?? "",
      x.snippetId ?? "",
      x.sourceText,
      x.weight,
      x.muted,
    ]),
  });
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
    if (JSON.stringify(snippets) === JSON.stringify(this.library)) return;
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
    if (slot.anchor.getAttribute(MASK_ATTR) !== "1") {
      slot.anchor.setAttribute(MASK_ATTR, "1");
    }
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

  flushPendingEdits() {
    const visible = listVisibleSlots();
    for (const v of visible) {
      const state = this.slots.get(v.key);
      if (!state || !state.dirty) continue;
      state.dirty = false;
      const text = composeBlocksText(state.blocks);
      this.suppressUntil = Date.now() + 500;
      writeSlotText(v, text);
      state.lastRenderSig = renderSignature(state, this.library.length);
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
        lastRenderSig: "",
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
    this.suppressUntil = Date.now() + 500;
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
        st.lastRenderSig = "";
      }
    }
    for (const v of visible) {
      const state = this.getOrCreateSlot(v.key);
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
    pill.innerHTML = `<span class="sync-dot"></span>${state.dirty ? "编辑中" : "已同步"}`;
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
    this.suppressUntil = Date.now() + 500;
    writeSlotText(slot, text);
    if (rerender) {
      this.renderSlot(slot, state, true);
    } else {
      state.lastRenderSig = renderSignature(state, this.library.length);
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

  private renderSlot(slot: VisibleSlot, state: SlotState, force = false) {
    if (!this.shouldShow(state)) {
      this.unmaskSlot(state);
      state.host?.remove();
      state.lastRenderSig = "";
      return;
    }

    const sig = renderSignature(state, this.library.length);
    if (
      !force &&
      state.lastRenderSig === sig &&
      state.host?.isConnected &&
      state.host.nextElementSibling === slot.anchor
    ) {
      // Zero DOM mutations when nothing changed -> eliminates periodic flicker & jitter
      if (state.blockMode) this.maskSlot(slot, state);
      else this.unmaskSlot(state);
      return;
    }

    const shadow = this.ensureHost(slot, state);
    if (!shadow) return;
    state.lastRenderSig = sig;
    const root = shadow.querySelector(".root") as HTMLDivElement;
    root.innerHTML = "";

    const activeCount = state.blocks.filter((b) => !b.muted).length;
    const target = targetForSlot(slot.key);

    if (!state.blockMode) {
      this.unmaskSlot(state);
      const ribbon = document.createElement("div");
      ribbon.className = "shell raw-ribbon";
      ribbon.setAttribute("aria-label", slot.title);

      const title = document.createElement("span");
      title.className = "title";
      title.innerHTML = `${ICONS.sparkles}<span>${slot.title}</span><span class="badge">${activeCount}/${state.blocks.length}</span>`;
      ribbon.append(title);

      const sp = document.createElement("span");
      sp.className = "spacer";
      ribbon.append(sp);

      const toBlocksBtn = document.createElement("button");
      toBlocksBtn.type = "button";
      toBlocksBtn.className = "accent";
      toBlocksBtn.innerHTML = `${ICONS.layers}<span>切换积木输入框</span>`;
      toBlocksBtn.addEventListener("click", () => {
        state.blocks = reconcileBlocks(
          readSlotText(slot),
          state.blocks,
          this.library,
          target,
        );
        state.blockMode = true;
        this.renderSlot(slot, state, true);
      });
      ribbon.append(toBlocksBtn);

      root.append(ribbon);
      return;
    }

    this.maskSlot(slot, state);

    const shell = document.createElement("div");
    shell.className = "shell";
    shell.setAttribute("aria-label", slot.title);

    // Slim topbar
    const topbar = document.createElement("div");
    topbar.className = "topbar";

    const title = document.createElement("span");
    title.className = "title";
    const countLabel =
      activeCount === state.blocks.length
        ? `${state.blocks.length}`
        : `${activeCount}/${state.blocks.length}`;
    title.innerHTML = `${ICONS.sparkles}<span>${slot.title}</span><span class="badge">${countLabel}</span>`;
    topbar.append(title);

    const syncPill = document.createElement("span");
    syncPill.className = "sync-pill" + (state.dirty ? " dirty" : "");
    syncPill.innerHTML = `<span class="sync-dot"></span>${state.dirty ? "编辑中" : "已同步"}`;
    topbar.append(syncPill);

    const sp = document.createElement("span");
    sp.className = "spacer";
    topbar.append(sp);

    if (state.undoBlocks) {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.innerHTML = `${ICONS.undo}<span>撤销</span>`;
      undoBtn.setAttribute("aria-label", "↩ 撤销");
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
    rawBtn.className = "pill-btn";
    rawBtn.innerHTML = `${ICONS.code}<span>原版框</span>`;
    rawBtn.setAttribute("aria-label", "原版框");
    rawBtn.title = "切回 NovelAI 原生纯文本输入框";
    rawBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      state.blockMode = false;
      this.renderSlot(slot, state, true);
    });
    topbar.append(rawBtn);
    shell.append(topbar);

    const list = document.createElement("div");
    list.className = "blocks";
    const textareas: HTMLTextAreaElement[] = [];

    state.blocks.forEach((block, idx) => {
      const wLabel = formatBlockWeightLabel(block.weight);
      const card = document.createElement("div");
      card.className =
        `block kind-${block.kind} slot-${target}` +
        (block.muted ? " muted" : "") +
        (wLabel ? " has-weight" : "");
      card.setAttribute("data-block-id", block.id);
      this.attachDragEvents(card, slot, state, block, idx);

      // Single-line stable header (never wraps/jumps while typing)
      const head = document.createElement("div");
      head.className = "blk-head";

      const handle = document.createElement("span");
      handle.className = "drag-handle";
      handle.innerHTML = ICONS.grip;
      handle.title = "拖拽上下调序";
      head.append(handle);

      const dot = document.createElement("span");
      dot.className = "kind-dot";
      head.append(dot);

      const titleInput = document.createElement("input");
      titleInput.type = "text";
      titleInput.className = "blk-title";
      titleInput.value = block.label;
      titleInput.placeholder = "块标题";
      titleInput.setAttribute("aria-label", "块标题 " + block.label);
      titleInput.title = "点击修改标题（仅本地展示）";
      titleInput.addEventListener("input", () => {
        state.blocks = updateBlockMeta(state.blocks, block.id, {
          label: titleInput.value,
        });
        state.lastRenderSig = renderSignature(state, this.library.length);
      });
      titleInput.addEventListener("blur", () => {
        if (!titleInput.value.trim()) titleInput.value = block.label;
      });
      head.append(titleInput);

      if (block.category) {
        const cat = document.createElement("span");
        cat.className = "blk-cat";
        cat.textContent = block.subgroup
          ? `${block.category} · ${block.subgroup}`
          : block.category;
        head.append(cat);
      }

      if (block.muted) {
        const mt = document.createElement("span");
        mt.className = "muted-tag";
        mt.textContent = "已静音";
        head.append(mt);
      }

      const hsp = document.createElement("span");
      hsp.className = "spacer";
      head.append(hsp);

      // Progressive-disclosure tools
      const tools = document.createElement("div");
      tools.className = "blk-tools";

      const wBox = document.createElement("span");
      wBox.className = "weight-box";
      const wMinus = document.createElement("button");
      wMinus.type = "button";
      wMinus.className = "icon-btn";
      wMinus.innerHTML = ICONS.minus;
      wMinus.setAttribute("aria-label", "降低块权重 " + block.label);
      wMinus.title = "降低权重 (-0.1)";
      wMinus.addEventListener("click", () => {
        this.flushPendingEdits();
        void this.commitBlocks(
          slot,
          state,
          stepBlockWeight(state.blocks, block.id, -0.1),
        );
      });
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
      wPlus.innerHTML = ICONS.plus;
      wPlus.setAttribute("aria-label", "增加块权重 " + block.label);
      wPlus.title = "增加权重 (+0.1)";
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

      const candidates = replacementCandidates(block, this.library, target);
      if (candidates.length > 0) {
        const swapBtn = document.createElement("button");
        swapBtn.type = "button";
        swapBtn.className =
          "icon-btn" + (state.swapOpenId === block.id ? " active" : "");
        swapBtn.innerHTML = ICONS.swap;
        swapBtn.setAttribute("aria-label", "替换词块 " + block.label);
        swapBtn.title = "同组一键替换词块";
        swapBtn.addEventListener("click", () => {
          state.swapOpenId = state.swapOpenId === block.id ? null : block.id;
          this.renderSlot(slot, state, true);
        });
        tools.append(swapBtn);
      }

      if (block.kind === "custom") {
        const saveIconBtn = document.createElement("button");
        saveIconBtn.type = "button";
        saveIconBtn.className =
          "icon-btn" + (state.savingSnippetFor === block.id ? " active" : "");
        saveIconBtn.innerHTML = ICONS.bookmark;
        saveIconBtn.setAttribute("aria-label", "存为词块 " + block.label);
        saveIconBtn.title = "将此自由块存进词块库";
        saveIconBtn.addEventListener("click", () => {
          state.savingSnippetFor =
            state.savingSnippetFor === block.id ? null : block.id;
          this.renderSlot(slot, state, true);
        });
        tools.append(saveIconBtn);
      }

      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = "icon-btn" + (block.muted ? " active" : "");
      muteBtn.innerHTML = block.muted ? ICONS.eyeOff : ICONS.eye;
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

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "icon-btn del";
      delBtn.innerHTML = ICONS.x;
      delBtn.setAttribute("aria-label", "删除 " + block.label);
      delBtn.title = "整块删除（可撤销）";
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

      // Subtle inline note row (local-only annotation, never sent to AI)
      const noteRow = document.createElement("div");
      noteRow.className =
        "blk-note-row" + (block.note?.trim() ? "" : " empty-note");
      noteRow.innerHTML = ICONS.note;
      const noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.className = "blk-note";
      noteInput.value = block.note ?? "";
      noteInput.placeholder = "添加注释…";
      noteInput.setAttribute("aria-label", "块注释 " + block.label);
      noteInput.title = "仅本地备注说明，绝不会写入发给 NovelAI 的提示词";
      noteInput.addEventListener("input", () => {
        state.blocks = updateBlockMeta(state.blocks, block.id, {
          note: noteInput.value,
        });
        noteRow.className =
          "blk-note-row" + (noteInput.value.trim() ? "" : " empty-note");
        state.lastRenderSig = renderSignature(state, this.library.length);
      });
      noteRow.append(noteInput);
      card.append(noteRow);

      // Seamless borderless prompt textarea inside the card
      const ta = document.createElement("textarea");
      ta.className = "blk-text";
      ta.rows = 1;
      ta.value = block.sourceText;
      ta.placeholder = "输入此块的英文提示词…";
      ta.setAttribute("aria-label", "块内容 " + block.label);
      ta.addEventListener("input", () => {
        state.blocks = updateBlockText(state.blocks, block.id, ta.value);
        state.dirty = true;
        autoSizeTextarea(ta);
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
      textareas.push(ta);

      if (state.swapOpenId === block.id && candidates.length > 0) {
        const drawer = document.createElement("div");
        drawer.className = "swap-drawer";
        const lbl = document.createElement("span");
        lbl.className = "swap-label";
        lbl.textContent = block.category ? "同组替换" : "替换为";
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

      if (block.kind === "custom" && state.savingSnippetFor === block.id) {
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
              this.renderSlot(slot, state, true);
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

      list.append(card);
    });

    shell.append(list);

    const foot = document.createElement("div");
    foot.className = "foot";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "pill-btn";
    addBtn.innerHTML = `${ICONS.plus}<span>添加新块</span>`;
    addBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      const created = makeBlock({
        kind: "custom",
        label: "新词块",
        sourceText: "",
      });
      state.blocks = [...state.blocks, created];
      state.imported = true;
      this.renderSlot(slot, state, true);
      const newTa = state.shadow?.querySelector(
        `[data-block-id="${created.id}"] textarea`,
      ) as HTMLTextAreaElement | null;
      newTa?.focus();
    });
    foot.append(addBtn);

    const hint = document.createElement("span");
    hint.className = "foot-hint";
    hint.textContent = "标题与注释仅本地展示，不发给 AI";
    foot.append(hint);
    shell.append(foot);

    root.append(shell);
    for (const ta of textareas) autoSizeTextarea(ta);
  }
}
