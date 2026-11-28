from app.gpt.prompt import BASE_PROMPT, LINK, SCREENSHOT, AI_SUM

note_formats = [
    {'label': '目录', 'value': 'toc'},
    {'label': '原片跳转', 'value': 'link'},
    {'label': '原片截图', 'value': 'screenshot'},
    {'label': 'AI总结', 'value': 'summary'}
]

note_styles = [
    {'label': '精简', 'value': 'minimal'},
    {'label': '详细', 'value': 'detailed'},
    {'label': '学术', 'value': 'academic'},
    {'label': '教程', 'value': 'tutorial'},
    {'label': '小红书', 'value': 'xiaohongshu'},
    {'label': '生活向', 'value': 'life_journal'},
    {'label': '任务导向', 'value': 'task_oriented'},
    {'label': '商业风格', 'value': 'business'},
    {'label': '会议纪要', 'value': 'meeting_minutes'}
]


# 生成 BASE_PROMPT 函数
def generate_base_prompt(title, segment_text, tags, _format=None, style=None, extras=None):
    # 生成 Base Prompt 开头部分
    prompt = BASE_PROMPT.format(
        video_title=title,
        segment_text=segment_text,
        tags=tags
    )

    # 添加用户选择的格式
    if _format:
        prompt += "\n" + "\n".join([get_format_function(f) for f in _format])

    # 根据用户选择的笔记风格添加描述
    if style:
        prompt += "\n" + get_style_format(style)

    # 添加额外内容：视为用户要求，只能调整侧重与表达，不能改写素材事实
    if extras:
        prompt += f"\n\n**用户额外要求**\n{extras}\n"
    return prompt


# 获取格式函数
def get_format_function(format_type):
    format_map = {
        'toc': get_toc_format,
        'link': get_link_format,
        'screenshot': get_screenshot_format,
        'summary': get_summary_format
    }
    return format_map.get(format_type, lambda: '')()


# 风格描述的处理：差异明确而精简，均不得突破素材事实边界
def get_style_format(style):
    style_map = {
        'minimal': '''**风格：精简**
- 用最少的段落说清核心结论和适用条件。只保留影响理解或执行的数字、例子与步骤。''',

        'detailed': '''**风格：详细**
- 逐节完整记录论证、例子、数据、例外与操作细节，可用小表格；详细但不重复同一信息，也不补充素材外的内容。''',

        'academic': '''**风格：学术**
- 用正式书面语梳理问题、论据与结论，保留定义、变量和数据口径。素材提到实验或研究时，再写方法、结果与局限。''',

        'tutorial': '''**风格：教程**
- 按演示顺序写出操作、参数和观察到的结果。版本、前置条件与排错方法只写素材提到的部分。原文给出完整命令时可用代码块保留。''',

        'xiaohongshu': '''**风格：小红书**
- 口语化、短句、有节奏，可少量使用 emoji 和感叹语气；标题吸引人但不夸大：不承诺速成、暴富、治愈或绝对效果，不编造亲测对比、耗时和效果数据，结论仍以素材为准。''',

        'life_journal': '''**风格：生活向**
- 用自然的叙述记录讲者经历的场景和亲口表达的感受。让读者看得出是谁的体验，不代讲者编写内心独白。''',

        'task_oriented': '''**风格：任务导向**
- 把素材里可执行的事项写成清单，尽量写清动作和完成标准。只在已有交代时写负责人、期限、依赖或优先级。''',

        'business': '''**风格：商业**
- 面向决策：背景、关键发现（含数据与口径）、影响、风险、建议；结论必须由素材支撑，不虚构负责人、时间表、财务数字或因果关系。''',

        'meeting_minutes': '''**风格：会议纪要**
- 按议题区分讨论意见、已作决定和待定事项。行动项记录会上明确交代的动作、负责人或期限；一般性建议仍列为建议。''',
    }
    return style_map.get(style, '')


# 格式化输出内容
def get_toc_format():
    return '''
**目录**
- 在正文开头用一个无序列表生成目录，条目与正文 `##` 标题一一对应且顺序一致。
- 条目只写标题文字，不加序号、时间标记或链接；与 link 同时使用时，目录条目也不写时间标记。
- 目录本身不要使用 `##` 标题，以免它自己出现在目录里。
'''


def get_link_format():
    return LINK


def get_screenshot_format():
    return SCREENSHOT


def get_summary_format():
    return AI_SUM
