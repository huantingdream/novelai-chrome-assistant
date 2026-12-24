# NovelAI 绘图助手 · 开发约定

适用于整个仓库。用中文与用户沟通。开始前读 [HANDOFF.md](HANDOFF.md)，在当前开发机还要读本地的 `HANDOFF.local.md`（若存在）。[README.md](README.md) 面向使用者，[ACCEPTANCE.md](ACCEPTANCE.md) 记录分版本验收。

## 接手第一步

1. 在仓库根目录运行 `git status -sb`、`git log -3 --oneline` 和 `node -v`。确认分支、未提交修改及运行环境。已有用户改动要保留。
2. 只收到交接请求时，先说明已掌握的版本、待验证项和风险。按用户下一条具体需求开发，建议清单不代表授权执行。
3. 项目是桌面 Chrome 116+ 的 Manifest V3 扩展。使用 TypeScript、React、Vite 和 npm，Node.js 最低 22.18。修改源码及测试，构建产物由脚本生成。

## 用户数据与操作边界

- 保留当前 NovelAI 页和未保存草稿。不要刷新、关闭、导航离开、回填或试点生成按钮。测试优先使用临时 Chrome 配置及合成页面。真实生成要单独确认账号、额度和内容，以前的一次测试额度已使用。
- 安装、重载或更换扩展前核对用户意图、当前 ID、加载路径和未保存的侧栏编辑。免刷新重连走 `attach.ts`，账号不明时用「用量 → 核对账号」。不要卸载旧扩展、清空站点数据或从新路径另装一份来修复登录。
- 主世界脚本仅观察白名单响应，避免收集请求正文、登录凭据或无关页面数据。来自网页的消息不可信。导入导出、目录授权、网盘及账号操作须在扩展端校验来源和当前账号。对异步写入复核账号和目标绑定。
- 仅在用户明确授权的范围内写入真实网盘。已有同步授权不覆盖调试上传、覆盖云端文件、删除文件或扩大 OAuth 范围。不要把个人配置、真实提示词、账号标识、浏览器配置、截图、原图、授权信息或备份放进公开仓库和日志。
- 保持 PNG 参数可导回、试用次数与 Anlas 分离、统计按批次去重、跨账号隔离和冲突可恢复。改动持久化格式要考虑旧记录、双版本客户端及失败回退。Story 当前禁用，未收到具体需求前不采集正文。

## 开发和验证

在独立输出目录构建，避免覆盖 Chrome 正在使用的目录。依赖未安装或锁文件变化时运行 `npm ci`。下面是代码改动的常用检查。

```sh
npm run check
npm test
NAI_OUT=build-test/dev npm run build
EXT_DIR=build-test/dev npm run e2e
```

- 如未安装 Playwright Chromium，使用 `npx playwright install chromium` 或设置 `CHROME_BIN` 指向 Chrome for Testing 可执行文件。涉及存储、账号、队列或同步时加跑 `EXT_DIR=build-test/dev TEST_DAV=1 npm run e2e`，需要 OpenSSL。
- 使用现有 Prettier 格式，只格式化改动文件。新增行为附回归测试。交付说明区分单测、模拟接口、隔离 Chrome 和真实账号结果，列出未验证项。
- 发布时同步修改 `package.json`、`package-lock.json` 和 `public/manifest.json` 的版本。检查权限差异、客户端配置、打包清单和升级路径。普通包与固定 ID 包的区别见交接文档。
- **验收通过后自动发布到本机目录**：测试阶段始终先用 `NAI_OUT=build-test/dev` 隔离验证，不要把未通过测试的半成品写入 `dist/`；但完成功能/修复、版本号同步且全部检查与 E2E 回归通过后，若当前开发机存在 `HANDOFF.local.md` 中的本机更新流程及构建配置，直接自动执行固定 ID 构建以更新 `dist/` 并生成对应版本的 `releases/*-portable.zip`（无需每次向用户二次询问），并在交付说明中提示用户到 `chrome://extensions/` 点击重新加载。

## Git 与收尾

该仓库公开。按用户既有的自动提交、推送要求工作，提交前逐项检查暂存文件、`git diff --cached --check` 和敏感信息。使用明确路径暂存，避免强推或覆盖已有改动。推送后核对远端提交。功能或验证范围变化时更新 README、验收记录与交接状态。

只清理本次创建且已无用途的构建、测试配置、样本和临时服务。保留在用安装目录、用户归档、有效发布包、本机 OAuth 配置及必要的回退资料。
