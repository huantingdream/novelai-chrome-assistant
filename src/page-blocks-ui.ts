import {
  listVisibleSlots,
  readSlotText,
  writeSlotText,
  type VisibleSlot,
} from "./dom.ts";
import {
  composeBlocksText,
  makeBlock,
  mergeImportedBlocks,
  removeBlock,
  targetForSlot,
  updateBlockMeta,
  updateBlockText,
  type BlockSpec,
  type PromptBlock,
  type SlotKey,
} from "./page-blocks.ts";

const HOST_ATTR = "data-nai-blocks-slot";
const MASK_ATTR = "data-nai-raw-masked";
const MASK_STYLE_ID = "nai-assistant-raw-mask-style";

// Keep masked native ProseMirror off-screen with real box dimensions so
// NovelAI's ProseMirror & execCommand writes stay healthy with zero layout shift.
const MASK_CSS = `
[${MASK_ATTR}="1"] {
  position: fixed !important;
  left: -10000px !important;
  top: 0 !important;
  width: 360px !important;
  height: 80px !important;
  opacity: 0 !important;
  pointer-events: none !important;
  margin: 0 !important;
  overflow: hidden !important;
}
`;

const SVG_ATTRS =
  'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICONS = {
  copy: `<svg ${SVG_ATTRS}><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  check: `<svg ${SVG_ATTRS}><path d="M20 6 9 17l-5-5"/></svg>`,
  x: `<svg ${SVG_ATTRS}><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
  plus: `<svg ${SVG_ATTRS}><path d="M12 5v14"/><path d="M5 12h14"/></svg>`,
};

// Soft distinct accent borders per card so adjacent blocks are effortlessly distinguishable
const CARD_TONES = ["amber", "coral", "sky", "violet", "mint"] as const;

const SHADOW_CSS = `
:host {
  all: initial;
  display: block;
  width: 100%;
  margin: 0 0 8px 0;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans SC", "Segoe UI", system-ui, sans-serif;
  font-size: 13.5px;
  line-height: 1.55;
  color: #f3f2ec;
  -webkit-font-smoothing: antialiased;
}
*, *::before, *::after {
  box-sizing: border-box;
}
svg {
  width: 14px;
  height: 14px;
  display: block;
  flex: none;
}
::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: rgba(245, 243, 194, 0.2);
  border-radius: 999px;
}
::-webkit-scrollbar-thumb:hover {
  background: rgba(245, 243, 194, 0.38);
}
* {
  scrollbar-width: thin;
  scrollbar-color: rgba(245, 243, 194, 0.2) transparent;
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* Clean minimalist card matching the sketch: title top-left, copy & X top-right, prompt content below */
.card {
  border-radius: 11px;
  background: rgba(24, 28, 52, 0.9);
  border: 1.5px solid rgba(245, 243, 194, 0.22);
  padding: 9px 11px 10px;
  transition: border-color 0.14s ease, background 0.14s ease;
}
.card.tone-amber {
  border-color: rgba(246, 186, 102, 0.52);
  background: rgba(34, 30, 44, 0.88);
}
.card.tone-coral {
  border-color: rgba(242, 130, 140, 0.52);
  background: rgba(37, 27, 46, 0.88);
}
.card.tone-sky {
  border-color: rgba(136, 184, 248, 0.52);
  background: rgba(24, 31, 54, 0.88);
}
.card.tone-violet {
  border-color: rgba(196, 162, 250, 0.5);
  background: rgba(31, 27, 54, 0.88);
}
.card.tone-mint {
  border-color: rgba(132, 214, 164, 0.48);
  background: rgba(23, 35, 48, 0.88);
}
.card:focus-within {
  background: rgba(26, 30, 56, 0.98);
  border-color: rgba(245, 243, 194, 0.72);
}

.card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}
.card-title {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  color: #f7f5ec;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  padding: 2px 4px;
  margin-left: -4px;
  outline: none;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card.tone-amber .card-title { color: #ffd99a; }
.card.tone-coral .card-title { color: #ffb3ba; }
.card.tone-sky .card-title { color: #bdd8ff; }
.card.tone-violet .card-title { color: #dec9ff; }
.card.tone-mint .card-title { color: #aee9c5; }
.card-title:hover {
  background: rgba(255, 255, 255, 0.06);
}
.card-title:focus {
  background: rgba(10, 12, 24, 0.75);
  border-color: rgba(245, 243, 194, 0.42);
  color: #ffffff;
}

.card-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

button {
  font: inherit;
  cursor: pointer;
  border: 0;
  background: transparent;
  color: rgba(220, 224, 244, 0.65);
  border-radius: 7px;
  padding: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}
button:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
button.del:hover {
  background: rgba(242, 130, 140, 0.22);
  color: #ff9aa2;
}
button.copied {
  color: #89d9a4;
}

.card-text {
  width: 100%;
  display: block;
  background: transparent;
  color: #efeee8;
  border: 0;
  padding: 2px 0 0;
  font: inherit;
  font-size: 13.5px;
  line-height: 1.6;
  resize: none;
  overflow-y: auto;
  outline: none;
  min-height: 28px;
}
.card-text::placeholder {
  color: rgba(176, 182, 212, 0.42);
}
.card-text:focus {
  color: #ffffff;
}

.foot {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 2px 0;
}
.foot-btn {
  font-size: 12px;
  padding: 4px 8px;
  color: rgba(212, 216, 238, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.035);
}
.foot-btn:hover {
  color: #f5f3c2;
  border-color: rgba(245, 243, 194, 0.28);
  background: rgba(245, 243, 194, 0.09);
}
.foot-btn svg {
  width: 12px;
  height: 12px;
}
.spacer {
  flex: 1;
}

.raw-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-bottom: 4px;
}
`;

export interface PageBlocksCallbacks {
  onBeforeWrite: () => Promise<void>;
  onNotice: (text: string) => void;
}

interface SlotState {
  blocks: PromptBlock[];
  blockMode: boolean;
  dirty: boolean;
  // Track which blocks were manually titled by the user so editing content
  // only auto-switches imported titles to "自定义" once (without overriding a manual title).
  manualTitleIds: Set<string>;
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
  if (h > 0) ta.style.height = Math.min(260, Math.max(28, h)) + "px";
}

export class PageBlocksController {
  private slots = new Map<SlotKey, SlotState>();
  private callbacks: PageBlocksCallbacks;

  constructor(callbacks: PageBlocksCallbacks) {
    this.callbacks = callbacks;
    this.purgeOrphanDom();
  }

  /**
   * Cleans up any leftover block hosts or raw-mask attributes from previous
   * extension instances in the DOM.
   */
  purgeOrphanDom() {
    const ownedHosts = new Set<Element>();
    const ownedMasks = new Set<Element>();
    for (const st of this.slots.values()) {
      if (st.host) ownedHosts.add(st.host);
      if (st.maskedAnchor) ownedMasks.add(st.maskedAnchor);
    }
    for (const el of Array.from(
      document.querySelectorAll(".nai-assistant-blocks-host"),
    )) {
      if (!ownedHosts.has(el)) el.remove();
    }
    for (const el of Array.from(
      document.querySelectorAll(`[${MASK_ATTR}="1"]`),
    )) {
      if (!ownedMasks.has(el)) el.removeAttribute(MASK_ATTR);
    }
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
    this.purgeOrphanDom();
  }

  /**
   * Flushes any in-progress textarea edits back to the underlying ProseMirror
   * right before Generate or sidebar "从页面保存". Never re-renders cards.
   */
  flushPendingEdits() {
    const visible = listVisibleSlots();
    for (const v of visible) {
      const state = this.slots.get(v.key);
      if (!state || !state.dirty) continue;
      state.dirty = false;
      const text = composeBlocksText(state.blocks);
      writeSlotText(v, text);
    }
  }

  private getOrCreateSlot(key: SlotKey): SlotState {
    let s = this.slots.get(key);
    if (!s) {
      s = {
        blocks: [],
        blockMode: true,
        dirty: false,
        manualTitleIds: new Set<string>(),
      };
      this.slots.set(key, s);
    }
    return s;
  }

  /**
   * Called strictly on explicit user import actions from the sidebar (apply preset / append / replace snippets).
   * Zero background polling or automatic library re-syncing afterwards.
   */
  recordImport(
    key: SlotKey,
    specs: BlockSpec[],
    mode: "append" | "replace",
    previousText: string,
  ) {
    this.purgeOrphanDom();
    const state = this.getOrCreateSlot(key);
    const target = targetForSlot(key);
    if (mode === "replace") {
      state.manualTitleIds.clear();
      state.blocks = specs
        .filter((s) => s.sourceText.trim())
        .map((s) => makeBlock(s));
    } else if (state.blocks.length > 0 && state.blockMode) {
      // Already in block mode: simply append the new imported block(s) cleanly
      const incoming = specs
        .filter((s) => s.sourceText.trim())
        .map((s) => makeBlock(s));
      state.blocks = [...state.blocks, ...incoming];
    } else {
      // First import onto an existing raw draft: keep existing draft as one single "自定义" block
      const base = mergeImportedBlocks(
        previousText,
        [],
        specs,
        "append",
        [],
        target,
      ).map((b) => (b.kind === "custom" ? { ...b, label: "自定义" } : b));
      state.blocks = base;
    }
    state.blockMode = true;
    state.dirty = false;
    const slot = listVisibleSlots().find((v) => v.key === key);
    if (slot) this.renderSlot(slot, state);
  }

  private ensureHost(slot: VisibleSlot, state: SlotState): ShadowRoot | null {
    const parent = slot.anchor.parentElement;
    if (!parent) return null;
    for (const dup of Array.from(
      document.querySelectorAll(`[${HOST_ATTR}="${slot.key}"]`),
    )) {
      if (dup !== state.host) dup.remove();
    }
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
    if (!state.host.isConnected) {
      parent.insertBefore(state.host, slot.anchor);
    }
    return state.shadow!;
  }

  private async commit(slot: VisibleSlot, state: SlotState, rerender: boolean) {
    await this.callbacks.onBeforeWrite().catch(() => {});
    state.dirty = false;
    const text = composeBlocksText(state.blocks);
    writeSlotText(slot, text);
    if (rerender) this.renderSlot(slot, state);
  }

  private renderSlot(slot: VisibleSlot, state: SlotState) {
    // If all blocks were deleted, cleanly restore the original NovelAI empty input box
    if (!state.blocks.length) {
      this.unmaskSlot(state);
      state.host?.remove();
      return;
    }

    const shadow = this.ensureHost(slot, state);
    if (!shadow) return;
    const root = shadow.querySelector(".root") as HTMLDivElement;
    root.innerHTML = "";

    if (!state.blockMode) {
      this.unmaskSlot(state);
      const bar = document.createElement("div");
      bar.className = "raw-bar";
      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "foot-btn";
      backBtn.textContent = "切回块视图";
      backBtn.setAttribute("aria-label", "切回块视图");
      backBtn.addEventListener("click", () => {
        // Sync any manual edits from raw box into a single block if changed
        const live = readSlotText(slot).trim();
        const composed = composeBlocksText(state.blocks).trim();
        if (live !== composed) {
          state.blocks = live
            ? [makeBlock({ kind: "custom", label: "自定义", sourceText: live })]
            : [];
        }
        state.blockMode = true;
        this.renderSlot(slot, state);
      });
      bar.append(backBtn);
      root.append(bar);
      return;
    }

    this.maskSlot(slot, state);

    const stack = document.createElement("div");
    stack.className = "stack";
    stack.setAttribute("aria-label", slot.title);
    const textareas: HTMLTextAreaElement[] = [];

    state.blocks.forEach((block, idx) => {
      const tone = CARD_TONES[idx % CARD_TONES.length];
      const card = document.createElement("div");
      card.className = `card tone-${tone}`;
      card.setAttribute("data-block-id", block.id);

      // Top row: editable title on left, Copy + Delete(X) on right
      const head = document.createElement("div");
      head.className = "card-head";

      const titleInput = document.createElement("input");
      titleInput.type = "text";
      titleInput.className = "card-title";
      titleInput.value = block.label;
      titleInput.placeholder = "自定义";
      titleInput.setAttribute("aria-label", "块标题 " + block.label);
      titleInput.title = "点击可手动修改标题";
      titleInput.addEventListener("input", () => {
        state.manualTitleIds.add(block.id);
        state.blocks = updateBlockMeta(state.blocks, block.id, {
          label: titleInput.value,
        });
      });
      titleInput.addEventListener("blur", () => {
        if (!titleInput.value.trim()) {
          titleInput.value = "自定义";
          state.blocks = updateBlockMeta(state.blocks, block.id, {
            label: "自定义",
          });
        }
      });
      head.append(titleInput);

      const actions = document.createElement("div");
      actions.className = "card-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.innerHTML = ICONS.copy;
      copyBtn.setAttribute("aria-label", "复制 " + block.label);
      copyBtn.title = "一键复制此块提示词";
      copyBtn.addEventListener("click", () => {
        const text = ta.value.trim();
        if (!text) return;
        void navigator.clipboard.writeText(text).then(
          () => {
            copyBtn.innerHTML = ICONS.check;
            copyBtn.classList.add("copied");
            setTimeout(() => {
              copyBtn.innerHTML = ICONS.copy;
              copyBtn.classList.remove("copied");
            }, 1200);
          },
          () => this.callbacks.onNotice("复制失败"),
        );
      });
      actions.append(copyBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "del";
      delBtn.innerHTML = ICONS.x;
      delBtn.setAttribute("aria-label", "删除 " + block.label);
      delBtn.title = "删除此块";
      delBtn.addEventListener("click", () => {
        this.flushPendingEdits();
        state.manualTitleIds.delete(block.id);
        state.blocks = removeBlock(state.blocks, block.id);
        void this.commit(slot, state, true);
      });
      actions.append(delBtn);

      head.append(actions);
      card.append(head);

      // Clean prompt content textarea directly below title
      const ta = document.createElement("textarea");
      ta.className = "card-text";
      ta.rows = 1;
      ta.value = block.sourceText;
      ta.placeholder = "在此输入提示词…";
      ta.setAttribute("aria-label", "块内容 " + block.label);
      ta.addEventListener("input", () => {
        state.blocks = updateBlockText(state.blocks, block.id, ta.value);
        state.dirty = true;
        autoSizeTextarea(ta);
        // If user modifies an imported block's prompt content, automatically detach it
        // into "自定义" (unless the user already manually typed a custom title).
        const cur = state.blocks.find((b) => b.id === block.id);
        if (cur && cur.kind !== "custom") {
          const nextLabel = state.manualTitleIds.has(block.id)
            ? cur.label
            : "自定义";
          state.blocks = state.blocks.map((b) =>
            b.id === block.id
              ? {
                  ...b,
                  kind: "custom",
                  label: nextLabel,
                  snippetId: undefined,
                  category: undefined,
                  subgroup: undefined,
                }
              : b,
          );
          if (!state.manualTitleIds.has(block.id)) {
            titleInput.value = "自定义";
            titleInput.setAttribute("aria-label", "块标题 自定义");
          }
        }
      });
      ta.addEventListener("blur", () => {
        if (!state.dirty) return;
        void this.commit(slot, state, false);
      });
      ta.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          this.flushPendingEdits();
        }
      });
      card.append(ta);
      textareas.push(ta);

      stack.append(card);
    });

    // Subtle minimalist bottom action strip
    const foot = document.createElement("div");
    foot.className = "foot";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "foot-btn";
    addBtn.innerHTML = `${ICONS.plus}<span>添加块</span>`;
    addBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      const created = makeBlock({
        kind: "custom",
        label: "自定义",
        sourceText: "",
      });
      state.blocks = [...state.blocks, created];
      this.renderSlot(slot, state);
      const newTa = state.shadow?.querySelector(
        `[data-block-id="${created.id}"] textarea`,
      ) as HTMLTextAreaElement | null;
      newTa?.focus();
    });
    foot.append(addBtn);

    const copyAllBtn = document.createElement("button");
    copyAllBtn.type = "button";
    copyAllBtn.className = "foot-btn";
    copyAllBtn.innerHTML = `${ICONS.copy}<span>复制全部</span>`;
    copyAllBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      const all = composeBlocksText(state.blocks);
      if (!all) return;
      void navigator.clipboard.writeText(all).then(
        () => {
          copyAllBtn.innerHTML = `${ICONS.check}<span>已复制</span>`;
          copyAllBtn.classList.add("copied");
          setTimeout(() => {
            copyAllBtn.innerHTML = `${ICONS.copy}<span>复制全部</span>`;
            copyAllBtn.classList.remove("copied");
          }, 1200);
        },
        () => this.callbacks.onNotice("复制失败"),
      );
    });
    foot.append(copyAllBtn);

    const sp = document.createElement("span");
    sp.className = "spacer";
    foot.append(sp);

    const rawBtn = document.createElement("button");
    rawBtn.type = "button";
    rawBtn.className = "foot-btn";
    rawBtn.textContent = "原版框";
    rawBtn.setAttribute("aria-label", "原版框");
    rawBtn.addEventListener("click", () => {
      this.flushPendingEdits();
      state.blockMode = false;
      this.renderSlot(slot, state);
    });
    foot.append(rawBtn);

    stack.append(foot);
    root.append(stack);
    for (const ta of textareas) autoSizeTextarea(ta);
  }
}
