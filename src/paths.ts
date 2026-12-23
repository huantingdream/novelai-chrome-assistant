import type { Archive } from "./model.ts";
export function safe(s: string) {
  return (
    s
      .replace(/[\u0000-\u001f\\/:*?"<>|]/g, "_")
      .replace(/^\.+|[. ]+$/g, "")
      .trim()
      .replace(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i, "_$1$2")
      .slice(0, 72) || "_"
  );
}
export function pathFor(
  a: Archive,
  when: number,
  preset: string,
  id: string,
  index: number,
  seed: number | undefined,
  ext: string,
) {
  const dt = new Date(when);
  const n = (v: number) => String(v).padStart(2, "0");
  const tags: Record<string, string> = {
    date: [dt.getFullYear(), n(dt.getMonth() + 1), n(dt.getDate())].join("-"),
    time: [dt.getHours(), dt.getMinutes(), dt.getSeconds()].map(n).join(""),
    seed: seed === undefined ? "NA" : String(seed),
    preset: safe(preset || "默认"),
    id: id.slice(0, 10),
    index: n(index + 1),
  };
  function fill(s: string) {
    return safe(
      s.replace(/\{(\w+)\}/g, (_, k) =>
        Object.hasOwn(tags, k) ? tags[k] : "_",
      ),
    );
  }
  return [
    ...a.dir.split("/").filter(Boolean).map(fill),
    fill(a.file) + "." + ext,
  ].join("/");
}
export const suffix = (path: string, i: number) =>
  i ? path.replace(/\.[^.]+$/, (ext) => "_" + i + ext) : path;
export const retryDelay = (n: number) =>
  Math.min(3600000, 30000 * 2 ** Math.min(n, 7));
