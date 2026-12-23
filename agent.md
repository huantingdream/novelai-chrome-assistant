# 给下一位开发者

这是 NovelAI 绘图助手的接手入口。请在仓库根目录打开项目。

1. 阅读 [AGENTS.md](AGENTS.md) 中的开发和数据保护约定。
2. 阅读 [HANDOFF.md](HANDOFF.md)，了解功能现状、代码入口、验证步骤和未实测部分。当前开发机另有不入库的 `HANDOFF.local.md`，记录已安装扩展的路径与更新方法。
3. 运行 `git status -sb` 和 `git log -3 --oneline`，以实际代码为准。不要因接手而刷新用户页面、重载扩展、生成图片或更改云端数据。

使用 Gemini CLI 时，仓库根目录的 [GEMINI.md](GEMINI.md) 会引入共享约定与交接文档。在网页版对话里，可把下面这段和这两份文档一起交给 Gemini。

> 请接手 NovelAI 绘图助手。先阅读 AGENTS.md、HANDOFF.md 和可用的本机说明，确认当前版本、代码入口和验证边界，用中文简述接手状态。保留原网页草稿和正在使用的 Chrome 扩展，等我给出下一个功能需求。
