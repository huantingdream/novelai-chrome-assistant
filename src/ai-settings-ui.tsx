import { useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import {
  AI_PROTOCOL_LABELS,
  AI_PROVIDER_PRESETS,
  aiOriginPattern,
  isLocalAiHost,
  normalizeAiBaseUrl,
  type AiProfileView,
  type AiProtocol,
  type AiProviderPreset,
} from "./ai.ts";
import { api, type State } from "./client.ts";
import type { Run } from "./panel.tsx";

export async function ensureAiHostPermission(
  baseUrl: string,
  protocol?: AiProtocol,
): Promise<string> {
  const normalized = normalizeAiBaseUrl(baseUrl, protocol);
  const pattern = aiOriginPattern(normalized);
  if (!(await chrome.permissions.contains({ origins: [pattern] }))) {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      throw Error(`未授予访问 ${pattern} 的网络权限，已取消操作`);
    }
  }
  return normalized;
}

interface FormState {
  id?: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey: string;
  hasExistingKey: boolean;
  rememberKey: boolean;
  temperature: string;
  customSystemPrompt: string;
}

function emptyForm(
  preset: AiProviderPreset = AI_PROVIDER_PRESETS[0],
): FormState {
  return {
    name: preset.label,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    model: preset.model,
    apiKey: "",
    hasExistingKey: false,
    rememberKey: true,
    temperature: "0.7",
    customSystemPrompt: "",
  };
}

function formFromProfile(p: AiProfileView): FormState {
  return {
    id: p.id,
    name: p.name,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    model: p.model,
    apiKey: "",
    hasExistingKey: p.hasKey,
    rememberKey: p.rememberKey,
    temperature: String(p.temperature ?? 0.7),
    customSystemPrompt: p.customSystemPrompt ?? "",
  };
}

export function AiSettings({
  state,
  run,
  onGoWorkbench,
}: {
  state: State;
  run: Run;
  onGoWorkbench?: () => void;
}) {
  const profiles: AiProfileView[] = state.ai?.profiles ?? [];
  const activeId: string = state.ai?.activeId ?? "";
  const aiSync = state.ai?.sync ?? {
    enabled: true,
    rememberPassphrase: true,
    hasPassphrase: false,
    hasPendingRemote: false,
    status: null,
  };
  const [editing, setEditing] = useState<FormState | null>(
    profiles.length === 0 && !aiSync.hasPendingRemote ? emptyForm() : null,
  );
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [testNote, setTestNote] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [syncPass, setSyncPass] = useState("");
  const [showSyncPass, setShowSyncPass] = useState(false);
  const [rememberSyncPass, setRememberSyncPass] = useState(
    aiSync.rememberPassphrase,
  );
  const [forceResetCloud, setForceResetCloud] = useState(false);

  const activeChannels = [
    state.chromeSync?.enabled ? "Chrome 同步" : "",
    state.driveSync?.config ? "Google Drive" : "",
    state.link?.config ? "WebDAV" : "",
  ].filter(Boolean);

  const isLocalForm = (() => {
    if (!editing?.baseUrl.trim()) return false;
    try {
      return isLocalAiHost(new URL(editing.baseUrl.trim()).hostname);
    } catch {
      return false;
    }
  })();

  const applyTemplate = (tpl: AiProviderPreset) => {
    setTestNote(null);
    setModels([]);
    setEditing((prev) => ({
      ...(prev ?? emptyForm(tpl)),
      name:
        !prev?.name ||
        AI_PROVIDER_PRESETS.some((x) => x.label === prev.name.trim())
          ? tpl.label
          : prev.name,
      protocol: tpl.protocol,
      baseUrl: tpl.baseUrl,
      model: tpl.model,
    }));
  };

  const handleTest = () => {
    if (!editing) return;
    run(async () => {
      setTestNote(null);
      const baseUrl = await ensureAiHostPermission(
        editing.baseUrl,
        editing.protocol,
      );
      try {
        const res = await api<{
          ok: boolean;
          elapsedMs: number;
          reply: string;
        }>("aiTest", {
          id: editing.id,
          protocol: editing.protocol,
          baseUrl,
          model: editing.model.trim(),
          apiKey: editing.apiKey.trim(),
        });
        const msg = `连接成功 · ${res.elapsedMs}ms（回复：${res.reply}）`;
        setTestNote({ ok: true, text: msg });
        return msg;
      } catch (e: any) {
        setTestNote({ ok: false, text: e?.message || "连接测试失败" });
        throw e;
      }
    });
  };

  const handleFetchModels = () => {
    if (!editing) return;
    run(async () => {
      const baseUrl = await ensureAiHostPermission(
        editing.baseUrl,
        editing.protocol,
      );
      const list = await api<string[]>("aiModels", {
        id: editing.id,
        protocol: editing.protocol,
        baseUrl,
        apiKey: editing.apiKey.trim(),
      });
      setModels(list);
      return `已拉取 ${list.length} 个可用模型`;
    });
  };

  const handleSave = () => {
    if (!editing) return;
    run(async () => {
      if (!editing.name.trim()) throw Error("请填写配置名称");
      if (!editing.model.trim()) throw Error("请填写模型名称");
      const baseUrl = normalizeAiBaseUrl(editing.baseUrl, editing.protocol);
      const tempNum = Number(editing.temperature);
      await api("aiSaveProfile", {
        id: editing.id,
        name: editing.name.trim(),
        protocol: editing.protocol,
        baseUrl,
        model: editing.model.trim(),
        apiKey: editing.apiKey.trim() || undefined,
        rememberKey: editing.rememberKey,
        temperature:
          editing.temperature.trim() && Number.isFinite(tempNum)
            ? tempNum
            : 0.7,
        customSystemPrompt: editing.customSystemPrompt.trim(),
        setActive: !editing.id || editing.id === activeId,
      });
      setEditing(null);
      setModels([]);
      setTestNote(null);
      setShowKey(false);
      return "AI 配置已保存";
    });
  };

  return (
    <>
      <section>
        <div className="section-head">
          <h3>
            <Bot style={{ verticalAlign: "-2px", marginRight: 5 }} />
            AI 提示词助手接口
          </h3>
          <span className={"tag-pill " + (profiles.length ? "mint" : "amber")}>
            {profiles.length ? `已配 ${profiles.length} 组` : "未配置"}
          </span>
        </div>
        <p>
          支持 OpenAI 兼容（DeepSeek / OpenAI / Grok (xAI) / OpenRouter /
          硅基流动 / 中转站 / 本地 Ollama）及 Gemini、Claude
          原生协议，用于将自然语言自动转换为 NovelAI V4 / V4.5 / V5 提示词。
        </p>

        {profiles.length > 0 && (
          <div className="ai-profile-list">
            {profiles.map((p) => {
              const isActive = p.id === activeId;
              const local = (() => {
                try {
                  return isLocalAiHost(new URL(p.baseUrl).hostname);
                } catch {
                  return false;
                }
              })();
              return (
                <article
                  key={p.id}
                  className={"ai-profile-card" + (isActive ? " active" : "")}
                >
                  <div className="row card-head">
                    <div className="grow">
                      <div className="row" style={{ gap: 6 }}>
                        <strong>{p.name}</strong>
                        {isActive && (
                          <span className="tag-pill mint">当前</span>
                        )}
                        <span className="tag-pill">
                          {AI_PROTOCOL_LABELS[p.protocol]}
                        </span>
                      </div>
                      <small className="ai-profile-sub">
                        {p.model} ·{" "}
                        {local && !p.hasKey
                          ? "本地免密"
                          : p.hasKey
                            ? p.rememberKey
                              ? "密钥已加密"
                              : "仅本次会话"
                            : "缺少密钥"}
                      </small>
                    </div>
                    <div className="preset-actions">
                      {!isActive && (
                        <button
                          type="button"
                          className="tonal"
                          onClick={() =>
                            run(async () => {
                              await api("aiSelectProfile", { id: p.id });
                              return `已切换至「${p.name}」`;
                            })
                          }
                        >
                          使用
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon"
                        title="编辑配置"
                        aria-label={`编辑 ${p.name}`}
                        onClick={() => {
                          setTestNote(null);
                          setModels([]);
                          setShowKey(false);
                          setShowAdvanced(Boolean(p.customSystemPrompt));
                          setEditing(formFromProfile(p));
                        }}
                      >
                        <Pencil />
                      </button>
                      <button
                        type="button"
                        className={
                          confirmDeleteId === p.id
                            ? "danger-confirm"
                            : "icon danger"
                        }
                        title="删除配置"
                        aria-label={`删除 ${p.name}`}
                        onClick={() => {
                          if (confirmDeleteId !== p.id) {
                            setConfirmDeleteId(p.id);
                            return;
                          }
                          setConfirmDeleteId(null);
                          run(async () => {
                            await api("aiDeleteProfile", { id: p.id });
                            if (editing?.id === p.id) setEditing(null);
                            return `已删除「${p.name}」`;
                          });
                        }}
                      >
                        {confirmDeleteId === p.id ? "确认删除" : <Trash2 />}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="row wrap" style={{ marginBottom: 0 }}>
          {!editing && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                setTestNote(null);
                setModels([]);
                setShowKey(false);
                setShowAdvanced(false);
                setEditing(emptyForm());
              }}
            >
              <Plus />
              添加 AI 配置
            </button>
          )}
          {profiles.length > 0 && onGoWorkbench && (
            <button type="button" className="tonal" onClick={onGoWorkbench}>
              <Sparkles />去 AI 转换工作台
            </button>
          )}
        </div>
      </section>

      {editing && (
        <section>
          <div className="section-head">
            <h3>{editing.id ? "编辑 AI 配置" : "添加 AI 配置"}</h3>
            <small>按需授权对应主机</small>
          </div>

          <small style={{ display: "block", marginBottom: 6 }}>
            快速填入常用服务模板：
          </small>
          <div className="ai-tpl-bar">
            {AI_PROVIDER_PRESETS.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className={
                  "pill-tab" +
                  (editing.baseUrl === tpl.baseUrl &&
                  editing.protocol === tpl.protocol
                    ? " on"
                    : "")
                }
                onClick={() => applyTemplate(tpl)}
              >
                {tpl.label}
              </button>
            ))}
          </div>

          <div className="cols">
            <label>
              配置名称
              <input
                placeholder="如 DeepSeek / Grok (xAI) / 本地 Ollama"
                value={editing.name}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
            </label>
            <label>
              接口协议
              <select
                value={editing.protocol}
                onChange={(e) => {
                  const protocol = e.target.value as AiProtocol;
                  const fallbackUrl =
                    protocol === "gemini"
                      ? "https://generativelanguage.googleapis.com/v1beta"
                      : protocol === "claude"
                        ? "https://api.anthropic.com/v1"
                        : "https://api.openai.com/v1";
                  const shouldSwapUrl =
                    !editing.baseUrl.trim() ||
                    AI_PROVIDER_PRESETS.some(
                      (p) => p.baseUrl === editing.baseUrl.trim(),
                    );
                  setEditing({
                    ...editing,
                    protocol,
                    ...(shouldSwapUrl ? { baseUrl: fallbackUrl } : {}),
                  });
                }}
              >
                <option value="openai">OpenAI 兼容</option>
                <option value="gemini">Google Gemini 原生</option>
                <option value="claude">Anthropic Claude 原生</option>
              </select>
            </label>
          </div>

          <label>
            接口地址 (Base URL)
            <input
              placeholder={
                editing.protocol === "gemini"
                  ? "https://generativelanguage.googleapis.com/v1beta"
                  : editing.protocol === "claude"
                    ? "https://api.anthropic.com/v1"
                    : "https://api.openai.com/v1"
              }
              value={editing.baseUrl}
              onChange={(e) =>
                setEditing({ ...editing, baseUrl: e.target.value })
              }
            />
          </label>

          <div className="ai-input-group">
            <label htmlFor="ai-api-key">
              API Key {isLocalForm ? "（本地模型可留空）" : ""}
            </label>
            <div className="ai-key-row">
              <input
                id="ai-api-key"
                type={showKey ? "text" : "password"}
                autoComplete="off"
                placeholder={
                  editing.hasExistingKey
                    ? "已保存密钥（留空保持不变）"
                    : isLocalForm
                      ? "可选，Ollama 等本地接口通常无需填写"
                      : /api\.(?:x\.ai|grok\.com)/i.test(editing.baseUrl)
                        ? "xai-..."
                        : "sk-..."
                }
                value={editing.apiKey}
                onChange={(e) =>
                  setEditing({ ...editing, apiKey: e.target.value })
                }
              />
              <button
                type="button"
                className="icon"
                aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                title={showKey ? "隐藏" : "显示"}
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </div>

          <div className="ai-input-group">
            <label htmlFor="ai-model-name">模型名称</label>
            <div className="ai-key-row">
              <input
                id="ai-model-name"
                placeholder="如 deepseek-chat / grok-4.20-non-reasoning / gemini-2.5-flash"
                value={editing.model}
                onChange={(e) =>
                  setEditing({ ...editing, model: e.target.value })
                }
              />
              <button
                type="button"
                className="tonal"
                title="从当前接口拉取模型列表"
                onClick={handleFetchModels}
              >
                <RefreshCw />
                拉取
              </button>
            </div>
          </div>

          {models.length > 0 && (
            <label>
              选择已拉取的模型（共 {models.length} 个）
              <select
                value={models.includes(editing.model) ? editing.model : ""}
                onChange={(e) => {
                  if (e.target.value)
                    setEditing({ ...editing, model: e.target.value });
                }}
              >
                <option value="">-- 点击选择填入上方模型名 --</option>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="row" style={{ marginTop: 8, marginBottom: 6 }}>
            <input
              type="checkbox"
              checked={editing.rememberKey}
              onChange={(e) =>
                setEditing({ ...editing, rememberKey: e.target.checked })
              }
            />
            记住 API Key（本机加密存储；取消则关闭浏览器后清除）
          </label>

          <button
            type="button"
            className="link"
            style={{ padding: "4px 0", marginBottom: 4 }}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            {showAdvanced ? <ChevronDown /> : <ChevronRight />}
            高级选项（温度与自定义附加指令）
          </button>

          {showAdvanced && (
            <div className="ai-advanced-box">
              <label>
                创造性 Temperature (0 ~ 2)
                <input
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  value={editing.temperature}
                  onChange={(e) =>
                    setEditing({ ...editing, temperature: e.target.value })
                  }
                />
              </label>
              <label>
                附加系统指令（可选，每次转换时追加给 AI）
                <textarea
                  rows={3}
                  placeholder="例如：偏好电影光影与细腻发丝描绘；人物避免使用画师名标签"
                  value={editing.customSystemPrompt}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      customSystemPrompt: e.target.value,
                    })
                  }
                />
              </label>
            </div>
          )}

          {testNote && (
            <div className={"ai-test-banner" + (testNote.ok ? " ok" : " err")}>
              {testNote.ok ? <Check /> : <Zap />}
              <span>{testNote.text}</span>
            </div>
          )}

          <div className="row wrap" style={{ marginBottom: 0 }}>
            <button type="button" onClick={handleTest}>
              <Zap />
              测试连接
            </button>
            <button type="button" className="primary" onClick={handleSave}>
              <Check />
              保存配置
            </button>
            {profiles.length > 0 && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  setEditing(null);
                  setTestNote(null);
                  setModels([]);
                }}
              >
                取消
              </button>
            )}
          </div>
        </section>
      )}

      <section>
        <div className="section-head">
          <h3>
            <Lock style={{ verticalAlign: "-2px", marginRight: 5 }} />
            AI 配置与密钥跨设备加密同步
          </h3>
          <span
            className={
              "tag-pill " +
              (!aiSync.enabled
                ? ""
                : aiSync.hasPendingRemote
                  ? "amber"
                  : aiSync.hasPassphrase
                    ? "mint"
                    : "amber")
            }
          >
            {!aiSync.enabled
              ? "已关闭"
              : aiSync.hasPendingRemote
                ? "待口令解锁"
                : aiSync.hasPassphrase
                  ? "已加密开启"
                  : "待设口令"}
          </span>
        </div>

        <label className="row" style={{ marginTop: 6, marginBottom: 8 }}>
          <input
            type="checkbox"
            checked={aiSync.enabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              run(async () =>
                api<string>("aiSetSync", {
                  owner: state.owner,
                  enabled,
                }),
              );
            }}
          />
          开启 AI 配置与 API Key 跨设备同步（关闭不删除本机配置）
        </label>

        {aiSync.enabled && (
          <>
            <p style={{ marginBottom: 8 }}>
              使用你设置的同步口令经 <code>PBKDF2 + AES-256-GCM</code>{" "}
              端到端加密后，自动跟随已开启的云端渠道同步（云端不存明文 Key）。
            </p>
            <div className="ai-sync-channels">
              <Cloud />
              <span>
                {activeChannels.length
                  ? `当前同步渠道：${activeChannels.join(" · ")}`
                  : "尚未开启任何云端同步，请到「设置 → 同步」开启 Chrome / Drive / WebDAV"}
              </span>
            </div>

            {aiSync.status && (
              <div
                className={
                  "ai-test-banner " +
                  (aiSync.status.state === "ok" ? "ok" : "err")
                }
              >
                {aiSync.status.state === "ok" ? <Check /> : <KeyRound />}
                <span>{aiSync.status.message}</span>
              </div>
            )}

            <div className="ai-input-group">
              <label htmlFor="ai-sync-pass">
                端到端加密同步口令（各设备填写相同口令，至少 6 位）
              </label>
              <div className="ai-key-row">
                <input
                  id="ai-sync-pass"
                  type={showSyncPass ? "text" : "password"}
                  autoComplete="off"
                  placeholder={
                    aiSync.hasPendingRemote
                      ? "输入其他设备设置的同步口令以解锁云端配置"
                      : aiSync.hasPassphrase
                        ? "已设置同步口令（输入新口令可更换）"
                        : "设置同步口令（至少 6 位）"
                  }
                  value={syncPass}
                  onChange={(e) => setSyncPass(e.target.value)}
                />
                <button
                  type="button"
                  className="icon"
                  aria-label={showSyncPass ? "隐藏同步口令" : "显示同步口令"}
                  onClick={() => setShowSyncPass((v) => !v)}
                >
                  {showSyncPass ? <EyeOff /> : <Eye />}
                </button>
              </div>
            </div>

            <label className="row" style={{ marginTop: 8, marginBottom: 4 }}>
              <input
                type="checkbox"
                checked={rememberSyncPass}
                onChange={(e) => setRememberSyncPass(e.target.checked)}
              />
              在本机记住同步口令（AES-GCM 加密；取消则重启后需重新输入）
            </label>

            {aiSync.hasPendingRemote && (
              <label className="row" style={{ marginTop: 4, marginBottom: 4 }}>
                <input
                  type="checkbox"
                  checked={forceResetCloud}
                  onChange={(e) => setForceResetCloud(e.target.checked)}
                />
                忘记旧口令：使用新口令覆盖云端旧 AI 密文
              </label>
            )}

            <div className="row wrap" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className="primary"
                onClick={() =>
                  run(async () => {
                    const msg = await api<string>("aiSetSync", {
                      owner: state.owner,
                      enabled: true,
                      passphrase: syncPass.trim() || undefined,
                      rememberPassphrase: rememberSyncPass,
                      forceReset: forceResetCloud,
                      syncNow:
                        state.owner !== "local" && activeChannels.length > 0,
                    });
                    setSyncPass("");
                    setForceResetCloud(false);
                    return msg;
                  })
                }
              >
                <KeyRound />
                {aiSync.hasPendingRemote
                  ? "解锁并合并"
                  : aiSync.hasPassphrase
                    ? "保存口令设置"
                    : "保存口令并启用"}
              </button>
              {aiSync.hasPassphrase && activeChannels.length > 0 && (
                <button
                  type="button"
                  className="tonal"
                  onClick={() =>
                    run(async () =>
                      api<string>("aiSyncNow", { owner: state.owner }),
                    )
                  }
                >
                  <RefreshCw />
                  立即同步
                </button>
              )}
              {aiSync.hasPassphrase && (
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    run(async () => {
                      const msg = await api<string>("aiSetSync", {
                        owner: state.owner,
                        clearPassphrase: true,
                      });
                      setSyncPass("");
                      return msg;
                    })
                  }
                >
                  忘记口令
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <small className="ai-privacy-note">
        <ShieldCheck />
        本机 API Key 与同步口令均采用 Web Crypto AES-GCM 保护；普通 JSON
        备份导出绝不包含任何 AI API Key 或同步口令。开启 AI 同步后，云端仅存储
        PBKDF2 + AES-256-GCM 密文。
      </small>
    </>
  );
}
