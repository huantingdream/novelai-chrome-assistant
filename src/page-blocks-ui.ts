import {
  highlightInSlot,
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
  renderBlockText,
  replaceBlockWithSnippet,
  replacementCandidates,
  resetBlockWeight,
  stepBlockWeight,
  targetForSlot,
  toggleMuteBlock,
  updateBlockText,
  type BlockSpec,
  type LibrarySnippet,
  type PromptBlock,
  type SlotKey,
} from "./page-blocks.ts";
import type { SnippetTarget } from "./model.ts";

const HOST_ATTR = "data-nai-blocks-slot";

const SHADOW_CSS = `
:host {
  all: initial;
  display: block;
  margin: 0 0 6px 0;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
  font-size: 12px;
  line-height: 1.4;
  color: #f1f0e8;
}
*, *::before, *::after {
  box-sizing: border-box;
}
.bar {
  background: rgba(20, 24, 48, 0.94);
  border: 1px solid rgba(245, 243, 194, 0.16);
  border-radius: 10px;
  padding: 6px 8px;
  box-shadow: 0 4px 16px rgba(6, 8, 22, 0.35);
}
.bar.collapsed {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
}
.bar.collapsed:hover {
  border-color: rgba(245, 243, 194, 0.35);
  background: rgba(28, 34, 66, 0.98);
}
.head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}
.head-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  color: #f5f3c2;
  letter-spacing: 0.01em;
}
.count-badge {
  background: rgba(245, 243, 194, 0.14);
  color: #f5f3c2;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.spacer {
  flex: 1;
}
button {
  font: inherit;
  cursor: pointer;
  border: 1px solid rgba(245, 243, 194, 0.16);
  background: rgba(34, 40, 74, 0.85);
  color: #e6e5dc;
  border-radius: 7px;
  padding: 2px 7px;
  font-size: 11px;
  line-height: 1.5;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: background 0.12s ease, border-color 0.12s ease, opacity 0.12s ease;
}
button:hover:not(:disabled) {
  background: rgba(48, 56, 100, 0.95);
  border-color: rgba(245, 243, 194, 0.34);
}
button:disabled {
  opacity: 0.38;
  cursor: default;
}
button.ghost {
  background: transparent;
  border-color: transparent;
  color: #a8acc8;
  padding: 2px 5px;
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
button.danger:hover:not(:disabled) {
  background: rgba(242, 139, 146, 0.2);
  border-color: rgba(242, 139, 146, 0.55);
  color: #f28b92;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 4px 2px 7px;
  border-radius: 999px;
  background: rgba(30, 36, 68, 0.92);
  border: 1px solid rgba(245, 243, 194, 0.2);
  user-select: none;
  transition: border-color 0.12s ease, background 0.12s ease, opacity 0.12s ease, transform 0.1s ease;
}
.chip[draggable="true"] {
  cursor: grab;
}
.chip.dragging {
  opacity: 0.45;
  transform: scale(0.97);
}
.chip.drag-over {
  border-color: #f5f3c2;
  box-shadow: 0 0 0 2px rgba(245, 243, 194, 0.28);
}
.chip.kind-snippet {
  border-color: rgba(168, 199, 250, 0.42);
  background: rgba(28, 42, 78, 0.92);
}
.chip.kind-preset {
  border-color: rgba(137, 217, 164, 0.42);
  background: rgba(22, 46, 44, 0.92);
}
.chip.kind-custom {
  border-color: rgba(185, 190, 218, 0.26);
  background: rgba(30, 33, 56, 0.85);
}
.chip.slot-negative.kind-snippet {
  border-color: rgba(242, 139, 146, 0.45);
  background: rgba(58, 25, 36, 0.9);
}
.chip.slot-character.kind-snippet {
  border-color: rgba(206, 179, 255, 0.45);
  background: rgba(44, 32, 74, 0.9);
}
.chip.slot-characterNegative.kind-snippet {
  border-color: rgba(247, 201, 109, 0.45);
  background: rgba(56, 42, 22, 0.9);
}
.chip.selected {
  border-color: #f5f3c2 !important;
  box-shadow: 0 0 0 1px rgba(245, 243, 194, 0.35);
}
.chip.muted {
  opacity: 0.52;
  border-style: dashed;
}
.chip.muted .chip-label {
  text-decoration: line-through;
}
.chip-main {
  border: 0;
  background: transparent;
  padding: 1px 2px;
  color: inherit;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 220px;
}
.chip-main:hover:not(:disabled) {
  background: transparent;
  border-color: transparent;
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: #a8c7fa;
}
.kind-preset .dot { background: #89d9a4; }
.kind-custom .dot { background: #9da3bf; }
.slot-negative.kind-snippet .dot { background: #f28b92; }
.slot-character.kind-snippet .dot { background: #ceb3ff; }
.slot-characterNegative.kind-snippet .dot { background: #f7c96d; }
.chip-label {
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.chip-w {
  font-size: 10px;
  font-weight: 700;
  color: #151830;
  background: #f5f3c2;
  padding: 0 4px;
  border-radius: 999px;
  flex: none;
  font-variant-numeric: tabular-nums;
}
.chip-btn {
  border: 0;
  background: transparent;
  color: #a8acc8;
  padding: 1px 4px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.2;
}
.chip-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}
.chip-btn.del:hover:not(:disabled) {
  background: rgba(242, 139, 146, 0.24);
  color: #f28b92;
}
.inspector {
  margin-top: 7px;
  padding: 8px;
  border-radius: 9px;
  background: rgba(13, 16, 34, 0.95);
  border: 1px solid rgba(245, 243, 194, 0.22);
}
.ins-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 6px;
}
.ins-row:last-child {
  margin-bottom: 0;
}
.ins-title {
  font-weight: 600;
  color: #f5f3c2;
  font-size: 12px;
}
.ins-tag {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(245, 243, 194, 0.12);
  color: #d6d5cc;
}
.ins-textarea, .ins-input {
  width: 100%;
  background: #0d1022;
  color: #f1f0e8;
  border: 1px solid rgba(245, 243, 194, 0.18);
  border-radius: 7px;
  padding: 5px 7px;
  font: inherit;
  font-size: 11.5px;
  resize: vertical;
  outline: none;
}
.ins-textarea:focus, .ins-input:focus {
  border-color: #f5f3c2;
}
.swap-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin: 6px 0;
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
  background: rgba(42, 50, 92, 0.8);
  border: 1px solid rgba(168, 199, 250, 0.26);
  color: #dce6ff;
}
.swap-pill:hover:not(:disabled) {
  background: rgba(64, 76, 134, 0.95);
  border-color: #f5f3c2;
  color: #f5f3c2;
}
.save-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid rgba(245, 243, 194, 0.12);
}
.save-inline input {
  flex: 1;
  min-width: 100px;
}
.cards {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.card {
  padding: 7px 8px;
  border-radius: 9px;
  background: rgba(13, 16, 34, 0.88);
  border: 1px solid rgba(245, 243, 194, 0.16);
}
.card.muted {
  opacity: 0.56;
  border-style: dashed;
}
.card.drag-over {
  border-color: #f5f3c2;
  box-shadow: 0 0 0 2px rgba(245, 243, 194, 0.24);
}
.card-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 5px;
}
.card-drag {
  cursor: grab;
  color: #8f93b0;
  padding: 0 3px;
  font-size: 12px;
  user-select: none;
}
.card-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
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
  selectedId: string | null;
  expanded: boolean;
  collapsed: boolean;
  savingSnippetFor: string | null;
  imported: boolean;
  host?: HTMLDivElement;
  shadow?: ShadowRoot;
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

  reset() {
    for (const s of this.slots.values()) {
      s.host?.remove();
    }
    this.slots.clear();
    this.library = [];
  }

  private getOrCreateSlot(key: SlotKey): SlotState {
    let s = this.slots.get(key);
    if (!s) {
      s = {
        blocks: [],
        selectedId: null,
        expanded: false,
        collapsed: false,
        savingSnippetFor: null,
        imported: false,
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
    // Reconcile against live editor text immediately so partial preset applies
    // preserve any untouched draft lines alongside the newly named blocks.
    const liveSlot = listVisibleSlots().find((v) => v.key === key);
    state.blocks = liveSlot
      ? reconcileBlocks(readSlotText(liveSlot), merged, this.library, target)
      : merged;
    state.imported = true;
    state.collapsed = false;
    state.selectedId = null;
    this.suppressUntil = Date.now() + 450;
    this.renderAll();
  }

  syncAllFromDom() {
    if (Date.now() < this.suppressUntil) return;
    const visible = listVisibleSlots();
    const visibleKeys = new Set(visible.map((v) => v.key));
    for (const [k, st] of this.slots.entries()) {
      if (!visibleKeys.has(k) && st.host?.isConnected) {
        st.host.remove();
      }
    }
    for (const v of visible) {
      const state = this.getOrCreateSlot(v.key);
      const liveText = readSlotText(v);
      const next = reconcileBlocks(
        liveText,
        state.blocks,
        this.library,
        targetForSlot(v.key),
      );
      if (JSON.stringify(next) !== JSON.stringify(state.blocks)) {
        state.blocks = next;
        if (state.selectedId && !next.some((b) => b.id === state.selectedId)) {
          state.selectedId = null;
        }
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
    if (state.imported || state.expanded) return true;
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

  private async commitBlocks(
    slot: VisibleSlot,
    state: SlotState,
    nextBlocks: PromptBlock[],
    recordUndo = true,
  ) {
    if (recordUndo) {
      state.undoBlocks = state.blocks.map((b) => ({ ...b }));
    }
    await this.callbacks.onBeforeWrite().catch(() => {});
    state.blocks = nextBlocks;
    state.imported = nextBlocks.length > 0;
    const text = composeBlocksText(nextBlocks);
    this.suppressUntil = Date.now() + 450;
    writeSlotText(slot, text);
    this.renderSlot(slot, state);
  }

  private renderSlot(slot: VisibleSlot, state: SlotState) {
    if (!this.shouldShow(state)) {
      state.host?.remove();
      return;
    }
    const shadow = this.ensureHost(slot, state);
    if (!shadow) return;
    const root = shadow.querySelector(".root") as HTMLDivElement;
    root.innerHTML = "";

    const activeCount = state.blocks.filter((b) => !b.muted).length;
    const target = targetForSlot(slot.key);

    if (state.collapsed) {
      const pill = document.createElement("div");
      pill.className = "bar collapsed";
      pill.setAttribute("role", "button");
      pill.setAttribute("aria-label", `展开${slot.title}`);
      pill.innerHTML = `<span class="head-title">✦ ${slot.title}</span><span class="count-badge">${activeCount}/${state.blocks.length}</span>`;
      pill.addEventListener("click", () => {
        state.collapsed = false;
        this.renderSlot(slot, state);
      });
      root.append(pill);
      return;
    }

    const bar = document.createElement("div");
    bar.className = "bar";
    bar.setAttribute("aria-label", slot.title);

    // Header row
    const head = document.createElement("div");
    head.className = "head";

    const title = document.createElement("span");
    title.className = "head-title";
    title.textContent = `✦ ${slot.title}`;
    const badge = document.createElement("span");
    badge.className = "count-badge";
    badge.textContent =
      activeCount === state.blocks.length
        ? `${state.blocks.length} 块`
        : `${activeCount}/${state.blocks.length} 启用`;
    title.append(badge);
    head.append(title);

    const spacer = document.createElement("span");
    spacer.className = "spacer";
    head.append(spacer);

    if (state.undoBlocks) {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "ghost";
      undoBtn.textContent = "↩ 撤销";
      undoBtn.title = "恢复上一步积木块变更";
      undoBtn.addEventListener("click", () => {
        const prev = state.undoBlocks;
        state.undoBlocks = undefined;
        if (prev) void this.commitBlocks(slot, state, prev, false);
      });
      head.append(undoBtn);
    }

    const modeBtn = document.createElement("button");
    modeBtn.type = "button";
    modeBtn.className = "ghost";
    modeBtn.textContent = state.expanded ? "紧凑条" : "展开编辑";
    modeBtn.title = state.expanded
      ? "切换回单行紧凑积木条"
      : "展开为块级卡片编辑器";
    modeBtn.addEventListener("click", () => {
      state.expanded = !state.expanded;
      state.selectedId = null;
      this.renderSlot(slot, state);
    });
    head.append(modeBtn);

    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "ghost";
    collapseBtn.textContent = "收起";
    collapseBtn.addEventListener("click", () => {
      state.collapsed = true;
      state.selectedId = null;
      this.renderSlot(slot, state);
    });
    head.append(collapseBtn);
    bar.append(head);

    if (state.expanded) {
      this.renderCardEditor(bar, slot, state, target);
    } else {
      this.renderCompactChips(bar, slot, state, target);
    }

    root.append(bar);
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

  private renderCompactChips(
    bar: HTMLElement,
    slot: VisibleSlot,
    state: SlotState,
    target: SnippetTarget,
  ) {
    const chips = document.createElement("div");
    chips.className = "chips";

    state.blocks.forEach((block, idx) => {
      const chip = document.createElement("div");
      chip.className =
        `chip kind-${block.kind} slot-${target}` +
        (block.muted ? " muted" : "") +
        (state.selectedId === block.id ? " selected" : "");
      chip.title = [
        block.category
          ? block.subgroup
            ? `${block.category} / ${block.subgroup}`
            : block.category
          : block.kind === "custom"
            ? "手写自由词"
            : "预设片段",
        renderBlockText(block) || `（已静音）${block.sourceText}`,
      ].join("\n");
      this.attachDragEvents(chip, slot, state, block, idx);

      const main = document.createElement("button");
      main.type = "button";
      main.className = "chip-main";
      main.setAttribute("aria-label", `词块 ${block.label}`);
      main.addEventListener("click", () => {
        state.selectedId = state.selectedId === block.id ? null : block.id;
        state.savingSnippetFor = null;
        this.renderSlot(slot, state);
      });

      const dot = document.createElement("span");
      dot.className = "dot";
      main.append(dot);

      const lbl = document.createElement("span");
      lbl.className = "chip-label";
      lbl.textContent =
        block.kind === "custom"
          ? block.sourceText.length > 16
            ? block.sourceText.slice(0, 16) + "…"
            : block.sourceText
          : block.label;
      main.append(lbl);

      const wLabel = formatBlockWeightLabel(block.weight);
      if (wLabel) {
        const wb = document.createElement("span");
        wb.className = "chip-w";
        wb.textContent = wLabel;
        main.append(wb);
      }
      chip.append(main);

      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = "chip-btn";
      muteBtn.textContent = block.muted ? "○" : "●";
      muteBtn.setAttribute(
        "aria-label",
        (block.muted ? "启用 " : "静音 ") + block.label,
      );
      muteBtn.title = block.muted ? "重新启用此块" : "临时静音（暂不写入）";
      muteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.commitBlocks(
          slot,
          state,
          toggleMuteBlock(state.blocks, block.id),
        );
      });
      chip.append(muteBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "chip-btn del";
      delBtn.textContent = "×";
      delBtn.setAttribute("aria-label", "删除 " + block.label);
      delBtn.title = "从提示词中整块删除";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (state.selectedId === block.id) state.selectedId = null;
        void this.commitBlocks(
          slot,
          state,
          removeBlock(state.blocks, block.id),
        );
      });
      chip.append(delBtn);

      chips.append(chip);
    });

    bar.append(chips);

    // Inline Inspector for selected chip
    if (state.selectedId) {
      const selectedIdx = state.blocks.findIndex(
        (b) => b.id === state.selectedId,
      );
      const selected = state.blocks[selectedIdx];
      if (selected) {
        bar.append(
          this.buildInspector(slot, state, selected, selectedIdx, target),
        );
      }
    }
  }

  private buildInspector(
    slot: VisibleSlot,
    state: SlotState,
    block: PromptBlock,
    idx: number,
    target: SnippetTarget,
  ): HTMLElement {
    const box = document.createElement("div");
    box.className = "inspector";

    const row1 = document.createElement("div");
    row1.className = "ins-row";

    const title = document.createElement("span");
    title.className = "ins-title";
    title.textContent = block.label;
    row1.append(title);

    if (block.category) {
      const tag = document.createElement("span");
      tag.className = "ins-tag";
      tag.textContent = block.subgroup
        ? `${block.category} / ${block.subgroup}`
        : block.category;
      row1.append(tag);
    }

    const sp = document.createElement("span");
    sp.className = "spacer";
    row1.append(sp);

    // Move left / right
    const leftBtn = document.createElement("button");
    leftBtn.type = "button";
    leftBtn.textContent = "◀";
    leftBtn.disabled = idx === 0;
    leftBtn.setAttribute("aria-label", "前移 " + block.label);
    leftBtn.addEventListener("click", () => {
      void this.commitBlocks(
        slot,
        state,
        moveBlock(state.blocks, block.id, idx - 1),
      );
    });
    const rightBtn = document.createElement("button");
    rightBtn.type = "button";
    rightBtn.textContent = "▶";
    rightBtn.disabled = idx === state.blocks.length - 1;
    rightBtn.setAttribute("aria-label", "后移 " + block.label);
    rightBtn.addEventListener("click", () => {
      void this.commitBlocks(
        slot,
        state,
        moveBlock(state.blocks, block.id, idx + 1),
      );
    });
    row1.append(leftBtn, rightBtn);

    // Weight stepper
    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.textContent = "−";
    minusBtn.setAttribute("aria-label", "降低块权重 " + block.label);
    minusBtn.addEventListener("click", () => {
      void this.commitBlocks(
        slot,
        state,
        stepBlockWeight(state.blocks, block.id, -0.1),
      );
    });
    const wBtn = document.createElement("button");
    wBtn.type = "button";
    wBtn.textContent = formatBlockWeightLabel(block.weight) || "1.0x";
    wBtn.title = "点击重置权重为 1.0";
    wBtn.addEventListener("click", () => {
      void this.commitBlocks(
        slot,
        state,
        resetBlockWeight(state.blocks, block.id),
      );
    });
    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.textContent = "+";
    plusBtn.setAttribute("aria-label", "增加块权重 " + block.label);
    plusBtn.addEventListener("click", () => {
      void this.commitBlocks(
        slot,
        state,
        stepBlockWeight(state.blocks, block.id, 0.1),
      );
    });
    row1.append(minusBtn, wBtn, plusBtn);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ghost";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => {
      state.selectedId = null;
      this.renderSlot(slot, state);
    });
    row1.append(closeBtn);
    box.append(row1);

    // Same-category / subgroup quick replacement pills
    const candidates = replacementCandidates(block, this.library, target);
    if (candidates.length > 0) {
      const swap = document.createElement("div");
      swap.className = "swap-row";
      const lbl = document.createElement("span");
      lbl.className = "swap-label";
      lbl.textContent = block.category ? `同组替换：` : "替换为词块：";
      swap.append(lbl);
      for (const cand of candidates.slice(0, 10)) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "swap-pill";
        pill.textContent = cand.name;
        pill.title = cand.content;
        pill.setAttribute("aria-label", "替换为 " + cand.name);
        pill.addEventListener("click", () => {
          void this.commitBlocks(
            slot,
            state,
            replaceBlockWithSnippet(state.blocks, block.id, cand),
          );
        });
        swap.append(pill);
      }
      box.append(swap);
    }

    // Inline textarea editor
    const ta = document.createElement("textarea");
    ta.className = "ins-textarea";
    ta.rows = 2;
    ta.value = block.sourceText;
    ta.setAttribute("aria-label", "编辑块内容 " + block.label);
    box.append(ta);

    const actions = document.createElement("div");
    actions.className = "ins-row";
    actions.style.marginTop = "6px";

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "accent";
    applyBtn.textContent = "应用修改";
    applyBtn.addEventListener("click", () => {
      const nextText = ta.value.trim();
      if (!nextText) {
        void this.commitBlocks(
          slot,
          state,
          removeBlock(state.blocks, block.id),
        );
        return;
      }
      void this.commitBlocks(
        slot,
        state,
        updateBlockText(state.blocks, block.id, nextText),
      );
    });
    actions.append(applyBtn);

    const locateBtn = document.createElement("button");
    locateBtn.type = "button";
    locateBtn.textContent = "框内定位";
    locateBtn.disabled = block.muted;
    locateBtn.addEventListener("click", () => {
      const rendered = renderBlockText(block);
      if (!highlightInSlot(slot, rendered)) {
        highlightInSlot(slot, block.sourceText);
      }
    });
    actions.append(locateBtn);

    if (block.kind === "custom") {
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.textContent = "＋ 存为词块";
      saveBtn.addEventListener("click", () => {
        state.savingSnippetFor =
          state.savingSnippetFor === block.id ? null : block.id;
        this.renderSlot(slot, state);
      });
      actions.append(saveBtn);
    }

    const sp2 = document.createElement("span");
    sp2.className = "spacer";
    actions.append(sp2);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "danger";
    delBtn.textContent = "删除整块";
    delBtn.addEventListener("click", () => {
      state.selectedId = null;
      void this.commitBlocks(slot, state, removeBlock(state.blocks, block.id));
    });
    actions.append(delBtn);
    box.append(actions);

    if (state.savingSnippetFor === block.id) {
      const form = document.createElement("div");
      form.className = "save-inline";
      const nameInput = document.createElement("input");
      nameInput.className = "ins-input";
      nameInput.placeholder = "词块名称（如 银发）";
      nameInput.value =
        block.sourceText.split(",")[0]?.trim().slice(0, 24) || "";
      const catInput = document.createElement("input");
      catInput.className = "ins-input";
      catInput.placeholder = "所属大标签（如 画风/主体）";
      catInput.value =
        target === "negative"
          ? "负面词"
          : target === "character"
            ? "人物词"
            : target === "characterNegative"
              ? "人物负面"
              : "主体";
      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "accent";
      confirmBtn.textContent = "保存";
      confirmBtn.addEventListener("click", () => {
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
      form.append(nameInput, catInput, confirmBtn);
      box.append(form);
    }

    return box;
  }

  private renderCardEditor(
    bar: HTMLElement,
    slot: VisibleSlot,
    state: SlotState,
    target: SnippetTarget,
  ) {
    const cards = document.createElement("div");
    cards.className = "cards";

    state.blocks.forEach((block, idx) => {
      const card = document.createElement("div");
      card.className = "card" + (block.muted ? " muted" : "");
      this.attachDragEvents(card, slot, state, block, idx);

      const head = document.createElement("div");
      head.className = "card-head";

      const handle = document.createElement("span");
      handle.className = "card-drag";
      handle.textContent = "⋮⋮";
      handle.title = "拖拽排序";
      head.append(handle);

      const title = document.createElement("span");
      title.className = "ins-title";
      title.textContent = block.label;
      head.append(title);

      if (block.category) {
        const tag = document.createElement("span");
        tag.className = "ins-tag";
        tag.textContent = block.subgroup
          ? `${block.category} / ${block.subgroup}`
          : block.category;
        head.append(tag);
      }

      const sp = document.createElement("span");
      sp.className = "spacer";
      head.append(sp);

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.textContent = "↑";
      upBtn.disabled = idx === 0;
      upBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          moveBlock(state.blocks, block.id, idx - 1),
        );
      });
      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.textContent = "↓";
      downBtn.disabled = idx === state.blocks.length - 1;
      downBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          moveBlock(state.blocks, block.id, idx + 1),
        );
      });
      const minusBtn = document.createElement("button");
      minusBtn.type = "button";
      minusBtn.textContent = "−";
      minusBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          stepBlockWeight(state.blocks, block.id, -0.1),
        );
      });
      const wBtn = document.createElement("button");
      wBtn.type = "button";
      wBtn.textContent = formatBlockWeightLabel(block.weight) || "1.0x";
      wBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          resetBlockWeight(state.blocks, block.id),
        );
      });
      const plusBtn = document.createElement("button");
      plusBtn.type = "button";
      plusBtn.textContent = "+";
      plusBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          stepBlockWeight(state.blocks, block.id, 0.1),
        );
      });
      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.textContent = block.muted ? "启用" : "静音";
      muteBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          toggleMuteBlock(state.blocks, block.id),
        );
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "danger";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => {
        void this.commitBlocks(
          slot,
          state,
          removeBlock(state.blocks, block.id),
        );
      });

      head.append(upBtn, downBtn, minusBtn, wBtn, plusBtn, muteBtn, delBtn);
      card.append(head);

      const ta = document.createElement("textarea");
      ta.className = "ins-textarea";
      ta.rows = 2;
      ta.value = block.sourceText;
      ta.addEventListener("change", () => {
        const nextText = ta.value.trim();
        if (!nextText) {
          void this.commitBlocks(
            slot,
            state,
            removeBlock(state.blocks, block.id),
          );
          return;
        }
        void this.commitBlocks(
          slot,
          state,
          updateBlockText(state.blocks, block.id, nextText),
        );
      });
      card.append(ta);

      cards.append(card);
    });

    bar.append(cards);

    const foot = document.createElement("div");
    foot.className = "card-foot";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.textContent = "＋ 新增自由块";
    addBtn.addEventListener("click", () => {
      const created = makeBlock({
        kind: "custom",
        label: "自由词",
        sourceText: "new tag",
      });
      void this.commitBlocks(slot, state, [...state.blocks, created]);
    });
    foot.append(addBtn);
    bar.append(foot);
  }
}
