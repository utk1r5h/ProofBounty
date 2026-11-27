import os

from requests import RequestException
from web3.exceptions import Web3Exception

from .app import create_app
from .settings import DEFAULT_PORT

try:
    app = create_app()
except (OSError, RuntimeError, RequestException, Web3Exception) as error:
    raise SystemExit(f"{error}\nStart the local chain, then run python -m proofbounty.deploy.") from error

app.run(host="127.0.0.1", port=int(os.environ.get("PORT", DEFAULT_PORT)))
