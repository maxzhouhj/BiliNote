"""Read local dotenv files without exposing configuration values to the console."""
import json
import sys
from pathlib import Path

from dotenv import dotenv_values

def load_config(root: Path) -> dict[str, str]:
    """Defaults first; explicit backend settings override root settings."""
    values = {}
    for path in (root / ".env.example", root / ".env", root / "backend" / ".env"):
        values.update({key: value for key, value in dotenv_values(path).items() if value is not None})
    return values


if __name__ == "__main__":
    print(json.dumps(load_config(Path(sys.argv[1]))))
