import { active, get, put } from "./db.ts";
import { Pause } from "./dav.ts";
import { DriveClient, scope, type DriveLink } from "./drive.ts";
const key = (owner: string) => owner + "/drive";
export const driveLink = (owner: string) =>
  get<DriveLink | undefined>("system", key(owner));
async function token(interactive: boolean) {
  if (!chrome.runtime.getManifest().oauth2?.client_id)
    throw new Pause("当前构建尚未配置 Google 客户端 ID");
  let auth: chrome.identity.GetAuthTokenResult;
  try {
    auth = await chrome.identity.getAuthToken({ interactive, scopes: [scope] });
  } catch (e) {
    if (
      e instanceof Error &&
      /bad client|invalid.client|client id/i.test(e.message)
    )
      throw new Pause("Google 未识别此扩展 ID，请核对 OAuth 配置");
    throw new Pause(
      interactive
        ? "未完成 Google 授权，请检查 Chrome 登录状态和测试用户"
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
export async function connectDrive(owner: string, disconnect: boolean) {
  if (owner === "local") throw new Pause("请先在用量页核对 NovelAI 账号");
  const old = await driveLink(owner);
  if (disconnect) {
    if (old) await put("system", key(owner), { ...old, enabled: false });
    return "已断开本机连接，云端文件不会删除";
  }
  const auth = await token(true);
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
  return "已连接 Google Drive，请勾选归档位置并保存偏好";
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
    if (e instanceof Pause && e.message === "请重新授权 Google Drive")
      await chrome.identity.removeCachedAuthToken({ token: auth });
    throw e;
  }
}
