"""Populate the local app with fictional reports and real test transactions."""
import json
import os
from urllib.request import Request, urlopen

from web3 import Web3

from .chain import block_time, load_deployment
from .proof import commit_report, create_evidence, report_digest
from .settings import DEFAULT_PORT


def request_json(base, path, method="GET", body=None, headers=None):
    payload = None if body is None else json.dumps(body).encode()
    request = Request(base + path, data=payload, method=method, headers={
        "Content-Type": "application/json", **(headers or {}),
    })
    with urlopen(request, timeout=10) as response:
        return None if response.status == 204 else json.load(response)


def main():
    contract, deployment = load_deployment()
    w3 = contract.w3
    base = f"http://127.0.0.1:{os.environ.get('PORT', DEFAULT_PORT)}"
    if request_json(base, "/api/deployment")["address"] != deployment["address"]:
        raise SystemExit("Start the application against this deployment before running the demo.")
    sponsor, researcher, reviewer = w3.eth.accounts[:3]
    now = block_time(w3.eth.get_block("latest"))

    def fund(title, scope, rules, reward):
        transaction = contract.functions.createBounty(
            title, scope, rules, reviewer, now + 86400, now + 172800
        ).transact({"from": sponsor, "value": Web3.to_wei(reward, "ether")})
        receipt = w3.eth.wait_for_transaction_receipt(transaction)
        return contract.events.BountyCreated().process_receipt(receipt)[0].args.bountyId

    def submit(bounty_id, report):
        package = create_evidence(report)
        digest = report_digest(package)
        commitment = commit_report(digest, package["salt"], bounty_id, researcher)
        tx = contract.functions.submitReport(bounty_id, commitment).transact({"from": researcher})
        receipt = w3.eth.wait_for_transaction_receipt(tx)
        submission_id = contract.events.ReportSubmitted().process_receipt(receipt)[0].args.submissionId

        path = f"/api/evidence/{submission_id}"
        challenge = request_json(base, path + "/challenge", "POST", {"wallet": researcher, "operation": "save"})
        signed = w3.provider.make_request("personal_sign", [Web3.to_hex(text=challenge["message"]), researcher])
        if "result" not in signed:
            raise RuntimeError("The test account could not sign the evidence challenge.")
        request_json(base, path, "PUT", package, {
            "X-Evidence-Nonce": challenge["nonce"], "X-Evidence-Signature": signed["result"],
        })
        return submission_id, digest, package["salt"]

    completed = fund(
        "Lab inventory labels", "Labels and units shown in the fictional lab inventory.",
        "Include the inconsistent label, its screen, and the expected wording.", "0.2",
    )
    accepted = submit(completed, "The inventory card says grams, but its detail view labels the same value as kilograms.")
    tx = contract.functions.acceptReport(*accepted).transact({"from": reviewer})
    w3.eth.wait_for_transaction_receipt(tx)

    pending = fund(
        "Course portal review", "Date formatting and accessibility in the sample course portal.",
        "Use sample records. Include the displayed value and explain the discrepancy.", "0.45",
    )
    queued, _, _ = submit(pending, "The portal displays the same due date in two different date formats.")
    open_bounty = fund(
        "Campus status dashboard", "Status labels and timestamps in the fictional campus dashboard.",
        "Include the original timestamp and the displayed label.", "0.35",
    )
    print(f"Bounties #{completed} (paid), #{pending} (pending), and #{open_bounty} (open) are ready at {base}.")
    print(f"Reviewer account #2 can open submission #{queued} in Review queue.")


if __name__ == "__main__":
    main()
