// Page world: observe a copy of matching results only. Never inspect request headers,
// request bodies, login responses, or transmit a generation request.
import { accountId, bus, channel, isImagePage, subscription } from "./wire.ts";
function installBridge() {
  const key = Symbol.for("nai-studio-bridge/2");
  const page = window as any;
  if (page[key]) {
    page[key]();
    return;
  }
  let saved: object | undefined;
  page[key] = () => {
    if (saved) emit(saved);
  };
  const emit = (payload: object) =>
    window.postMessage({ bus, ...payload }, location.origin);
  let serial = 0;
  function start(url: string) {
    let route: ReturnType<typeof channel>;
    try {
      route = channel(new URL(url, location.href).href);
    } catch {
      return;
    }
    if (!route) return;
    if (route === "reset") {
      serial++;
      saved = undefined;
      emit({ kind: "reset" });
      return;
    }
    const ticket = serial;
    const id = crypto.randomUUID();
    if (route === "batch") {
      if (!isImagePage(location.pathname)) return;
      emit({ kind: "start", id });
    }
    return async (get: () => Response) => {
      try {
        if (ticket !== serial) return;
        const r = get();
        if (r.status === 401) {
          serial++;
          saved = undefined;
          emit({ kind: "reset" });
          return;
        }
        if (!r.ok) {
          if (route === "batch") emit({ kind: "failed", id });
          return;
        }
        if (route === "info") {
          const data = await r.json();
          const account = await accountId(data);
          if (ticket === serial) {
            const detail = {
              kind: "meter",
              account,
              meter: subscription(data),
            };
            if (account) saved = detail;
            emit(detail);
          }
        } else {
          const bytes = await r.arrayBuffer();
          if (bytes.byteLength > 128 * 1024 * 1024) throw Error("size");
          if (ticket === serial) emit({ kind: "result", id, bytes });
        }
      } catch {
        if (route === "batch") emit({ kind: "failed", id });
      }
    };
  }
  const original = window.fetch;
  window.fetch = function (input, init) {
    const finish = start(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const pending = original.call(window, input, init);
    if (finish)
      void pending.then(
        (response) => finish(() => response.clone()),
        () => finish(() => Response.error()),
      );
    return pending;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    ...args: any[]
  ) {
    const finish = start(String(args[1]));
    if (finish)
      this.addEventListener(
        "loadend",
        () =>
          void finish(
            () =>
              new Response(
                this.responseType === "json"
                  ? JSON.stringify(this.response)
                  : this.response,
                { status: this.status },
              ),
          ),
        { once: true },
      );
    return Reflect.apply(open, this, args);
  };
}
installBridge();
