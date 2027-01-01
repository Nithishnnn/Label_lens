"""
backend/run_server.py
==============================================================================
Entrypoint script for launching the LabelLens Backend API server.
Usage:
    python backend/run_server.py
==============================================================================
"""

import os
import sys
from pathlib import Path

# Add backend directory and repository root to sys.path
BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

# Safe Windows Protobuf settings & load environment variables early
os.environ["PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION"] = "python"
from dotenv import load_dotenv
for _env_candidate in (BACKEND_DIR / ".env", REPO_ROOT / ".env"):
    if _env_candidate.exists():
        load_dotenv(_env_candidate)
        break
import uvicorn

if __name__ == "__main__":
    host = (os.getenv("BACKEND_HOST") or "127.0.0.1").strip()
    try:
        port = int(os.getenv("BACKEND_PORT", "8000"))
        if not 1 <= port <= 65535:
            raise ValueError
    except (TypeError, ValueError):
        raise SystemExit("BACKEND_PORT must be an integer between 1 and 65535.")
    print("\n" + "=" * 80)
    print("      LABELLENS: BACKEND REST API SERVER")
    print(f"      Address : http://{host}:{port}")
    print(f"      Health  : http://{host}:{port}/api/health")
    print("=" * 80 + "\n")
    uvicorn.run("app:app", host=host, port=port, reload=False)
