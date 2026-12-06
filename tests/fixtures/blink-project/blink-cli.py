"""KB-only SDK test entry. Never install this file over a real Blink CLI."""
import argparse
from pathlib import Path
import subprocess
import sys


def main():
    home = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Blink 知识库联调入口，仅支持 kb")
    parser.add_argument("-C", "--directory", type=Path, default=home)
    parser.add_argument("--config", type=Path, default=Path("blink-cli.json"))
    parser.add_argument("command", choices=["kb"])
    parser.add_argument("arguments", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    root = args.directory.resolve()
    config = (root / args.config).resolve()
    # Only data and configuration follow -C. Always use the original trusted launcher.
    launcher = home / "blink-kb" / "launch-kb.py"
    if not launcher.is_file():
        print("缺少 blink-kb/launch-kb.py，请完整解压联调包。", file=sys.stderr)
        return 3
    command = [sys.executable, "-I", "-X", "utf8", str(launcher), "--blink-bridge-v1",
               str(root), str(config), str(home / "blink-cli.bat"), *args.arguments]
    try:
        return subprocess.run(command, check=False, shell=False).returncode
    except OSError as error:
        print(f"无法启动知识库运行环境。{error}", file=sys.stderr)
        return 3
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
