import assert from "node:assert/strict";
import test from "node:test";
import { DriveClient } from "../src/drive.ts";
import { exchange, deviceFile, syncData } from "../src/drive-data.ts";
import { defaults, fresh, change, uid } from "../src/model.ts";
import { merge } from "../src/merge.ts";
import type { User } from "../src/db.ts";
import { Temporary } from "../src/dav.ts";

const owner = "b".repeat(32),
  folder = "AccountFolder";
function user(name: string): User {
  return {
    owner,
    settings: defaults(),
    items: [{ ...fresh(), name }],
    selected: "",
    meter: {},
    info: "",
    alerts: [],
  };
}
function fixture() {
  const client = new DriveClient("demo", async () => true);
  const files = new Map<
    string,
    { name: string; body: string; version: string }
  >();
  const writes: string[] = [];
  let stale = false;
  client.request = async (path: string) => {
    const url = new URL(path, "https://www.googleapis.com");
    const id = url.pathname.split("/").pop()!;
    if (id === "files") {
      assert.ok(
        url.searchParams.get("q")?.includes("'AccountFolder' in parents"),
      );
      return Response.json({
        files: Array.from(files, ([id, f]) => ({
          id,
          name: f.name,
          version: f.version,
          mimeType: "application/json",
          size: String(Buffer.byteLength(f.body)),
        })),
      });
    }
    const f = files.get(id)!;
    if (url.searchParams.has("alt"))
      return new Response(f.body, { headers: { etag: '"tag"' } });
    return Response.json({
      version: stale ? "newer" : f.version,
      name: f.name,
      parents: [folder],
    });
  };
  client.upload = async (root, name, blob, ask) => {
    assert.equal(root, folder);
    assert.equal(ask, true);
    assert.equal(blob.type, "application/json");
    const id = uid();
    files.set(id, { name, body: await blob.text(), version: "1" });
    writes.push(name);
    return name;
  };
  client.updateJSON = async (target, blob, etag) => {
    assert.equal(etag, '"tag"');
    const f = files.get(target.id)!;
    assert.equal(f.name, target.name);
    f.body = await blob.text();
    f.version = String(Number(f.version) + 1);
    writes.push(f.name);
  };
  return {
    client,
    files,
    writes,
    modify: () => {
      stale = true;
    },
  };
}
test("two devices converge on the union, skip unchanged uploads, and update only their own file", async () => {
  const { client, writes, files } = fixture(),
    a = uid(),
    b = uid();
  const left = user("海岸"),
    right = user("山林");
  left.settings = change({ ...left.settings, anlas: 333 });
  const run = (u: User, id: string) =>
    exchange(client, folder, owner, id, async (documents) => {
      for (const doc of documents) assert.deepEqual(merge(u, doc), []);
      return syncData(u, [], { config: true, stats: true });
    });
  assert.equal(await run(left, a), true);
  assert.equal(await run(right, b), true);
  assert.equal(right.settings.anlas, 333);
  assert.equal(await run(left, a), true);
  assert.equal(left.items.length, 2);
  assert.equal(await run(right, b), false);
  right.items[0] = change({ ...right.items[0], name: "溪流" });
  assert.equal(await run(right, b), true);
  assert.equal(await run(left, a), true);
  assert.equal(
    left.items.find((x) => x.id === right.items[0].id)?.name,
    "溪流",
  );
  assert.equal(await run(left, a), false);
  assert.equal(files.size, 2);
  assert.deepEqual(writes, [a, b, a, b, a].map(deviceFile));
});
test("wrong account, duplicate own file, malformed data and concurrent changes do not overwrite Drive", async () => {
  const { client, files, writes, modify } = fixture(),
    a = uid();
  const name = deviceFile(a),
    data = syncData(user("海岸"), [], { config: true, stats: true });
  const f = { name, body: data, version: "1" };
  files.set("own", f);
  files.set("other", { ...f });
  let merged = 0;
  const run = () =>
    exchange(client, folder, owner, a, async () => {
      merged++;
      return data + " ";
    });
  await assert.rejects(run, /同名/);
  files.delete("other");
  f.body = data.replace(owner, "d".repeat(32));
  await assert.rejects(run, /账号/);
  f.body = "{";
  await assert.rejects(run, SyntaxError);
  assert.equal(merged, 0);
  f.body = data;
  modify();
  await assert.rejects(run, Temporary);
  assert.equal(writes.length, 0);
});
test("Drive PATCH guards the expected revision, validates upload URL and confirms the resulting file", async (t) => {
  const client = new DriveClient("demo", async () => true),
    blob = new Blob(["{}"], { type: "application/json" });
  const id = "testFile",
    target = { id, parent: folder, name: deviceFile(uid()) };
  let status = 412,
    puts = 0,
    location = "https://other.invalid/upload";
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    if (init.method === "PATCH") {
      assert.equal(new Headers(init.headers).get("If-Match"), '"expected"');
      assert.equal(url.pathname, "/upload/drive/v3/files/testFile");
      return new Response(null, { status, headers: { Location: location } });
    }
    if (init.method === "PUT") {
      puts++;
      assert.equal(init.body, blob);
      return Response.json({ id });
    }
    return Response.json({ id, parents: [folder], size: blob.size });
  });
  const write = () => client.updateJSON(target, blob, '"expected"');
  await assert.rejects(write, Temporary);
  status = 200;
  await assert.rejects(write, /同步地址/);
  assert.equal(puts, 0);
  location =
    "https://www.googleapis.com/upload/drive/v3/files/testFile?upload_id=demo";
  await write();
  assert.equal(puts, 1);
});
