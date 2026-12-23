import { bus, images, isImagePage } from "./wire.ts";
window.addEventListener("message", (e) => {
  if (
    e.source !== window ||
    e.origin !== location.origin ||
    e.data?.bus !== bus ||
    !isImagePage(location.pathname)
  )
    return;
  if (e.data.kind === "result")
    console.info(
      "NovelAI Assistant",
      images(new Uint8Array(e.data.bytes)).length,
    );
});
