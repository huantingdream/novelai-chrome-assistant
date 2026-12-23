import { z } from "zod";
import { event } from "./usage.ts";
import {
  prefs,
  preset,
  snapshot,
  change,
  relation,
  type Prefs,
  type Preset,
} from "./model.ts";
export const pack = z.object({
  schema: z.literal(1),
  owner: z.string().regex(/^[a-f0-9]{32}$/),
  events: event.array().max(150000).optional(),
  settings: prefs.optional(),
  items: preset.array().max(5000).optional(),
});
export type Pack = z.infer<typeof pack>;
export type Version = Prefs | Preset;
interface Local {
  items: Preset[];
  settings: Prefs;
}
export function merge(local: Local, p: Pack) {
  const conflicts: Version[] = [];
  if (p.settings && local.settings.rev !== p.settings.rev) {
    const decision = relation(local.settings, p.settings);
    if (
      decision === "replace" ||
      (!local.settings.history.length && p.settings.history.length)
    )
      local.settings = p.settings;
    else if (decision === "conflict" && p.settings.history.length)
      conflicts.push(p.settings);
  }
  for (const raw of p.items || []) {
    const x = snapshot(raw);
    const i = local.items.findIndex((y) => y.id === x.id);
    if (i < 0) {
      local.items.push(x);
      continue;
    }
    const decision = relation(local.items[i], x);
    if (decision === "replace") local.items[i] = x;
    else if (decision === "conflict") conflicts.push(x);
  }
  return conflicts;
}
export function resolveVersion(
  u: Local,
  other: Version,
  action: "local" | "other" | "both",
) {
  const isPreset = "id" in other;
  const current = isPreset
    ? u.items.find((i) => i.id === other.id)
    : u.settings;
  if (!current || relation(current, other) !== "conflict") return;
  const winner = action === "other" ? other : current;
  const updated = change({
    ...winner,
    history: [
      ...new Set([
        ...other.history,
        ...current.history,
        other.rev,
        current.rev,
      ]),
    ],
  });
  if (isPreset && "id" in updated) {
    u.items = u.items.map((x) => (x.id === updated.id ? updated : x));
    if (action === "both" && !other.deleted)
      u.items.push({
        ...other,
        id: crypto.randomUUID(),
        name: other.name.slice(0, 108) + " · 同步副本",
        rev: crypto.randomUUID(),
        history: [],
      });
  } else if (!("id" in updated)) u.settings = updated;
}
