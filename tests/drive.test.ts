import assert from "node:assert/strict";
import test from "node:test";
import { DriveClient, scope, type Reservation } from "../src/drive.ts";
import { parseWebAuthRedirect, validClientId } from "../src/drive-auth.ts";
import { Pause, Temporary } from "../src/dav.ts";
import { defaults, prefs } from "../src/model.ts";

test("validate custom OAuth client IDs and WebAuthFlow redirect callbacks", () => {
  assert.equal(
    validClientId("123456789-abc123def.apps.googleusercontent.com"),
    true,
  );
  assert.equal(validClientId("not-a-google-client"), false);
  assert.equal(validClientId("https://evil.example/client"), false);

  const ok = parseWebAuthRedirect(
    `https://ext.chromiumapp.org/oauth2#state=nonce1&access_token=tok_123&expires_in=3600&scope=${encodeURIComponent(scope)}`,
    "nonce1",
  );
  assert.equal(ok.token, "tok_123");
  assert.ok(ok.expiresAt > Date.now() + 3400_000);

  // CSRF state mismatch rejected
  assert.throws(
    () =>
      parseWebAuthRedirect(
        `https://ext.chromiumapp.org/oauth2#state=wrong&access_token=tok_123&scope=${encodeURIComponent(scope)}`,
        "nonce1",
      ),
    /状态校验失败/,
  );
  // Missing drive.file scope rejected
  assert.throws(
    () =>
      parseWebAuthRedirect(
        "https://ext.chromiumapp.org/oauth2#state=nonce1&access_token=tok_123&scope=email",
        "nonce1",
      ),
    /drive\.file/,
  );
  // User denied consent
  assert.throws(
    () =>
      parseWebAuthRedirect(
        "https://ext.chromiumapp.org/oauth2#state=nonce1&error=access_denied",
        "nonce1",
      ),
    /取消或拒绝/,
  );
});

test("enable all four destinations with per-file scope", () => {
  const p = defaults();
  p.archive.dest = ["local", "folder", "drive", "dav"];
  assert.deepEqual(prefs.parse(p).archive.dest, p.archive.dest);
  assert.equal(scope, "https://www.googleapis.com/auth/drive.file");
});
test("Drive returns an upload receipt after a lost response without repeating the PUT", async (t) => {
  let written: Blob | undefined,
    target: Reservation | undefined,
    count = 0;
  const blob = new Blob(["synthetic-image"], { type: "image/png" });
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(init.redirect, "error");
    if (url.pathname.endsWith("/about"))
      return Response.json({
        user: { permissionId: "account", displayName: "Example" },
      });
    if (url.pathname.endsWith("generateIds"))
      return Response.json({ ids: ["id1"] });
    if (url.pathname.endsWith("files/id1"))
      return Response.json({
        id: "id1",
        parents: ["folder1"],
        size: String(written?.size),
      });
    if (init.method === "PUT") {
      count++;
      written = init.body as Blob;
      throw Error("dropped");
    }
    if (init.method === "POST" && url.pathname.startsWith("/upload/")) {
      assert.deepEqual(JSON.parse(init.body as string), {
        id: "id1",
        name: "file_1.png",
        parents: ["folder1"],
        mimeType: "image/png",
      });
      return new Response(null, {
        headers: {
          Location:
            "https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture",
        },
      });
    }
    if (init.method === "POST") return Response.json({ id: "folder1" });
    return Response.json({
      files: url.searchParams.get("q")?.includes("'file.png'")
        ? [{ id: "taken" }]
        : [],
    });
  });
  const client = new DriveClient("fixture", async () => true);
  assert.equal((await client.person()).person, "account");
  const upload = () =>
    client.upload("root", "sub/file.png", blob, false, target, async (t) => {
      target = t;
    });
  await assert.rejects(upload, Temporary);
  assert.equal(await upload(), "file_1.png");
  assert.equal(count, 1);
  assert.equal(written, blob);
});
test("Drive refuses a foreign URL and invalidated destination before network access", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response());
  const c = new DriveClient("fixture", async () => true);
  await assert.rejects(
    () => c.request("https://example.invalid/upload/drive/v3/files"),
    Pause,
  );
  c.guard = async () => false;
  await assert.rejects(() => c.person(), Pause);
  assert.equal(fetch.mock.callCount(), 0);
});
test("Drive pauses on quota, wrong parent or integrity mismatch", async (t) => {
  let item: any;
  t.mock.method(globalThis, "fetch", async () =>
    item
      ? Response.json(item)
      : Response.json(
          { error: { errors: [{ reason: "storageQuotaExceeded" }] } },
          { status: 403 },
        ),
  );
  const c = new DriveClient("fixture", async () => true);
  await assert.rejects(() => c.person(), /空间不足/);
  const v = () =>
    c.verify({ id: "same", parent: "root", name: "test" }, new Blob(["x"]));
  item = { id: "same", parents: ["other"], size: 1 };
  await assert.rejects(v, Pause);
  item = { ...item, parents: ["root"], sha256Checksum: "invalid" };
  await assert.rejects(v, Pause);
});
