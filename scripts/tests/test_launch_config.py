import importlib.util
from pathlib import Path
import tempfile
import unittest


spec = importlib.util.spec_from_file_location(
    "read_launch_config", Path(__file__).resolve().parents[1] / "read_launch_config.py"
)
config_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(config_module)


class LaunchConfigTests(unittest.TestCase):
    def test_defaults_work_without_local_env(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".env.example").write_text("BACKEND_PORT=8483\nDATA_DIR=data\n")
            config = config_module.load_config(root)
            self.assertEqual(config["BACKEND_PORT"], "8483")
            self.assertEqual(config["DATA_DIR"], "data")

    def test_backend_overrides_root_without_discarding_other_defaults(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "backend").mkdir()
            (root / ".env.example").write_text("BACKEND_PORT=8483\nDATA_DIR=data\n")
            (root / ".env").write_text("BACKEND_PORT=8484\n")
            (root / "backend" / ".env").write_text("BACKEND_PORT=8485\n")
            config = config_module.load_config(root)
            self.assertEqual(config["BACKEND_PORT"], "8485")
            self.assertEqual(config["DATA_DIR"], "data")

    def test_comments_quotes_and_windows_paths_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".env").write_text(
                "BACKEND_PORT=8484 # alternate port\n"
                "FFMPEG_BIN_PATH='C:\\Program Files\\ffmpeg\\bin'\n"
            )
            config = config_module.load_config(root)
            self.assertEqual(config["BACKEND_PORT"], "8484")
            self.assertEqual(config["FFMPEG_BIN_PATH"], r"C:\Program Files\ffmpeg\bin")


if __name__ == "__main__":
    unittest.main()
