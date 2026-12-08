"""ruff の ANN の違反があるファイルを per-file-ignores の行として出力する。"""

import json
import subprocess
import sys
from pathlib import Path


def main() -> int:
    root = Path.cwd()
    result = subprocess.run(
        ["uv", "run", "ruff", "check", ".", "--select", "ANN", "--output-format", "json"],
        capture_output=True,
        text=True,
        check=False,
    )
    violations: list[dict[str, object]] = json.loads(result.stdout)
    files = sorted({Path(str(v["filename"])).relative_to(root).as_posix() for v in violations})
    for f in files:
        print(f'"{f}" = ["ANN"]')
    print(f"# {len(violations)} violations in {len(files)} files", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
