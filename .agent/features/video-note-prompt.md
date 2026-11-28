# 视频总结提示词

更新日期：2026-11-25。

## 入口与行为

- [基础模板与合并模板](../../backend/app/gpt/prompt.py)定义笔记如何使用字幕和附图，以及如何合并同一视频的多个片段。数字、单位、适用条件、例外和讲者明确给出的更正应保留在对应结论旁。
- [提示词组装](../../backend/app/gpt/prompt_builder.py)根据表单选中的格式和风格追加说明。九种风格调整表达和取舍，用户的补充要求通过 `extras` 传入。
- [模型请求](../../backend/app/gpt/universal_gpt.py)使用同一组装函数生成纯文本或带图请求。单片段直接返回笔记，多片段由 `MERGE_PROMPT` 指导合并。

## 格式与调试

| 表单选项 | 预期笔记 |
| --- | --- |
| 目录 | 开头列出正文章节名，条目不含视频时码。 |
| 原片跳转 | 真实内容的二级标题末尾带 `*Content-[mm:ss]`，时间来自相应片段。 |
| 原片截图 | 在演示段落旁输出 `*Screenshot-[mm:ss]`，时间来自可辨认的网格或明确描述操作的转写。 |
| AI 总结 | 末尾保留一份 `## AI 总结`，概括所给素材。 |

调试新版时，可以为同一视频新建笔记。已保存的 Markdown 不会自动重写，中断任务重试可能沿用旧的分段笔记。[生成与缓存入口](../../backend/app/services/note.py)

## 验证与边界

在 `backend/` 执行 `python -m unittest tests.test_video_note_prompt tests.test_universal_gpt_content_format tests.test_universal_gpt_checkpoint tests.test_request_chunker tests.test_screenshot_marker tests.test_note_helper`。本次 19 项通过，覆盖九种风格、16 种格式组合和相关后端行为。另用模拟模型服务检查了纯文本、带图和实际拆成两段再合并的请求。后端全量测试仍有 7 项既有失败，涉及执行器并发预期、下载器测试隔离和 Windows 临时路径。

独立模型试写了两组虚构素材。导出教程把讲者更正后的限制写为“旧版每批合计 8 MB”，保留新版尚未测量和 `00:35` 预览步骤。会议片段合并后，邀请制小组 14 天与公开版 7 天各自对应正确范围，目录和总结各一份。尚未用应用中配置的模型生成真实视频笔记。

另外，从正确的 `*Content-[00:35]` 标记调用[跳转链接转换](../../backend/app/utils/note_helper.py)时，B 站、抖音和 YouTube 分支均复现了已有的 `UnboundLocalError`。一小时后的转写时码也有上游限制，例如总时长位置 `1:01:23` 在请求里显示为 `01:23`。调试时请分别检查原始标记、转写时码与转换后的链接。
