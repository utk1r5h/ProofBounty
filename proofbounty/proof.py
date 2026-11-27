"""The private evidence format and the Ethereum commitment formula."""
import base64
import json
import re
import secrets

from eth_abi import encode
from web3 import Web3

MAX_REPORT_LENGTH = 100_000
MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024
MAX_ATTACHMENTS = 5
SALT = re.compile(r"0x[0-9A-Fa-f]{64}")
FORBIDDEN_FILENAME = re.compile(r"[/\\\x00-\x1f\x7f]")


def text_length(value):
    return len(value.encode("utf-16-le")) // 2


def normalize_evidence(package):
    if not isinstance(package, dict) or type(package.get("version")) is not int or package["version"] != 1:
        raise ValueError("Choose a version 1 evidence package.")
    salt = package.get("salt")
    if not isinstance(salt, str) or not SALT.fullmatch(salt):
        raise ValueError("An evidence package needs a 32-byte salt.")

    report = package.get("report")
    if not isinstance(report, str) or not report.strip() or text_length(report) > MAX_REPORT_LENGTH:
        raise ValueError("Enter report text between 1 and 100,000 characters.")
    attachments = package.get("attachments")
    if not isinstance(attachments, list) or len(attachments) > MAX_ATTACHMENTS:
        raise ValueError("Use at most five attachments.")

    files = []
    total_bytes = 0
    for file in attachments:
        if not isinstance(file, dict):
            raise ValueError("An attachment is invalid.")
        name, data = file.get("name"), file.get("data")
        if not isinstance(name, str) or not name.strip() or text_length(name) > 255 or FORBIDDEN_FILENAME.search(name):
            raise ValueError("An attachment has an invalid file name.")
        if not isinstance(data, str) or len(data) % 4:
            raise ValueError("An attachment has invalid base64 data.")
        total_bytes += len(base64.b64decode(data, validate=True))
        files.append({"name": name, "data": data})
    if total_bytes > MAX_ATTACHMENT_BYTES:
        raise ValueError("Attachments must total at most 3 MiB.")

    return {"version": 1, "report": report, "attachments": files, "salt": salt.lower()}


def create_evidence(report, attachments=()):
    return normalize_evidence({
        "version": 1, "report": report, "attachments": list(attachments), "salt": "0x" + secrets.token_hex(32)
    })


def report_digest(package):
    data = normalize_evidence(package)
    del data["salt"]
    canonical = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return Web3.keccak(canonical)


def commit_report(digest, salt, bounty_id, researcher):
    encoded = encode(
        ["bytes32", "bytes32", "uint256", "address"],
        [digest, Web3.to_bytes(hexstr=salt), bounty_id, researcher],
    )
    return Web3.keccak(encoded)


def evidence_matches(package, submission):
    candidate = commit_report(report_digest(package), package["salt"], submission.bounty_id, submission.researcher)
    return candidate == submission.commitment
