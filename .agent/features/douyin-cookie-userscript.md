# 抖音 Cookie 油猴脚本导出

更新日期：2026-11-03。

## 目标与当前状态

提供一个 Tampermonkey 用户脚本：在 `https://www.douyin.com/*` 页面由用户点击油猴菜单后，导出**本人当前页面可见的** Cookie，生成 BiliNote 后端可直接作为 `Cookie` 请求头使用的单行 `.txt`。

当前状态：

- 源码已实现：[douyin-cookie-export.user.js](../../scripts/userscripts/douyin-cookie-export.user.js)。
- Node 内置 `node:test` 的 Mock 测试已实现：[douyin-cookie-export.test.js](../../scripts/userscripts/tests/douyin-cookie-export.test.js)，20 项全部通过（详见“验证方式与结果”）。
- **未在真实 Chrome + Tampermonkey 中装载**，**未读取或导出任何真实 Cookie**，**不能称为 live verified**。
- 菜单、提示、GM 优先/回退、域过滤、下载格式均由 Mock 覆盖；真实扩展的 HttpOnly 可见性没有在本轮验证。

本脚本只负责“下载文本文件”，不会写入 `backend/config/downloader.json`，也不会调用后端。导入后端需用户自行复制文件内容到配置；配置文件格式见 [抖音 Cookie TSV 转换](douyin-cookie-export.md)。

## 涉及目录和代码入口

| 路径 | 作用 |
| --- | --- |
| [scripts/userscripts/douyin-cookie-export.user.js](../../scripts/userscripts/douyin-cookie-export.user.js) | 油猴脚本源码；IIFE + CommonJS 导出，Node 可 `require` 纯函数，浏览器只注册菜单且不向页面暴露读取 API |
| [scripts/userscripts/tests/douyin-cookie-export.test.js](../../scripts/userscripts/tests/douyin-cookie-export.test.js) | `node:test` + `node:assert/strict` 测试；只使用 `fake_*` 假值 |
| [.agent/features/douyin-cookie-userscript.md](douyin-cookie-userscript.md) | 本特性文档 |
| [backend/app/services/cookie_manager.py](../../backend/app/services/cookie_manager.py) | 后端 Cookie 配置读写；本脚本不修改它 |
| [backend/app/downloaders/douyin_downloader.py](../../backend/app/downloaders/douyin_downloader.py) | 抖音下载器把配置中的 `douyin.cookie` 直接作为 `Cookie` 请求头；本脚本输出与该字段同格式 |

脚本元数据只允许一条 `@match`：

```text
@match  https://www.douyin.com/*
@grant  GM_registerMenuCommand
@grant  GM.cookie
@grant  GM_cookie
```

另有 `@noframes`、`@run-at document-idle`；没有 `@include`、`@require`、`@connect`、`@downloadURL`、`@updateURL`，没有外部依赖。

## 主要代码逻辑

1. **页面加载只注册菜单**：`bootstrap()` 检测浏览器环境后调用 `registerMenu()`；`getBrowserDeps()` 只探测 `GM` / `GM_cookie` / `GM_registerMenuCommand` 是否存在，**不读取 `document.cookie`**。真正的 Cookie 读取只发生在菜单点击、账号名校验通过之后。读取 API 不挂到页面 `window` 上，避免页面脚本绕过菜单直接调用。
2. **手动输入账号名**：`window.prompt` 的初值固定为空字符串，不从页面昵称、URL 或 DOM 推断。返回 `null`（取消）立即中止；空串/纯空白/清洗后为空提示后中止；含 CR、LF 或分号明确拒绝并中止，防止文件名/文本注入。
3. **账号名清洗**：Windows 非法字符 `<>:"/\|?*` 与控制字符替换为 `_`；去掉首尾空白与尾随点。不做任何自动改名或猜测。
4. **Cookie 读取优先级**：先调用 `GM.cookie.list({ url: 'https://www.douyin.com/', partitionKey: {} })`（Promise）；不可用或抛错/reject 时尝试旧版 `GM_cookie.list(details, callback)`；两者都不可用或失败才退化为 `document.cookie`。旧版回调路径有 8 秒超时，避免扩展不回调时流程卡死。
5. **过滤与规范化**：只保留域为 `.douyin.com`、`douyin.com` 或 `www.douyin.com` 的条目（统一小写并去掉前导点）；丢弃过期、空值、非法名称，以及名称或值含 CR/LF/分号/控制字符（含 U+2028/U+2029）或首尾空白的条目；同名条目按 name 去重并优先保留更长 `path`；最后按 name 稳定排序。丢弃项只在统计对象里计数，不输出内容。
6. **下载前确认**：
   - GM 路径的 `confirm` 说明 HttpOnly 是否可见取决于 Tampermonkey 版本与设置、官方 stable 文档仍标 BETA、导出不保证完整登录态，并显示本次 HttpOnly 条目数量；数量为 0 时明确“不能据此反推账号没有 HttpOnly Cookie”。
   - `document.cookie` 路径的 `confirm` 明确“仅非 HttpOnly 的 Cookie 可见，不是完整登录态，绝不等于完整登录态，可能无法通过登录鉴权”。
   - 两处都允许取消；取消后不下载。
7. **只本地下载**：`Blob` + `URL.createObjectURL` + `<a download>` 触发浏览器下载，`setTimeout(1000)` 后 `URL.revokeObjectURL`。没有 `fetch`、`XMLHttpRequest`、`GM_xmlhttpRequest`、上传、持久化或远程 URL；Cookie 内容不进入 URL、日志、alert 或返回值。
8. **失败即停**：读取结果为空、全部被过滤或最终请求头为空时提示并停止，不下载空文件。
9. **可测试结构**：源码导出 `sanitizeAccountName`、`buildFilename`、`buildCookieHeader`、`normalizeCookies`、`parseDocumentCookie`、`readCookies`、`runExportFlow`、`registerMenu`、`downloadTextFile` 等；`runExportFlow` 通过依赖注入接收 `prompt`、`confirm`、`alert`、`now`、`download`、`GM` 风格函数与 `documentCookie`，Node 中不会因未定义的 `GM_*` 崩溃。

关键函数与测试关注点：

| 函数 | 职责 |
| --- | --- |
| `sanitizeAccountName` | 拒绝 CR/LF/分号；替换 Windows 非法字符；空名判定 |
| `buildFilename` | 本地时间 `YYYYMMDD_HHmmss_账号名_cookie.txt` |
| `normalizeCookies` | 域/过期/空值/注入过滤、同名去重、稳定排序、HttpOnly 计数 |
| `buildCookieHeader` | 生成 `name=value; name2=value2`，并防御性过滤非法条目 |
| `readCookies` | `GM.cookie` → `GM_cookie` → `document.cookie` 的优先级与回退 |
| `runExportFlow` | prompt、校验、读取、确认、生成、下载的完整流程 |
| `registerMenu` | 只在用户点击菜单时启动流程 |

## 接口、配置与数据路径

- 无用户配置项，无 `GM_setValue`/`GM_getValue`/`localStorage`/IndexedDB 使用。
- 无网络请求，因此不需要 `@connect`；`@match` 是唯一的站点访问声明。
- 输出文件名严格为 `YYYYMMDD_HHmmss_账号名_cookie.txt`，时间取**本地时间**（`getFullYear/getMonth/getDate/getHours/getMinutes/getSeconds`），不是 UTC。
- 输出内容为 UTF-8 无 BOM、无 CR/LF、无尾随换行或空格的单行文本；保存位置为浏览器默认下载目录，由用户自行决定后续导入方式。
- 脚本不读取 `data/`、`.env`、`downloader.json`、浏览器配置或任何现有凭据文件；运行期只在内存中处理当前页面的 Cookie。

## 安装与手动验证步骤

### 先决条件

1. 用户已自行安装 Tampermonkey；本项目不安装浏览器或扩展。
2. Chrome 搭配 Tampermonkey 5.3+ 时，需要在扩展详情页启用 **Allow User Scripts**，或启用扩展开发者模式，否则用户脚本不会执行（官方 FAQ Q209）。
3. 使用自己的抖音账号登录 `https://www.douyin.com/`。本轮没有执行这些步骤。

### 粘贴安装

1. 打开 Tampermonkey 管理面板，新建脚本。
2. 用完整源码替换编辑器内容，保存。
3. 打开或刷新 `https://www.douyin.com/`；Tampermonkey 菜单中应出现 `BiliNote：导出当前页面抖音 Cookie（.txt）`。

### 只验证菜单/取消/空名（不下载真实 Cookie）

以下路径在读取 Cookie 之前就返回，因此不会读取 `document.cookie`，也不会下载文件：

1. 页面加载后确认菜单存在即可，不要点击确认下载。
2. 点击菜单 → prompt 出现且输入框为空 → 点“取消” → 应提示“已取消：未输入账号名，未读取 Cookie，未下载文件”，下载目录无新文件。
3. 再次点击 → 只输入空格 → 应提示账号名为空并中止。
4. 再次点击 → 输入含 `;`、换行或 `\r` 的字符串 → 应提示含换行或分号并中止。
5. 检查下载目录与浏览器下载记录，确认没有新增 `.txt`。

### 完整验证（用户自行承担凭据风险）

只有完成账号名输入并接受下载确认后，脚本才会调用 GM Cookie API 或 `document.cookie`，并下载包含真实登录凭据的文本。文件可能包含会话 Cookie，泄露后等同于账号风险；不要上传、提交、粘贴到聊天或工单。导入后建议删除该文件并清理下载记录。首次下载时 Tampermonkey/Chrome 可能额外弹出下载权限提示，是否出现取决于版本与设置。

## 官方限制与证据

官方资料（截至本文档更新日期）：

- [Tampermonkey GM_cookie 文档](https://www.tampermonkey.net/documentation.php?locale=en&q=GM_cookie)：`GM_cookie.list` 与 `GM.cookie.list` 的 `httpOnly` Cookie **目前只有 BETA 版本支持**；stable 当前为 5.5.1。文档同时说明 Tampermonkey 会检查脚本对 `details.url` 的 `@include`/`@match` 访问权限，因此本脚本只声明 `https://www.douyin.com/*`。
- [Tampermonkey changelog](https://www.tampermonkey.net/changelog.php?locale=en)：5.2.0 起 stable 启用 GM_cookie（HttpOnly 仍仅 beta）；5.3.0 增加控制 GM_cookie 是否可访问 HttpOnly 的设置。
- [Tampermonkey FAQ Q209](https://www.tampermonkey.net/faq.php?q=Q209&locale=en)：Chrome 搭配 Tampermonkey 5.3+ 需要启用 “Allow User Scripts” 或开发者模式后才能执行用户脚本。
- [Tampermonkey issue 2727](https://github.com/Tampermonkey/tampermonkey/issues/2727)：Firefox stable 5.4.1 报告 HttpOnly 未返回，与文档/5.3.1 changelog 表述不一致；维护者以 cannot reproduce 关闭，评论称 Windows 可用。该 issue **不能证明 Chrome 全量支持，也不能证明 Chrome 不支持**。

由此得到的产品边界：

- HttpOnly 是否可见存在平台、Tampermonkey 版本和设置差异，**不能保证导出全量 Cookie**；同一账号换环境结果可能不同。
- 当前 stable 文档仍把 HttpOnly 标为 BETA，所以脚本文案不承诺完整登录态，也不把“读到 HttpOnly”当成必然。
- 若 GM 返回了 HttpOnly 条目，脚本只显示数量作为正向证据；若没有返回，脚本明确提示不能反推账号没有 HttpOnly。
- `document.cookie` 只能读取非 HttpOnly，**绝不能称为完整登录态**，可能无法通过抖音登录鉴权。
- 下载权限提示是否出现取决于 Tampermonkey/Chrome 版本，脚本无法控制。
- 真实扩展的 GM Cookie 行为没有在本轮验证；以上是官方文档、changelog 与 issue 的证据边界。

## 输出格式

示例（全部为假值）：

```text
fake_session=abc123; fake_ttwid=fake_ttwid
```

- 单行 `name=value; name2=value2`，UTF-8 无 BOM，无 CR/LF，无尾随换行/空格，扩展名 `.txt`。
- 这是 BiliNote 后端可直接作为 HTTP `Cookie` 请求头使用的文本，**不是 Netscape 七列 Cookie 文件格式**。
- 不能直接导入浏览器 Cookie 编辑器/扩展，也不应把它当作完整 Cookie 库备份；它只表示当前页面可见、通过过滤的那部分条目。

## 验证方式与结果

本轮实际命令与结果：

```powershell
node --check scripts/userscripts/douyin-cookie-export.user.js
# 退出码 0

node --test scripts/userscripts/tests/douyin-cookie-export.test.js
# 在当前 DSH Windows 沙箱中，Node 测试运行器需要 spawn 子进程，
# 被沙箱以 spawn EPERM 拒绝；这是执行环境限制，不是测试失败。

node --test --test-isolation=none scripts/userscripts/tests/douyin-cookie-export.test.js
# tests 20, pass 20, fail 0

node scripts/userscripts/tests/douyin-cookie-export.test.js
# 同样 tests 20, pass 20, fail 0
```

`Select-String` 静态检查结果：

- `@match` 行数为 1，值为 `https://www.douyin.com/*`。
- 无 `@include`、`@connect`、`@require`、`@downloadURL`、`@updateURL`。
- 无 `fetch(`、`XMLHttpRequest`、`GM_xmlhttpRequest`、`sendBeacon`、`console.*`。
- 存在 `GM.cookie.list`、`GM_cookie.list`、`URL.createObjectURL`、`URL.revokeObjectURL` 与 `document.cookie`（仅在退化函数内）。
- 测试数据全部为 `fake_*` 假值；未读取 `data/`、`.env`、`downloader.json` 或真实浏览器配置。

覆盖的测试点：本地时间文件名、账号名清洗/空名/CR-LF-分号拒绝、prompt 取消不读 Cookie、document.cookie 提示与取消、GM 优先、GM 失败回退、GM 空列表、HttpOnly 计数提示、域过滤、过期/空值/注入过滤、同名去重、稳定排序、单行格式与无 BOM、Blob 下载与 revoke、菜单注册不读 Cookie、读取 API 不暴露到页面、VM 模拟浏览器加载期零读取、静态元数据。

**证据边界：** 上述均为 Node 进程内的 Mock 测试与静态检查；未在真实 Chrome/Tampermonkey 中装载，未执行真实 Cookie 读取或下载，因此不能声称端到端可用或 HttpOnly 可见性已验证。

## 已知限制与待办

- 未做真实浏览器验证；后续需要维护者在自己的 Chrome + Tampermonkey 环境手动装载，并只用“取消/空名”路径做无凭据验证。
- HttpOnly 和完整登录态取决于 Tampermonkey 版本、BETA 通道与设置，无法由脚本保证；不同平台结果可能不同。
- 域白名单只接受 `douyin.com`、`www.douyin.com`、`.douyin.com`；`live.douyin.com` 等子域的 host-only Cookie 不会进入输出，因为它们通常不会发送给 `www.douyin.com`。
- GM 成功返回空数组时按“没有 Cookie”停止，不再退化到 `document.cookie`；这是“只有不可用或失败才退化”的刻意语义。
- 旧版 `GM_cookie.list` 回调有 8 秒超时；若扩展在超时后才回调，结果会被忽略并退化。
- `GM.cookie.list` 固定携带 `partitionKey: {}`；个别旧版本若因此报错会直接回退到 `GM_cookie` 或 `document.cookie`，脚本不会再次尝试不带 `partitionKey` 的调用。
- 账号名长度未做上限，极长名称可能超过文件系统文件名限制。
- 脚本不会自动写入后端配置，也不会校验导入后的登录态；导入步骤与失败原因需参考后端日志。
- 下载文件名使用账号名，属于用户输入的可识别信息；脚本不追加时间以外的元数据，也不上传。
- 没有自动化浏览器测试；后续可考虑用 Playwright + 假扩展环境，但不得录制真实 Cookie。

## 本轮派发与主代理验收

2026-11-03：已通过真实 DSH flash 作业 `hub-1-mvzgnn2x` 生成脚本、模拟测试和文档。该作业后因耗时由主代理取消，终态为 `failed`，错误为 `cancelled by request`，不是 worker 正常交付成功。主代理接手读取产物，修正元数据地址和版本表述，实际执行 `node --check` 与 `node --test scripts/userscripts/tests/douyin-cookie-export.test.js`，20 项模拟测试通过。没有安装或操作用户的 Chrome 扩展，没有读取真实 Cookie；Chrome 下载、扩展权限和登录态完整性仍须用户手动验证。
