// Independent feature descriptors. Registration does not grant site permissions.
interface Feature {
  id: "image" | "story";
  title: string;
  enabled: boolean;
  page?: RegExp;
}
export const features: Feature[] = [
  {
    id: "image",
    title: "生图",
    enabled: true,
    page: /^\/(?:[a-z]{2}\/)?images?(?:\/|$)/i,
  },
  { id: "story", title: "Story 文本生成", enabled: false },
];
export const imagePage = (path: string) =>
  features.some((f) => f.enabled && f.id === "image" && f.page?.test(path));
