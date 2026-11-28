# 抖音 Cookie TSV 转换

更新日期：2026-10-22。

## 目标与当前状态

将浏览器复制出的 Cookie TSV 转成后端可以直接用作 HTTP Cookie 请求头的单行字符串。转换已实现，配置写入和结构校验已有记录。

抖音下载在 2026-10-22 已改为走移动端分享页（见 [抖音下载](douyin-download.md)），不再依赖 Argus 签名的详情接口；本 Cookie 仍作为分享页请求的附加请求头使用。Cookie 本身不是此前失败的根因：相同 Cookie 下，请求拦点只随查询参数变化（补 `uifid` 后从 `Uifid Not Found` 变为 `Signature Not Found`，不带 Cookie 也是同一结果）。

## 涉及目录和代码入口

- [转换脚本](../../scripts/export_douyin_cookie.py)：无额外第三方依赖的命令行工具。
- 输入：根目录 `data/cookie.tsv`；默认输出：`data/douyin-cookie.txt`。两者含凭据，不在文档内展示内容。
- [CookieConfigManager](../../backend/app/services/cookie_manager.py)：读取后端工作目录下的 `config/downloader.json`。
- [DouyinDownloader](../../backend/app/downloaders/douyin_downloader.py)：初始化时读取 `douyin` 平台配置，直接赋给请求的 `Cookie` 头。

## 主要代码逻辑

1. `parse_records()` 去除 BOM，按行与制表符解析；至少 6 列作为新记录，短行并回前一条。该容错针对本次导出中的折行，不是完整的带引号 TSV/CSV 解析器。
2. `collect_cookies()` 取名称、值、域和过期时间；拒绝空值、非法名称、含 CR/LF/TAB/分号的值，剔除已过期条目。
3. 默认只保留可发送到 `www.douyin.com` 的域；同名记录按域匹配优先级和过期时间选择一条。
4. `build_header()` 用 `; ` 连接 `name=value`，写成 UTF-8 单行、无 BOM、无尾随换行的文件。
5. 指定 `--config` 时，`inject_config()` 更新 `douyin.cookie` 并保留其他平台顶层配置。非法 JSON 会被改名备份后重建；使用前应检查配置并保留备份。
6. `--report` 提供诊断统计。当前报告会显示值的前六个字符，仍属于敏感输出，不要公开粘贴完整报告。

## 接口、配置与使用

从项目根目录运行，使用当前项目环境：

```powershell
.\.venv\Scripts\python.exe scripts\export_douyin_cookie.py data\cookie.tsv --config backend\config\downloader.json --report
```

- `--out`：指定输出路径，默认 `data/douyin-cookie.txt`。
- `--config`：可选；不传时只输出文本，不修改后端配置。
- `--include-foreign-domain`：可选，保留非抖音域条目，默认不启用；并不代表浏览器真的会向抖音发送这些 Cookie。
- 下载器会自行请求生成查询参数中的 `msToken`，不应仅因请求头缺少同名 Cookie 就认定登录失效。
- 后端路径依赖工作目录，不能在根目录启动后假设会读取同一个相对配置。

## 验证记录

以下为本会话此前的脱敏实测记录，并非本轮文档修改重新执行的结果：

- 输入解析出 33 条记录；输出 28 项、3909 字符。
- 剔除 3 条已过期条目及 2 条非匹配域条目；保留抖音域的 `ttwid`。
- `py_compile` 通过；字节检查确认无 BOM、无 CR/LF、无尾随空白；名称唯一，配置值与文件内容一致。
- 项目请求流程能够读取新配置，且生成 `msToken` 成功。
- 原请求返回 HTTP 403：`Blocked by ArgusSecurityPlugin Uifid Not Found`。
- 临时探针增加 `uifid` 查询参数后返回 HTTP 403：`Blocked by ArgusSecurityPlugin Signature Not Found`；更改探针 UA 未使请求成功。

**证据边界：** 上述结果只能证明转换与配置接线成功，以及当时请求被安全校验阻断。Cookie 的有效期元数据和字段完整性不能证明服务端登录态有效。下载链路已在 2026-10-22 通过分享页绕过该拦点，见 [抖音下载](douyin-download.md)。

## 已知限制与待办

- `_parse_expires()` 遇到未知时间格式会按无过期时间处理，而非报错；新导出格式必须检查。
- 折行修复依赖列数启发式，不能恢复任意位置损坏的记录。
- `msToken` 被列在报告的关键项中，默认又可能因域不匹配被过滤；其警告不等于下载器无法获取 token。
- 不要把签名失败简单归因于单个缺失请求头；具体签名要求需要独立研究和实测。
- 下载器已不再打印请求头（2026-10-22 起只记录 Cookie 长度）。
- 本特性没有新增自动化回归测试；后续应覆盖过期过滤、重复域、折行、非法输入及配置保留。
