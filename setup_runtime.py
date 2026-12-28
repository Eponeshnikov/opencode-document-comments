"""Install optional readers only when the user requests it in Desktop."""
import shutil
import subprocess
import sys
from pathlib import Path


def main():
    home = Path.home()
    env = home / ".local/share/opencode-document-comments/venv"
    python = str(env / "bin/python")
    packages = ["PyMuPDF>=1.24,<2", "Pillow>=10,<14", "openpyxl>=3.1,<4"]
    uv = shutil.which("uv")
    if not uv and (home / ".local/bin/uv").is_file():
        uv = str(home / ".local/bin/uv")
    if uv:
        if not Path(python).exists():
            subprocess.run([uv, "venv", "--python", "3.12", str(env)], check=True)
        cmd = [uv, "pip", "install", "--python", python]
    else:
        if not Path(python).exists():
            subprocess.run([sys.executable, "-m", "venv", str(env)], check=True)
        cmd = [python, "-m", "pip", "install"]
    subprocess.run([*cmd, "--only-binary=:all:", *packages], check=True)
    subprocess.run([python, "-c", "import pymupdf, PIL, openpyxl"], check=True)


if __name__ == "__main__":
    main()
