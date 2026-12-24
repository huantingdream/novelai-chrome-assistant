import { createServer } from "node:https";
import { createServer as createHttpServer } from "node:http";
import { X509Certificate, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, cp } from "node:fs/promises";
import { resolve } from "node:path";
import { strict as assert } from "node:assert";

// This isolated test profile trusts only the disposable test certificate.
// The distributable has no loopback host permission.
export async function loopback(profile, source) {
  const target = resolve(profile, "test-build");
  await cp(source, target, { recursive: true });
  const f = resolve(target, "manifest.json");
  const m = JSON.parse(await readFile(f, "utf8"));
  m.host_permissions.push("https://127.0.0.1/*", "http://127.0.0.1/*");
  if (Array.isArray(m.optional_host_permissions)) {
    m.optional_host_permissions = m.optional_host_permissions.filter(
      (p) => p !== "http://127.0.0.1/*",
    );
  }
  await writeFile(f, JSON.stringify(m));
  const pem = resolve(profile, "webdav.pem"),
    pk = resolve(profile, "webdav.key");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      pk,
      "-out",
      pem,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  const cert = await readFile(pem);
  const hash = createHash("sha256")
    .update(
      new X509Certificate(cert).publicKey.export({
        format: "der",
        type: "spki",
      }),
    )
    .digest("base64");
  const files = new Map();
  const control = { failNext: false };
  const auth =
    "Basic " + Buffer.from("fixture:session-test").toString("base64");
  const etag = (b) => '"' + createHash("sha256").update(b).digest("hex") + '"';
  const server = createServer(
    { key: await readFile(pk), cert },
    async (req, res) => {
      const done = (status, body) => {
        res.statusCode = status;
        res.end(body);
      };
      if (req.headers.authorization !== auth) return done(401);
      const path = req.url;
      if (req.method === "MKCOL") return done(201);
      if (req.method === "PROPFIND")
        return done(
          207,
          '<d:multistatus xmlns:d="DAV:">' +
            [...files.keys()]
              .filter((n) => n.startsWith(path))
              .map((n) => "<d:response><d:href>" + n + "</d:href></d:response>")
              .join("") +
            "</d:multistatus>",
        );
      if (req.method === "PUT" && control.failNext && path.endsWith(".png")) {
        control.failNext = false;
        return done(401);
      }
      const old = files.get(path);
      if (req.method === "DELETE") {
        files.delete(path);
        return done(204);
      }
      if (req.method === "GET") {
        if (!old) return done(404);
        res.setHeader("ETag", etag(old));
        return done(200, old);
      }
      if (req.method !== "PUT") return done(400);
      const data = [];
      for await (const b of req) data.push(b);
      if (
        (old && req.headers["if-none-match"] === "*") ||
        (req.headers["if-match"] &&
          (!old || etag(old) !== req.headers["if-match"]))
      )
        return done(412);
      files.set(path, Buffer.concat(data));
      return done(old ? 204 : 201);
    },
  );
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const aiRequests = [];
  const aiServer = createHttpServer(async (req, res) => {
    const json = (status, body) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/v1/models") {
      return json(200, {
        data: [{ id: "mock-nai-v5" }, { id: "mock-nai-v4" }],
      });
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      const chunks = [];
      for await (const b of req) chunks.push(b);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      aiRequests.push({
        auth: req.headers.authorization || "",
        model: body.model,
        system: body.messages?.[0]?.content || "",
        user: body.messages?.[1]?.content || "",
      });
      const userMsg = String(body.messages?.[1]?.content || "");
      if (userMsg.includes("Reply with OK.")) {
        return json(200, {
          choices: [{ message: { content: "OK" } }],
        });
      }
      if (userMsg.includes("Current NovelAI page draft")) {
        return json(200, {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  positive:
                    "1girl, silver hair, cherry blossoms, golden sunset, 1.2::cinematic lighting::",
                  negative: "lowres, blurry, watermark",
                  roles: [],
                  summary: "已按要求改写为黄昏樱花银发",
                }),
              },
            },
          ],
        });
      }
      return json(200, {
        choices: [
          {
            message: {
              content: JSON.stringify({
                positive:
                  "1girl, neon Tokyo street at rainy night, reflections on wet asphalt, 1.2::transparent umbrella::, cinematic rim lighting",
                negative: "lowres, bad anatomy, text, watermark",
                roles: [],
                summary: "雨夜霓虹涩谷少女（V5 自然语言增强）",
              }),
            },
          },
        ],
      });
    }
    return json(404, { error: { message: "unknown mock endpoint" } });
  });
  await new Promise((resolve, reject) =>
    aiServer.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return {
    target,
    hash,
    url: "https://127.0.0.1:" + server.address().port + "/root/",
    aiUrl: "http://127.0.0.1:" + aiServer.address().port + "/v1",
    aiRequests,
    files,
    control,
    close: () => {
      aiServer.closeAllConnections();
      aiServer.close();
      server.closeAllConnections();
      server.close();
    },
  };
}
export async function verifyDav(
  fixture,
  page,
  panel,
  u,
  png,
  path,
  dataURL,
  restart,
) {
  await page.bringToFront();
  const { owner } = u;
  const call = (op, x = {}) =>
    panel.evaluate(
      async (msg) => {
        const r = await chrome.runtime.sendMessage(msg);
        if (r.error) throw Error(r.error);
        return r.data;
      },
      { op, ...x },
    );
  const cfg = {
    owner,
    url: fixture.url,
    login: "fixture",
    password: "session-test",
    remember: false,
    config: true,
    media: true,
    stats: true,
  };
  const visit = (url) =>
    page.evaluate((url) => fetch(url).then((r) => r.json()), url);
  await call("dav", cfg);
  assert.equal((await call("state")).unlocked, true);
  await panel.evaluate(() => chrome.storage.session.clear());
  await visit(dataURL);
  await page.waitForTimeout(400);
  assert.equal((await call("state")).unlocked, false);
  await call("dav", { ...cfg, remember: true });
  await panel.evaluate(async (owner) => {
    const db = await new Promise((resolve) => {
      const op = indexedDB.open("novelai-studio");
      op.onsuccess = () => resolve(op.result);
    });
    const root = await navigator.storage.getDirectory();
    for (const t of ["local", "folder"]) {
      const handle = await root.getDirectoryHandle("account-" + t, {
        create: true,
      });
      const tx = db.transaction("system", "readwrite");
      tx.objectStore("system").put({ handle, id: t }, owner + "/" + t);
      await new Promise((resolve) => (tx.oncomplete = resolve));
    }
    db.close();
  }, owner);
  await call("settings", {
    owner,
    settings: {
      ...u.settings,
      archive: { ...u.settings.archive, dest: ["local", "folder", "dav"] },
    },
  });
  fixture.control.failNext = true;
  await visit(path);
  const getPhotos = () =>
    [...fixture.files.entries()].filter(([p]) => p.endsWith(".png"));
  for (let i = 0; i < 100 && getPhotos().length < 3; i++)
    await page.waitForTimeout(200);
  await page.waitForTimeout(350);
  assert.equal(getPhotos().length, 3);
  const backlog = (await call("state")).jobs;
  assert.equal(backlog.length, 12);
  assert.equal(
    backlog.filter((j) => j.state === "paused" && j.target === "dav").length,
    1,
  );
  assert.equal(backlog.filter((j) => j.state === "done").length, 11);
  ({ page, panel } = await restart());
  await page.bringToFront();
  assert.equal((await call("state")).owner, "local");
  await page.route(dataURL, (r) =>
    r.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        information: { accountCreatedAt: 1700000000 },
        subscription: { tier: 3 },
      },
    }),
  );
  const alt = "https://api.novelai.net/user/information";
  await page.route(alt, (r) =>
    r.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { accountCreatedAt: 1800000000 },
    }),
  );
  await visit(alt);
  await page.waitForTimeout(400);
  assert.equal((await call("state")).jobs.length, 0);
  assert.equal(getPhotos().length, 3);
  await visit(dataURL);
  for (let i = 0; i < 100 && getPhotos().length < 4; i++)
    await page.waitForTimeout(200);
  await page.waitForTimeout(450);
  assert.equal(getPhotos().length, 4);
  const completed = await call("state");
  assert.equal(completed.jobs.filter((j) => j.state === "done").length, 12);
  assert.ok(completed.unlocked);
  console.log(
    "12 targets: 1 auth interruption, browser restart, B isolated, A resumed OK",
  );
  for (const [p, b] of getPhotos()) {
    assert.ok(p.includes("/" + owner + "/images/"));
    assert.deepEqual(b, Buffer.from(png, "base64"));
  }
  assert.equal((await call("state")).stats.day.images, 4);
  assert.equal(await call("sync", { owner }), "同步完成");
  const [remote, body] = [...fixture.files.entries()].find(([k]) =>
    k.endsWith(".json"),
  );
  assert.ok(
    !/session-test|fixture|127\.0\.0\.1|password/.test(body.toString()),
  );
  const other =
    remote.slice(0, remote.lastIndexOf("/") + 1) +
    crypto.randomUUID() +
    ".json";
  fixture.files.set(
    other,
    Buffer.from(
      JSON.stringify({
        schema: 1,
        owner,
        events: [
          { id: crypto.randomUUID(), time: Date.now(), count: 2, cost: 3 },
        ],
      }),
    ),
  );
  for (let n = 0; n < 2; n++)
    assert.equal(await call("sync", { owner }), "同步完成");
  assert.equal((await call("state")).stats.day.images, 6);
  assert.equal((await call("state")).stats.day.estimated, 15);
  await panel.evaluate(() => chrome.storage.session.clear());
  const info = "https://api.novelai.net/user/information";
  await page.route(info, (r) =>
    r.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { accountCreatedAt: 1800000000 },
    }),
  );
  await visit(info);
  await page.waitForTimeout(300);
  const stranger = await call("state");
  assert.notEqual(stranger.owner, owner);
  assert.equal(stranger.unlocked, false);
  assert.equal(stranger.stats.day.images, 0);
  await visit(dataURL);
  await page.waitForTimeout(500);
  assert.equal((await call("state")).unlocked, true);
  await call("forget", { owner });
  assert.equal((await call("state")).unlocked, false);
  assert.equal(getPhotos().length, 4);
  assert.equal(fixture.files.size, 6);
  console.log(
    "HTTPS WebDAV: 4 original files, 4+2 deduplicated events, isolated secrets, forget OK",
  );
}
