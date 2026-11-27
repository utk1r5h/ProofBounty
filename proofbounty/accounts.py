"""Provision local login accounts and register their wallet roles on the contract."""
import argparse
import getpass
import os
import re
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path

from web3 import Web3
from werkzeug.security import generate_password_hash

from .chain import load_deployment
from .settings import ROOT

ROLES = {"sponsor": 1, "researcher": 2, "reviewer": 3}
ACCOUNTS = ROOT / ".private" / "accounts.sqlite3"


def database(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.execute("""CREATE TABLE IF NOT EXISTS accounts (
        username TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
        wallet TEXT NOT NULL UNIQUE, role TEXT NOT NULL
    )""")
    return connection


def ensure_role(contract, wallet, role):
    expected = ROLES[role]
    existing = contract.functions.roles(wallet).call()
    if existing == expected:
        return
    if existing:
        raise ValueError("This wallet already has a different on-chain role.")
    tx = contract.functions.registerRole(wallet, expected).transact({"from": contract.functions.roleAdmin().call()})
    if contract.w3.eth.wait_for_transaction_receipt(tx).status != 1:
        raise RuntimeError("Role registration reverted.")


def add_account(path, contract, username, password, wallet, role):
    username = username.strip().lower()
    if not re.fullmatch(r"[a-z0-9_.-]{3,32}", username) or not 8 <= len(password) <= 256:
        raise ValueError("Use a 3–32 character username and a password of 8–256 characters.")
    if role not in ROLES or not Web3.is_address(wallet):
        raise ValueError("Choose a valid wallet address and role.")
    wallet = Web3.to_checksum_address(wallet)
    with closing(database(path)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            "INSERT INTO accounts VALUES (?, ?, ?, ?)",
            (username, generate_password_hash(password), wallet, role),
        )
        ensure_role(contract, wallet, role)


def sync_roles(path, contract):
    if not path.is_file():
        return
    with closing(database(path)) as conn:
        for row in conn.execute("SELECT wallet, role FROM accounts"):
            ensure_role(contract, row["wallet"], row["role"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("add")
    add.add_argument("username")
    add.add_argument("role", choices=ROLES)
    add.add_argument("wallet")
    commands.add_parser("demo")
    args = parser.parse_args()
    contract, _ = load_deployment()
    try:
        if args.command == "add":
            password = getpass.getpass("New password: ")
            if password != getpass.getpass("Confirm password: "):
                raise ValueError("Passwords did not match.")
            add_account(ACCOUNTS, contract, args.username, password, args.wallet, args.role)
            print("Account registered.")
        else:
            for wallet, role in zip(contract.w3.eth.accounts, ROLES):
                with closing(database(ACCOUNTS)) as conn:
                    existing = conn.execute("SELECT username, role FROM accounts WHERE wallet = ?", (wallet,)).fetchone()
                if existing:
                    if existing["role"] != role:
                        raise ValueError(f"Wallet {wallet} is assigned to {existing['role']}.")
                    print(f"{existing['username']} ({role}) already exists. Use its existing password.")
                    continue
                password = secrets.token_urlsafe(12)
                add_account(ACCOUNTS, contract, role, password, wallet, role)
                print(f"{role} | {wallet} | one-time display of password: {password}")
    except (ValueError, sqlite3.IntegrityError) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()
