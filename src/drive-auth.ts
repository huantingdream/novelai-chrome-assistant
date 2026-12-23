import { active, edit, get, put } from "./db.ts";
import { change } from "./model.ts";
import { Pause } from "./dav.ts";
import { DriveClient, scope, type DriveLink } from "./drive.ts";

const key = (owner: string) => owner + "/drive";
const CUSTOM_CLIENT_KEY = "google/customClientId";
const GOOGLE_API_ORIGIN = "https://www.googleapis.com/*";

export const validClientId = (s: string) =>
  /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(s.trim());

export const driveLink = (owner: string) =>
  get<DriveLink | undefined>("system", key(owner));

export const customDriveClient = async () =>
  ((await get<string | undefined>("system", CUSTOM_CLIENT_KEY)) || "").trim();

export async function setCustomDriveClient(raw: string) {
  const clean = raw.trim();
  if (clean && !validClientId(clean))
    throw new Pause(
      "请输入有效的 Google OAuth 客户端 ID（以 .apps.googleusercontent.com 结尾）",
    );
  const prior = await customDriveClient();
  await put("system", CUSTOM_CLIENT_KEY, clean);
  if (prior) await chrome.storage.session.remove("driveWebToken:" + prior);
  if (clean) await chrome.storage.session.remove("driveWebToken:" + clean);
  return clean
    ? "已保存自定义客户端 ID，现在可直接点击连接 Google Drive"
    : "已清除自定义客户端 ID";
}

export async function driveConfigState() {
  const builtinClient = !!chrome.runtime.getManifest().oauth2?.client_id;
  const customClientId = await customDriveClient();
  const redirectUri =
    chrome.identity?.getRedirectURL?.("oauth2") ||
    `https://${chrome.runtime.id}.chromiumapp.org/oauth2`;
  return {
    builtinClient,
    customClientId,
    mode: customClientId
      ? ("custom" as const)
      : builtinClient
        ? ("builtin" as const)
        : ("none" as const),
    redirectUri,
  };
}

export function parseWebAuthRedirect(
  redirectUrl: string | undefined,
  expectedState: string,
) {
  if (!redirectUrl) throw new Pause("未完成 Google 账号授权");
  let params: URLSearchParams;
  try {
    const u = new URL(redirectUrl);
    params = new URLSearchParams(
      u.hash.startsWith("#") ? u.hash.slice(1) : u.search,
    );
  } catch {
    throw new Pause("Google 授权回调地址无效");
  }
  if (params.get("state") !== expectedState)
    throw new Pause("Google 授权状态校验失败，请重试");
  const err = params.get("error");
  if (err)
    throw new Pause(
      err === "access_denied"
        ? "已取消或拒绝 Google Drive 授权"
        : "Google 授权未通过 (" + err + ")",
    );
  const accessToken = params.get("access_token") || "";
  const granted = params.get("scope");
  if (!accessToken || (granted && !granted.split(/\s+/).includes(scope)))
    throw new Pause("请勾选并授予 Google Drive 文件（drive.file）权限");
  const expiresIn = Math.max(
    60,
    Math.min(86400, Number(params.get("expires_in")) || 3600),
  );
  return {
    token: accessToken,
    expiresAt: Date.now() + (expiresIn - 60) * 1000,
  };
}

async function clearCachedTokens(customId: string) {
  if (customId)
    await chrome.storage.session
      .remove("driveWebToken:" + customId)
      .catch(() => {});
  if (chrome.runtime.getManifest().oauth2?.client_id) {
    const existing = await chrome.identity
      .getAuthToken({ interactive: false })
      .catch(() => null);
    if (existing?.token)
      await chrome.identity
        .removeCachedAuthToken({ token: existing.token })
        .catch(() => {});
  }
}

async function webAuthToken(
  clientId: string,
  interactive: boolean,
  switchAccount = false,
): Promise<string> {
  if (!(await chrome.permissions.contains({ origins: [GOOGLE_API_ORIGIN] }))) {
    throw new Pause("请在设置页点击连接以授予 Google Drive 接口访问权限");
  }
  const cacheKey = "driveWebToken:" + clientId;
  if (!switchAccount) {
    const cached = (await chrome.storage.session.get(cacheKey))[cacheKey] as
      { token: string; expiresAt: number } | undefined;
    if (cached?.token && Date.now() < cached.expiresAt) return cached.token;
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: chrome.identity.getRedirectURL("oauth2"),
    response_type: "token",
    scope,
    include_granted_scopes: "true",
    state,
    prompt: !interactive
      ? "none"
      : switchAccount
        ? "select_account consent"
        : "select_account",
  }).toString();
  let redirect: string | undefined;
  try {
    redirect = await chrome.identity.launchWebAuthFlow({
      url: authUrl.toString(),
      interactive,
    });
  } catch (e) {
    if (
      e instanceof Error &&
      /redirect_uri_mismatch|invalid_client/i.test(e.message)
    )
      throw new Pause("OAuth 客户端 ID 或回调地址不匹配，请核对配置");
    throw new Pause(
      interactive
        ? "未完成 Google 登录，请核对客户端类型（Web 应用）与回调地址"
        : "Google Drive 会话已过期，请到设置页重新连接",
    );
  }
  const parsed = parseWebAuthRedirect(redirect, state);
  await chrome.storage.session.set({ [cacheKey]: parsed });
  return parsed.token;
}

async function builtinToken(interactive: boolean, switchAccount = false) {
  if (switchAccount) await clearCachedTokens("");
  let auth: chrome.identity.GetAuthTokenResult;
  try {
    auth = await chrome.identity.getAuthToken({ interactive, scopes: [scope] });
  } catch (e) {
    if (
      e instanceof Error &&
      /bad client|invalid.client|client id/i.test(e.message)
    )
      throw new Pause(
        "Google 未识别此扩展 ID，请核对 OAuth 配置或改填自定义客户端 ID",
      );
    throw new Pause(
      interactive
        ? "未完成 Google 授权，请检查 Chrome 登录状态或 OAuth 受众设置"
        : "请重新授权 Google Drive",
    );
  }
  if (
    !auth.token ||
    (auth.grantedScopes?.length && !auth.grantedScopes.includes(scope))
  )
    throw new Pause("请重新授权 Google Drive");
  return auth.token;
}

async function token(interactive: boolean, switchAccount = false) {
  const customId = await customDriveClient();
  if (customId) return webAuthToken(customId, interactive, switchAccount);
  if (chrome.runtime.getManifest().oauth2?.client_id)
    return builtinToken(interactive, switchAccount);
  throw new Pause(
    "尚未配置 Google 客户端 ID；若仅同步预设与偏好，可直接使用上方免配置的 Chrome 账号云同步",
  );
}

export async function connectDrive(
  owner: string,
  disconnect: boolean,
  switchAccount = false,
) {
  if (owner === "local") throw new Pause("请先在用量页核对 NovelAI 账号");
  const old = await driveLink(owner);
  const customId = await customDriveClient();
  if (disconnect) {
    if (old) await put("system", key(owner), { ...old, enabled: false });
    await clearCachedTokens(customId);
    return "已断开本机连接，云端文件不会删除";
  }
  const auth = await token(true, switchAccount);
  const client = new DriveClient(auth, async () => (await active()) === owner);
  const who = await client.person();
  const root = await client.directory("root", "NovelAI");
  const folder = await client.directory(root, owner.slice(0, 12));
  if ((await active()) !== owner) throw new Pause("NovelAI 账号已切换");
  const id =
    old?.person === who.person && old.folder === folder
      ? old.id
      : crypto.randomUUID();
  await put("system", key(owner), { ...who, id, folder, enabled: true });
  await edit(owner, (u) => {
    if (!u.settings.archive.dest.includes("drive")) {
      u.settings = change({
        ...u.settings,
        archive: {
          ...u.settings.archive,
          dest: [...u.settings.archive.dest, "drive"],
        },
      });
    }
  });
  return "已连接 Google Drive（" + who.display + "），已自动启用云盘归档";
}

export async function useDrive<T>(
  owner: string,
  binding: string | undefined,
  send: (drive: DriveClient, link: DriveLink) => Promise<T>,
) {
  const l = await driveLink(owner);
  if (!l?.enabled) throw new Pause("请先连接 Google Drive");
  if (l.id !== binding)
    throw new Pause("Google Drive 目标已变更，请核对后重试");
  const customId = await customDriveClient();
  const auth = await token(false);
  const client = new DriveClient(auth, async () => {
    const current = await driveLink(owner);
    return (
      owner === (await active()) && !!current?.enabled && current.id === l.id
    );
  });
  try {
    if ((await client.person()).person !== l.person)
      throw new Pause("Google Drive 账号已变更，请核对后重试");
    return await send(client, l);
  } catch (e) {
    if (e instanceof Pause && e.message === "请重新授权 Google Drive") {
      if (customId)
        await chrome.storage.session
          .remove("driveWebToken:" + customId)
          .catch(() => {});
      else
        await chrome.identity
          .removeCachedAuthToken({ token: auth })
          .catch(() => {});
    }
    throw e;
  }
}
