# ChatGPT 单会话导出 v0.3.0

从用户提供的 v0.2.0 源码渐进重构。保留 Shadow DOM 对话框、整段/选择问答/仅回答、历史分页、MD、HTML、PNG（多页 ZIP）和 PDF 浏览器打印入口。不包含附件或媒体原件。

## 安装
1. 在 Tampermonkey 或兼容 userscript 管理器中新建脚本。
2. 将 `dist/ChatGPT-Session-Export.user.js` 的全部内容粘贴进去并保存，替换旧版（不要同时启用两个版本）。
3. 刷新 ChatGPT 对话页，点击右下角「导出会话」。
4. 选择范围与格式。如果历史无法验证，依据提示确认部分记录。
5. PDF 仍由浏览器打印对话框「另存为 PDF」完成，不是直接生成 PDF 文件。

安装产物为单个 userscript，保留原版 4 个固定版本的 CDN @require；需要脚本管理器可以获取这些依赖，不承诺离线安装。

## 开发
经 Node 24.24.0 / npm 11.21.3 验证。锁文件随包提供。
```sh
npm ci
npm run check
```
check = strict TypeScript 检查 + Vite 构建 + Vitest 测试。产物在 dist/，构建后添加并验证 userscript 元信息。

## 模块职责
- src/main.ts：入口、重复安装保护
- src/adapters/dom.ts：网页可见消息提取、路由/生成状态检测
- src/adapters/api.ts：单层同源 GET fetch 拦截、请求顺序保护、接口解码和分页
- src/domain/model.ts：统一 Message / ContentNode / Page / ExportDocument，ID、顺序、分页重叠、快照与选择验证
- src/domain/operations.ts：取消、请求超时与 PNG 分页计划
- src/parser/components.ts：原版特殊组件转换
- src/exporters/document.ts：MD 和安全 HTML，KaTeX MathML
- src/exporters/files.ts：PNG、ZIP、下载及 PDF 打印
- src/ui/dialog.ts：对话框、状态和交互

## 行为与限制
- 接口历史必须匹配可见消息的可靠 ID、角色、顺序，且 DOM 内容快照未发生变化。接口消息与 DOM 展示不是同一表示，未独立核对全部历史内容，不会标为完整记录。接口不匹配或未捕获时回退到可见页面；若现有快照本身变化，必须重开窗口。
- 关闭窗口/切换会话取消分页请求；请求超时为 20 秒。PNG 可取消后续页和下载，正在执行的 html2canvas 调用无法强制中止；等待本页返回并清理。
- PNG 限制 100 页和累计编码结果 256 MiB，超过建议分段或 HTML/PDF。此限制是保守资源预算，并不等于峰值内存上限。现有 PNG 渲染器仍可能重复处理整页 DOM。
- 选择按可靠消息 ID 在分页后保留；无法识别的 ID 不猜测。
- 不持久化捕获请求头或导出内容，不主动将消息传到第三方。保留原版 CSP、HTML 转义及固定版本 CDN 依赖（未加入 SRI）。
- 复杂自定义组件仍使用保守转换/占位，不能保证所有交互图表和布局无损还原。
- 严格 TypeScript 检查覆盖所有 9 个业务模块，没有 ts-nocheck；API JSON 是未知外部契约，仍需要运行时校验。

## 验证
2026-12-23：npm run check 成功，5 个测试文件、34 项通过。覆盖分支、重复及冲突、取消/超时、请求竞态、MD/HTML/公式/特殊组件、模拟 UI 点击及 MD 下载、PNG 分页算法、ZIP 结构和 CRC、模拟 PDF 打印入口。
未连接真实登录态 ChatGPT、未在真实 Tampermonkey/Brave 执行、未验证真实 API 契约、实际 html2canvas 位图/打印 PDF 成品和超长会话性能。测试通过并不意味着真实页面端到端验收通过。未部署、未安装、未修改原始文件。

## 许可
本项目采用 Apache License 2.0，详见 [LICENSE](LICENSE)。
