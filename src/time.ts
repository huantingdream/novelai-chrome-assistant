const pad = (n: number) => String(n).padStart(2, "0");
// Short local time for lists: same year omits the year.
export function stamp(t?: number, now = new Date()): string {
  if (!t || !Number.isFinite(t)) return "";
  const d = new Date(t);
  const day = pad(d.getMonth() + 1) + "/" + pad(d.getDate());
  const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
  return (
    (d.getFullYear() === now.getFullYear() ? "" : d.getFullYear() + "/") +
    day +
    " " +
    hm
  );
}
export function lifetime(p: { createdAt?: number; updatedAt?: number }) {
  return [
    p.createdAt ? "创建于 " + stamp(p.createdAt) : "",
    p.updatedAt ? "更新于 " + stamp(p.updatedAt) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
