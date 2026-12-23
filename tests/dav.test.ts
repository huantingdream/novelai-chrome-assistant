import test from "node:test";
import assert from "node:assert/strict";
import { address, Dav, Pause, Temporary } from "../src/dav.ts";
test("reject unsafe configuration and freeze account binding", async () => {
  for (const url of [
    "http://x.test",
    "https://u:p@x.test",
    "https://x.test/a?b",
    "file:///etc/",
  ])
    assert.throws(() => address(url));
  const client = new Dav(
    "https://example.invalid",
    "sample",
    "",
    async () => false,
  );
  await assert.rejects(() => client.check(), Pause);
});
test("remote duplicate, network failure after successful upload, retry, name conflict", async (t) => {
  const files = new Map<string, Blob>();
  let drops = 1,
    writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    if (init.method === "MKCOL") return new Response(null, { status: 201 });
    if (init.method === "GET")
      return files.has(url)
        ? new Response(files.get(url))
        : new Response(null, { status: 404 });
    if (init.method === "PUT") {
      assert.equal(new Headers(init.headers).get("If-None-Match"), "*");
      files.set(url, init.body as Blob);
      writes++;
      if (drops-- > 0) throw Error("lost");
      return new Response(null, { status: 201 });
    }
    throw Error();
  });
  const client = new Dav(
    "https://example.invalid",
    "sample",
    "",
    async () => true,
  );
  const data = new Blob(["img"]);
  let last: string | undefined;
  const send = (ask = false) =>
    client.upload("a/file.png", data, ask, last, async (n) => {
      last = n;
    });
  await assert.rejects(() => send(), Temporary);
  assert.equal(await send(), "file.png");
  assert.equal(writes, 1);
  last = undefined;
  await assert.rejects(() => send(true), Pause);
  assert.equal(await send(), "file_1.png");
  assert.equal(files.size, 2);
});

test("never enable writes on a server ignoring conditional PUT", async (t) => {
  const methods: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      methods.push(String(init.method));
      return new Response(null, { status: init.method === "PUT" ? 201 : 204 });
    },
  );
  const client = new Dav(
    "https://example.invalid",
    "fixture",
    "",
    async () => true,
  );
  await assert.rejects(() => client.verifyConditions("new"), Pause);
  assert.deepEqual(methods, ["PUT", "PUT", "PUT", "DELETE"]);
});
test("authentication, storage full, temporary errors and rate limits", async (t) => {
  let status = 401;
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status }),
  );
  const c = new Dav("https://example.invalid", "fixture", "", async () => true);
  for (status of [401, 403, 507]) await assert.rejects(() => c.check(), Pause);
  for (status of [408, 423, 429, 503])
    await assert.rejects(() => c.check(), Temporary);
});
