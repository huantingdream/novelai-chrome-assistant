import { useState } from "react";
import type { Fields } from "./model.ts";

const COLS = ["A", "B", "C", "D", "E"] as const;
const ROWS = ["1", "2", "3", "4", "5"] as const;
// Standard NovelAI 5x5 grid centers in canvas percentage (10%, 30%, 50%, 70%, 90%)
const CENTERS = [10, 30, 50, 70, 90] as const;

function nearestIndex(pct: number): number {
  let best = 2;
  let dist = Infinity;
  for (let i = 0; i < CENTERS.length; i++) {
    const d = Math.abs(pct - CENTERS[i]);
    if (d < dist) {
      dist = d;
      best = i;
    }
  }
  return best;
}

export function gridLabelFor(x: number, y: number): string {
  return `${COLS[nearestIndex(x)]}${ROWS[nearestIndex(y)]}`;
}

export function PositionGrid({
  roles,
  onMove,
}: {
  roles: Fields["roles"];
  onMove: (index: number, x: number, y: number) => void;
}) {
  const [selected, setSelected] = useState(0);
  if (!roles.length) return null;
  const activeIdx = Math.min(selected, roles.length - 1);

  return (
    <div className="pos-grid-card" aria-label="角色站位 5x5 画布">
      <div className="pos-grid-head">
        <small>点击网格放置角色站位（NovelAI 5×5 坐标）</small>
        <div
          className="pos-role-tabs"
          role="tablist"
          aria-label="选择要定位的角色"
        >
          {roles.map((r, i) => (
            <button
              key={i}
              type="button"
              className={"pill-tab" + (i === activeIdx ? " on" : "")}
              onClick={() => setSelected(i)}
            >
              #{i + 1}
              {r.name.trim() ? ` ${r.name.trim().slice(0, 6)}` : ""} ·{" "}
              {gridLabelFor(r.x, r.y)}
            </button>
          ))}
        </div>
      </div>

      <div className="pos-grid-board" role="grid" aria-label="5x5 站位网格">
        <div className="pos-grid-corner" aria-hidden="true" />
        {COLS.map((c) => (
          <div key={c} className="pos-grid-axis" aria-hidden="true">
            {c}
          </div>
        ))}
        {ROWS.map((rowLabel, rowIdx) => (
          <div key={rowLabel} className="pos-grid-row-contents">
            <div className="pos-grid-axis" aria-hidden="true">
              {rowLabel}
            </div>
            {COLS.map((colLabel, colIdx) => {
              const cx = CENTERS[colIdx];
              const cy = CENTERS[rowIdx];
              const cellCode = `${colLabel}${rowLabel}`;
              const occupants = roles
                .map((r, i) => ({ r, i }))
                .filter(
                  ({ r }) =>
                    nearestIndex(r.x) === colIdx &&
                    nearestIndex(r.y) === rowIdx,
                );
              const hasActive = occupants.some(({ i }) => i === activeIdx);
              return (
                <button
                  key={cellCode}
                  type="button"
                  className={
                    "pos-grid-cell" +
                    (hasActive ? " active-cell" : "") +
                    (occupants.length > 0 ? " occupied" : "")
                  }
                  aria-label={`将角色 #${activeIdx + 1} 放到 ${cellCode} (${cx}%, ${cy}%)`}
                  title={`${cellCode} (${cx}%, ${cy}%)`}
                  onClick={() => onMove(activeIdx, cx, cy)}
                >
                  {occupants.length > 0 ? (
                    <span className="pos-cell-dots">
                      {occupants.map(({ i }) => (
                        <span
                          key={i}
                          className={
                            "pos-dot" + (i === activeIdx ? " current" : "")
                          }
                        >
                          {i + 1}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="pos-cell-code">{cellCode}</span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
