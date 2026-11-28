import itertools
import runpy
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import patch


GPT_DIR = Path(__file__).resolve().parents[1] / "app" / "gpt"
# Load the real templates without initializing the API, downloaders or model providers.
templates = ModuleType("app.gpt.prompt")
templates.__dict__.update(runpy.run_path(str(GPT_DIR / "prompt.py")))
with patch.dict("sys.modules", {"app.gpt.prompt": templates}):
    builder = runpy.run_path(str(GPT_DIR / "prompt_builder.py"))

generate = builder["generate_base_prompt"]
TITLE = "离线导出试验"
SEGMENTS = "00:12 - 参数 {limit} 是 8 MB。\n00:35 - 仅离线模式适用。"


class TestVideoNotePrompt(unittest.TestCase):
    def test_preserves_source_and_user_request_literally(self):
        extras = "用两句话解释 {limit}，保留单位。"
        prompt = generate(TITLE, SEGMENTS, ["离线导出"], extras=extras)
        for text in (TITLE, SEGMENTS, "离线导出", extras):
            self.assertIn(text, prompt)

    def test_formats_can_be_combined_without_enabling_other_features(self):
        options = ("toc", "link", "screenshot", "summary")
        for size in range(len(options) + 1):
            for selected in itertools.combinations(options, size):
                with self.subTest(selected=selected):
                    prompt = generate(TITLE, SEGMENTS, [], _format=selected)
                    for option in options:
                        instruction = builder["get_format_function"](option).strip()
                        self.assertTrue(instruction)
                        self.assertEqual(instruction in prompt, option in selected)
                    for option, marker in (("link", "*Content-["), ("screenshot", "*Screenshot-[")):
                        self.assertEqual(marker in prompt, option in selected)

    def test_styles_have_distinct_instructions_and_compose_with_extras(self):
        styles = (
            "minimal", "detailed", "academic", "tutorial", "xiaohongshu",
            "life_journal", "task_oriented", "business", "meeting_minutes",
        )
        extras = "保留适用条件。"
        prompts = set()
        for style in styles:
            with self.subTest(style=style):
                instruction = builder["get_style_format"](style).strip()
                self.assertTrue(instruction)
                prompt = generate(TITLE, SEGMENTS, [], style=style, extras=extras)
                self.assertIn(instruction, prompt)
                self.assertIn(extras, prompt)
                prompts.add(prompt)
        self.assertEqual(len(prompts), len(styles))
