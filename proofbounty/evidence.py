"""Wallet-authorized HTTP routes for private evidence."""
import json
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from uuid import uuid4

from eth_account import Account
from eth_account.messages import encode_defunct
from eth_keys.exceptions import BadSignature
from eth_utils.exceptions import ValidationError
from flask import Blueprint, g, jsonify, request
from web3 import Web3

from .chain import count, get_bounty, get_submission
from .proof import evidence_matches, normalize_evidence

CHALLENGE_SECONDS = 300
SIGNATURE = re.compile(r"0x[0-9a-fA-F]{130}")


@dataclass(frozen=True)
class Challenge:
    submission_id: int
    operation: str
    wallet: str
    message: str
    expires: float


def evidence_routes(contract, deployment, evidence_directory):
    routes = Blueprint("evidence", __name__, url_prefix="/api/evidence")
    challenges = {}
    lock = Lock()

    def authorize(wallet, submission_id, operation):
        if not isinstance(wallet, str) or not Web3.is_address(wallet):
            return None, ("Enter a valid wallet address.", 400)
        if wallet != g.wallet or g.role not in ("researcher", "reviewer") or (
                operation == "save" and g.role != "researcher"):
            return None, ("This wallet does not have evidence access.", 403)
        if not 0 < submission_id <= count(contract, "submission"):
            return None, ("Submission not found.", 404)

        submission = get_submission(contract, submission_id)
        if wallet == submission.researcher:
            return submission, None
        if operation == "read" and wallet == get_bounty(contract, submission.bounty_id).reviewer:
            return submission, None
        return None, ("This wallet does not have evidence access.", 403)

    @routes.post("/<int:submission_id>/challenge")
    def issue_challenge(submission_id):
        body = request.get_json(silent=True)
        if not isinstance(body, dict) or body.get("operation") not in ("read", "save"):
            return jsonify(error="Unknown evidence action."), 400
        operation = body["operation"]
        wallet = body.get("wallet")
        if isinstance(wallet, str) and Web3.is_address(wallet):
            wallet = Web3.to_checksum_address(wallet)
        _, error = authorize(wallet, submission_id, operation)
        if error:
            return jsonify(error=error[0]), error[1]

        now = time.time()
        expiry = now + CHALLENGE_SECONDS
        nonce = str(uuid4())
        message = "\n".join((
            "ProofBounty local lab evidence access",
            f"Action: {operation} evidence for submission #{submission_id}",
            f"Wallet: {wallet}",
            f"Deployment: {deployment['chainId']} / {deployment['address']} / {deployment['blockHash']}",
            f"Nonce: {nonce}",
            f"Expires: {datetime.fromtimestamp(expiry, timezone.utc).isoformat()}",
        ))
        with lock:
            for expired in [key for key, value in challenges.items() if value.expires <= now]:
                del challenges[expired]
            if len(challenges) >= 1000:
                return jsonify(error="Try again in a few minutes."), 429
            challenges[nonce] = Challenge(submission_id, operation, wallet, message, expiry)
        return jsonify(nonce=nonce, message=message)

    def signed_submission(submission_id, operation):
        nonce = request.headers.get("X-Evidence-Nonce")
        signature = request.headers.get("X-Evidence-Signature", "")
        with lock:
            challenge = challenges.get(nonce)
            if (not challenge or challenge.expires <= time.time() or
                    challenge.submission_id != submission_id or challenge.operation != operation):
                return None, ("Request a fresh signature for this evidence action.", 401)
            signer = None
            if SIGNATURE.fullmatch(signature):
                try:
                    signer = Account.recover_message(encode_defunct(text=challenge.message), signature=signature)
                except (ValueError, BadSignature, ValidationError):
                    pass
            if signer != challenge.wallet:
                return None, ("Sign the evidence request with the authorized wallet.", 401)

            # Consume a valid challenge before doing more I/O, even under concurrent reads.
            del challenges[nonce]
        return authorize(signer, submission_id, operation)

    def evidence_path(submission):
        return evidence_directory / f"{submission.id}-{submission.commitment_hex}.json"

    @routes.put("/<int:submission_id>")
    def save_evidence(submission_id):
        submission, error = signed_submission(submission_id, "save")
        if error:
            return jsonify(error=error[0]), error[1]
        try:
            package = normalize_evidence(request.get_json(silent=True))
            if not evidence_matches(package, submission):
                return jsonify(error="This evidence does not match the on-chain commitment."), 422
        except (ValueError, UnicodeError) as invalid:
            return jsonify(error=str(invalid)), 400

        evidence_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=evidence_directory, delete=False) as temp:
            temporary = Path(temp.name)
            try:
                json.dump(package, temp, ensure_ascii=False)
                temp.close()
                temporary.replace(evidence_path(submission))
            finally:
                temporary.unlink(missing_ok=True)
        return "", 204

    @routes.get("/<int:submission_id>")
    def read_evidence(submission_id):
        submission, error = signed_submission(submission_id, "read")
        if error:
            return jsonify(error=error[0]), error[1]
        try:
            package = json.loads(evidence_path(submission).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return jsonify(error="The researcher has not shared the evidence yet.", code="EVIDENCE_MISSING"), 404
        return jsonify(package)

    return routes
