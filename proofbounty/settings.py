from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
DEPLOYMENT = BUILD / "deployment.json"
CHAIN_ID = 31337
RPC_URL = "http://127.0.0.1:8545"
DEFAULT_PORT = 5173
