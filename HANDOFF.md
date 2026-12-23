# NovelAI 绘图助手 · 开发交接

**交接版本 1.3.0**，功能基线为 [fe3a0af](https://github.com/huantingdream/novelai-chrome-assistant/commit/fe3a0af)。本次交接只调整文档、开发目录和本地文件管理，运行时版本不变。后续开发以当前 Git 记录为准。

## 一分钟接手

- 这是面向 NovelAI 生图页的非官方 Chrome 侧栏助手。界面使用中文。扩展独立运行，没有后台服务或自建账号系统。
- 当前可用功能包括预设、按字段应用、画风和质量词拆分、原图归档、余量与消耗统计、JSON 迁移、Google Drive 及 WebDAV 同步。用户尤其在意保留网页草稿、避免额外消耗、PNG 能重新导入参数。
- 已在本机启用本地目录和 Google Drive 图片归档，另已开启保存过的预设、偏好和统计同步。每台设备独立授权目录与网盘。不要把真实账号当成测试夹具。
- 本机使用原路径的开发者模式扩展，开发目录已经迁移。**先查看本机的 `HANDOFF.local.md`，不要直接把新仓库的 dist 加载到日常 Chrome。**
- [开发约定](AGENTS.md) 说明工作方式，[用户说明](README.md) 说明安装和使用，[验收记录](ACCEPTANCE.md) 列出每次测试覆盖的真实范围。尚无用户指定的下一个功能。Story 仅预留。

## 修改时从哪里入手

| 场景 | 关键文件及职责 |
| --- | --- |
| 构建与入口 | `public/manifest.json` 注册侧栏和两种脚本环境。`scripts/build.mjs` 构建页面、worker、content、bridge，按本机配置注入 OAuth。`scripts/package.mjs` 只收集被引用的文件。 |
| 侧栏与通信 | `src/panel.tsx` 管理预设、用量、任务、设置。`src/client.ts` 封装消息，`src/worker.ts` 分流扩展消息和网页消息。`src/attach.ts` 负责已有标签页连接与后台核对。 |
| 提示词 | `src/model.ts` 定义字段、保存与应用范围、修订记录。`src/prompt.ts` 和 `src/prompt-ui.tsx` 实现拆分与手工调整。`src/compose.ts` 负责拼接，`src/dom.ts` 读写编辑器与表单，`src/content.ts` 处理自动应用及用户操作。 |
| 生成与归档 | `src/bridge.ts` 在 MAIN 世界观察站点响应副本。`src/wire.ts` 过滤来源和解包。`src/export.ts` 保留或还原带参数 PNG。`src/queue.ts` 负责批次、图片分块、各目标任务、失败重试与临时数据回收。`src/paths.ts` 生成安全路径。 |
| 账号与消耗 | `src/monitor.ts` 切换账号与提醒，`src/trial.ts` 合并带时间的试用次数，`src/usage.ts` 按时区汇总批次，`src/usage-ui.tsx` 展示。 |
| 迁移与冲突 | `src/transfer.ts` 校验和计算导入结果，`src/import-store.ts` 事务写入，`src/transfer-ui.tsx` 预览与开关。`src/merge.ts` 处理版本关系和冲突，`src/sync.ts` 复用接收逻辑并执行 WebDAV 同步。 |
| 云端目标 | `src/drive-auth.ts` 验证 Google 身份与绑定，`src/drive.ts` 调用 Drive API，`src/drive-data.ts` 交换快照，`src/drive-sync.ts` 管理开关、状态和串行同步。`src/dav.ts` 与 `src/vault.ts` 管理 WebDAV 和凭据。设置界面见 `archive-ui.tsx`、`dav-ui.tsx`。 |
| 后续 Story | `src/features.ts` 有独立的禁用项。未来需明确页面、数据范围、授权与测试，再增加对应适配。 |

## 容易引入回归的行为

1. **重新连接**。打开侧栏会尝试挂接已有生图页。核对账号时通过临时后台页观察站点正常返回的信息，保留原页。脚本重新注入须保持幂等。一次真实点击或快捷键最多触发一次生成，不能由计时器发图。
2. **提示词拆分**。主体、画风、质量词是插件的可编辑分类。保护括号、权重、分隔符和原始顺序。未勾选保存的内容须在 `snapshot()` 中清除。保存字段和默认应用字段分开。已有草稿默认保留。
3. **PNG 归档**。原生 PNG 保持字节。站点返回受支持的 WebP 时，还原像素和参数文本块，避免只改扩展名或用普通截图替代。无法可靠获取完整原图时提示原生下载。全局规则可被单套预设覆盖。
4. **计数**。网页可见的 Free Trial 与余额分开处理，未知值保留未知。防止旧标签页覆盖新计数。多张图写入多个目标时，每个批次只有一条统计，消耗来自页面报价，不能按文件数量乘算。
5. **账号切换**。`src/db.ts` 使用 IndexedDB 的 `novelai-studio` v1。用户、事件、任务、图片、连接和冲突分别存于 `users`、`events`、`jobs`、`photos`、`system`、`conflicts`。当前账号保存在 `chrome.storage.session`。未识别时进入 `local`，暂停账号云同步。切换后不得把积压图片写入另一账号。

## 备份与云同步的区别

- 导出的明文 JSON 具有 `kind=novelai-assistant`、`version=1`。包含已保存的有效预设、全局偏好、统计及选中项。导入可预览并选择部分数据，选中项默认不恢复。同名可保留两份、跳过或更新。跨账号需明确确认且不合并统计。单份上限 24 MiB、5,000 套预设、150,000 批事件。
- 同步快照为 `schema=1`，按需携带预设与偏好、统计两类。删除标记参与合并，当前选择留在各设备。连接授权、密码、令牌、目录句柄、原图和网页草稿均不进入这些文件。图片归档和数据同步分别开启，PNG 本身可能包含提示词。
- Drive 使用 `drive.file`，在 `NovelAI/<账号摘要前缀>/` 下各设备只更新自己的 `nai-sync-v1-<设备编号>.json`。读取各端快照，检查账号与版本，按修订历史合并。单次 Drive 快照总量上限 64 MiB。WebDAV 在独立的账号同步目录中使用条件写入。两者与导入共用 `data-sync` 锁。
- Chrome 运行且账号已识别时，定时任务约每 5 分钟执行。同步冲突在「任务」对比处理。错误暂停时先看状态、账号与目标绑定，再手动同步。停止同步会保留既有云端数据。两种服务都启用时，合并后的内容可能被同步到两端。

## 验证与发布

先执行 [AGENTS.md](AGENTS.md) 的检查命令。使用全新的输出目录，构建不会自动更新原机的已安装版本。以下两种打包命令都会写入 `artifacts/novelai-chrome-assistant.zip`，执行下一种前先核对并另存前一种需要留存的包。

```sh
NAI_OUT=build-test/device npm run package
NAI_PORTABLE=1 NAI_OUT=build-test/portable npm run package
```

- 普通构建读取 `NAI_GOOGLE_CLIENT_ID` 或 `google-client.local`。无配置可做离线测试，Drive 不可用。本机客户端与安装路径对应的扩展 ID 绑定。
- 固定 ID 版读取 `google-portable.local` 的公钥和独立客户端 ID。用于另一台电脑。两份配置都不进入 Git，公共仓库克隆不包含它们。切勿加入客户端密钥或访问令牌。打包后检查版本、权限、ID、资源引用和 ZIP 完整性，再在隔离浏览器中测试解压目录。
- `tests/browser.mjs` 默认使用合成页面、临时浏览器配置和全新用户空间。支持 `EXT_DIR`、`EXPECT_EXT_ID`、`CHROME_BIN`、`TEST_DAV=1`。`LIVE_NAI=1` 会访问真实公开站点，正常离线回归不需要它。
- 1.3.0 已通过 45 项单测、隔离 Chrome 换机导入、HTTPS WebDAV 回归与本机真实 Drive 首次写入及读回。模拟 Drive 验证两端合并与并发保护。真实第二台电脑的跨客户端登录和读写未实测。真实 Drive 旧版图片上传与后续 PNG 离线回放是两组证据，详见验收记录。

## 建议优先验证的场景

1. 具备第二台设备和授权时，在同一 NovelAI 与 Google 账号下加载固定 ID 包，确认看到同一归档目录。用可识别的合成预设验证双向修改、冲突、统计去重以及断开连接。若两端可见目录不同，先检查 OAuth 项目、账号与目录绑定，保留两端数据。
2. 站点更新后，优先检查编辑器选择器、角色顺序、试用计数与 PNG 元数据。先补合成用例，避免把用户原稿或生成图放进测试。
3. 新功能涉及备份或同步时，同步考虑旧版快照、关闭其中一类同步、切换账号、服务中断和回滚，再更新对应验收记录。
