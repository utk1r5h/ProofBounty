from eth_account import Account
from eth_account.messages import encode_defunct
from web3 import Web3

from proofbounty.app import create_app
from proofbounty.proof import commit_report, report_digest


def use_session(client, wallet, role):
    with client.session_transaction() as session:
        session["account"] = {"wallet": wallet, "role": role, "username": role}


def signed_headers(lab, challenge, signer):
    key_index = lab.w3.eth.accounts.index(signer)
    key = lab.w3.provider.ethereum_tester.backend.account_keys[key_index]
    signature = Account.sign_message(encode_defunct(text=challenge["message"]), private_key=key)
    return {"X-Evidence-Nonce": challenge["nonce"], "X-Evidence-Signature": Web3.to_hex(signature.signature)}


def test_evidence_requires_the_correct_wallet_and_one_time_signature(lab, tmp_path):
    report = lab.submit(lab.fund())
    app = create_app(lab.contract, lab.deployment, tmp_path)
    client = app.test_client()
    route = f"/api/evidence/{report.id}"

    def challenge(wallet, operation):
        return client.post(route + "/challenge", json={"wallet": wallet, "operation": operation})

    def headers(wallet, operation):
        return signed_headers(lab, challenge(wallet, operation).json, wallet)

    assert client.get(route).status_code == 401
    use_session(client, lab.sponsor, "sponsor")
    assert challenge(lab.sponsor, "read").status_code == 403
    use_session(client, lab.stranger, "researcher")
    assert challenge(lab.stranger, "read").status_code == 403
    use_session(client, lab.reviewer, "reviewer")
    assert challenge(lab.reviewer, "save").status_code == 403
    assert client.get(route, headers=headers(lab.reviewer, "read")).json["code"] == "EVIDENCE_MISSING"

    use_session(client, lab.researcher, "researcher")
    altered = {**report.evidence, "report": "Changed"}
    assert client.put(route, json=altered, headers=headers(lab.researcher, "save")).status_code == 422
    assert client.put(route, json=report.evidence, headers=headers(lab.researcher, "save")).status_code == 204
    assert client.get(route, headers=headers(lab.researcher, "read")).json == report.evidence

    use_session(client, lab.reviewer, "reviewer")
    issued = challenge(lab.reviewer.lower(), "read").json
    assert client.get(route, headers=signed_headers(lab, issued, lab.stranger)).status_code == 401

    authorized = signed_headers(lab, issued, lab.reviewer)

    assert client.put(route, headers=authorized).status_code == 401
    read = client.get(route, headers=authorized)
    assert read.status_code == 200
    assert read.json == report.evidence
    assert read.headers["Cache-Control"] == "no-store"
    assert client.get(route, headers=authorized).status_code == 401


def test_rendered_pages_escape_content_and_expose_public_proof_data_only(lab, tmp_path):
    bounty = lab.fund("<script>alert(1)</script>")
    report = lab.submit(bounty)
    app = create_app(lab.contract, lab.deployment, tmp_path)
    client = app.test_client()
    assert client.get("/").status_code == 302
    use_session(client, lab.researcher, "researcher")
    assert client.get("/").status_code == 200
    page = client.get(f"/bounties/{bounty}").text
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in page
    assert "<script>alert(1)</script>" not in page
    assert client.get("/bounties/0").status_code == 404
    assert client.get("/verify").status_code == 200
    assert "Report committed" in client.get("/activity").text
    assert client.get(f"/api/submissions/{report.id}").json == {
        "id": str(report.id), "bountyId": str(bounty), "researcher": lab.researcher,
        "commitment": Web3.to_hex(report.commitment),
    }
    assert client.get("/api/submissions/12").status_code == 404

    use_session(client, lab.reviewer, "reviewer")
    reviews = client.get("/reviews").text
    assert f"Submission #{report.id}" in reviews
    assert report.evidence["report"] not in reviews
    assert client.get(f"/api/evidence/{report.id}").status_code == 401


def test_python_uses_the_existing_browser_commitment_format():
    package = {
        "version": 1, "salt": "0x" + "42" * 32, "report": 'Café 🚀\nLabel: "Ready"',
        "attachments": [{"name": "résumé.txt", "data": "TGFib3JhdG9yeQ=="}],
    }
    digest = report_digest(package)
    assert Web3.to_hex(digest) == "0x8f99829dd34d875efe05f7999ef62279dce9652fac904c1c1b1091e39acb49c7"
    commitment = commit_report(digest, package["salt"], 7, "0x0000000000000000000000000000000000000001")
    assert Web3.to_hex(commitment) == "0xf8ff8db9c5907608c6380b016dd3398fe94565c4b8ab1e47261aa0e8a606fb60"


def test_my_submissions_lists_confirmed_reports_for_the_author_before_evidence_upload(lab, tmp_path):
    bounty = lab.fund()
    client = create_app(lab.contract, lab.deployment, tmp_path).test_client()
    use_session(client, lab.researcher, "researcher")
    assert "No submissions from this wallet" in client.get("/submissions").text

    report = lab.submit(bounty)
    element_id = f'id="submission-{report.id}"'
    author_page = client.get("/submissions").text
    assert element_id in author_page
    assert report.evidence["report"] not in author_page
    assert "Share a saved evidence package" in author_page

    use_session(client, lab.sponsor, "sponsor")
    assert client.get("/submissions").status_code == 403
    assert element_id in client.get("/sponsor-submissions").text
    sponsor_page = client.get(f"/bounties/{bounty}").text
    assert 'id="prepare-report"' not in sponsor_page

    use_session(client, lab.reviewer, "reviewer")
    assert client.get("/submissions").status_code == 403
    assert element_id in client.get("/reviews").text


def test_login_checks_password_wallet_role_and_scopes(lab, tmp_path):
    from proofbounty.accounts import add_account

    path = tmp_path / "accounts.sqlite3"
    add_account(path, lab.contract, "alice", "Lab-password-123", lab.researcher, "researcher")
    client = create_app(lab.contract, lab.deployment, tmp_path, path).test_client()
    assert client.get("/submissions").status_code == 302
    client.set_cookie("pb_wallet", lab.researcher)
    assert client.get("/submissions").status_code == 302

    def issue(password="Lab-password-123"):
        return client.post("/api/login/challenge", json={"username": "alice", "password": password})

    def verify(challenge, wallet):
        headers = signed_headers(lab, {"nonce": "", **challenge}, wallet)
        return client.post("/api/login/verify", json={"signature": headers["X-Evidence-Signature"]})

    assert issue("wrong-password").status_code == 401
    assert verify(issue().json, lab.reviewer).status_code == 401
    challenge = issue().json
    assert verify(challenge, lab.researcher).status_code == 200
    assert verify(challenge, lab.researcher).status_code == 401
    assert client.get("/submissions").status_code == 200
    assert client.get("/bounties/new").status_code == 403
    assert client.get("/reviews").status_code == 403
    assert client.get("/sponsor-submissions").status_code == 403
    other = lab.submit(lab.fund(), lab.stranger)
    assert client.get(f"/api/submissions/{other.id}").status_code == 403
    assert str(other.commitment.hex()) not in client.get("/activity").text
    client.post("/logout")
    assert client.get("/submissions").status_code == 302


def test_receipts_are_visible_to_sponsor_and_assigned_reviewer(lab, tmp_path):
    bounty = lab.fund()
    event = lab.contract.events.BountyValidated().get_logs(from_block=0)[0]
    route = "/activity/" + Web3.to_hex(event.transactionHash)
    client = create_app(lab.contract, lab.deployment, tmp_path).test_client()
    for wallet, role in ((lab.sponsor, "sponsor"), (lab.reviewer, "reviewer")):
        use_session(client, wallet, role)
        assert "Validate transaction receipt" in client.get("/activity").text
        receipt = client.get(route)
        assert receipt.status_code == 200
        assert "Verified on the local chain" in receipt.text

    use_session(client, lab.researcher, "researcher")
    assert client.get(route).status_code == 403
    assert "<strong>Bounty validated</strong>" not in client.get("/activity").text
    lab.submit(bounty)
    assert "<strong>Bounty validated</strong>" in client.get("/activity").text
