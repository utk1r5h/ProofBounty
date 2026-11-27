"""Password and wallet proof for a Flask login session."""
import secrets
import time
from contextlib import closing
from threading import Lock

from eth_account import Account
from eth_account.messages import encode_defunct
from eth_keys.exceptions import BadSignature
from eth_utils.exceptions import ValidationError
from flask import Blueprint, jsonify, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash

from .accounts import ROLES, database


def auth_routes(contract, deployment, accounts_path):
    routes = Blueprint("auth", __name__)
    challenges = {}
    lock = Lock()

    @routes.get("/login")
    def login():
        return render_template("login.html", title="Log in")

    @routes.post("/logout")
    def logout():
        session.clear()
        return redirect(url_for("auth.login"))

    @routes.post("/api/login/challenge")
    def issue():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(error="Enter your username and password."), 400
        username, password = data.get("username"), data.get("password")
        if not isinstance(username, str) or not isinstance(password, str) or len(username) > 64 or len(password) > 256:
            return jsonify(error="Enter your username and password."), 400
        with closing(database(accounts_path)) as conn:
            row = conn.execute("SELECT * FROM accounts WHERE username = ?", (username.strip().lower(),)).fetchone()
        if not row or not check_password_hash(row["password_hash"], password):
            return jsonify(error="Invalid username or password."), 401
        if contract.functions.roles(row["wallet"]).call() != ROLES[row["role"]]:
            return jsonify(error="This account's wallet role is missing from the current deployment."), 403
        account = {key: row[key] for key in ("username", "wallet", "role")}
        nonce = secrets.token_urlsafe(24)
        msg = (
            f"ProofBounty local login\nUsername: {row['username']}\nWallet: {row['wallet']}"
            f"\nDeployment: {deployment['blockHash']}\nNonce: {nonce}"
        )
        now = time.monotonic()
        with lock:
            for key in [key for key, item in challenges.items() if item[2] <= now]:
                del challenges[key]
            if len(challenges) >= 500:
                return jsonify(error="Please try again in a few minutes."), 429
            challenges[nonce] = (account, msg, now + 300)
        session["login_nonce"] = nonce
        return jsonify(message=msg, wallet=row["wallet"])

    @routes.post("/api/login/verify")
    def verify():
        nonce = session.pop("login_nonce", None)
        with lock:
            challenge = challenges.pop(nonce, None)
        payload = request.get_json(silent=True)
        if not challenge or challenge[2] <= time.monotonic() or not isinstance(payload, dict):
            return jsonify(error="Start login again."), 401
        account, msg, _ = challenge
        signature = payload.get("signature")
        if not isinstance(signature, str) or len(signature) != 132:
            return jsonify(error="Sign with the wallet assigned to your account."), 401
        try:
            signer = Account.recover_message(encode_defunct(text=msg), signature=signature)
        except (ValueError, BadSignature, ValidationError):
            return jsonify(error="Invalid wallet signature."), 401
        if signer != account["wallet"]:
            return jsonify(error="Sign with the wallet assigned to your account."), 401
        session.clear()
        session["account"] = account
        return jsonify(url=url_for("bounties"))

    return routes
