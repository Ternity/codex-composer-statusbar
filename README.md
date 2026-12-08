# Codex Composer Statusbar

Windows 上的 Codex Desktop 输入框状态栏，显示最近可计时输出速度、会话轮次与步数、缓存命中率、按模型设置单价的估算费用，以及 Codex 原生上下文圆环旁的已用百分比。鼠标悬停可查看详情和折叠的计价设置；按 `Ctrl+Alt+Shift+U` 显示或隐藏。

这是基于 [xyqmbyl/codex-statusbar](https://github.com/xyqmbyl/codex-statusbar) 的非官方修改，**不是 Codex 原生插件**。它使用本机 Chrome DevTools 调试端口注入界面，Codex 更新后可能失效。端口仅监听 `127.0.0.1`，但本机其他进程可能连接它并操作 Codex 窗口。

## 界面预览

状态栏位于输入框底部，依次显示预估费用、最近输出速度、轮数与步数、缓存命中率和上下文已用比例；原生上下文圆环保留在百分比右侧。

![Codex 输入框底部的状态栏](docs/images/composer.png)

鼠标移到状态栏的任意指标上，会显示同一张会话统计面板。面板汇总上下文、速度、缓存和估算费用，并提供显示与隐藏快捷键。

![鼠标悬停时的会话统计面板](docs/images/statistics.png)

展开面板底部的计价设置，可以按模型分别填写四种单价。

![展开后的模型计价设置](docs/images/pricing.png)

截图中的价格已清空，部分统计文字为示例；具体外观和数值会随模型、窗口宽度和主题变化。

## 安装

需要 Windows 10/11、Microsoft Store 版 Codex Desktop、Node.js 22+ 和 PowerShell 7。下载或克隆仓库到长期保留的位置，在 PowerShell 中进入该目录后执行：

```powershell
pwsh -NoProfile -File .\install.ps1
```

从开始菜单运行 **Codex 状态栏**。原有 Codex 入口不变；请通过新入口启动。若 Codex 已通过原入口启动，须彻底退出后再运行新入口。安装器不会覆盖同名快捷方式，不设置开机自启。

关闭 Codex 的调试连接后，状态栏进程会尝试在约 15 秒后退出；仅关闭窗口但 Codex 仍在后台时，进程可能继续运行。自启与退出行为会因 Codex 版本而异，首次使用请自行验证。

## 价格和数据

将鼠标移到状态栏，展开“计价设置”，选择模型并填写输入、输出、缓存读取、缓存创建的人民币价格（元/百万 Token）。价格存储在 Codex 本地网页存储中；请自行备份。缓存创建量取自 Codex 日志，缺失时不估价；记录为 0 也不能证明中转站没有缓存创建费用。

费用把整段会话按当前模型的当前单价估算，不等于实际账单；模型切换、价格变化或中转站计费口径不同都会造成偏差。状态栏根据界面中选中的本地会话读取对应数据；无法确认当前会话时会隐藏，避免显示其他会话的数据。该识别方式依赖 Codex 界面结构，在侧边栏隐藏、远程会话或 Codex 更新后可能不可用。速度是最近一次有计时信息的可见输出的估算，输出结束后更新，不是实时逐 Token 速度。

模型列表读取 Codex 配置的 `model_catalog_json`；如果当前环境没有可读的该配置，暂时只显示当前模型。状态栏读取本地会话 JSONL 和 SQLite；不上传这些数据，但依赖 Codex 的内部数据格式。

## 卸载

在仓库目录执行：

```powershell
pwsh -NoProfile -File .\install.ps1 -Uninstall
```

这会停止状态栏并移除属于此安装的开始菜单快捷方式，不会删除 Codex 或网页存储中的价格。也可运行 `node .\codex-statusbar.mjs --stop` 只停止状态栏。

## 许可

保留上游 MIT 许可证及作者声明，详见 `LICENSE`。本项目不隶属于 OpenAI。
