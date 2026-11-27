import pytest
from eth_tester.exceptions import TransactionFailed
from web3 import Web3

from proofbounty.chain import get_bounty, get_submission, read_history
from proofbounty.proof import commit_report, evidence_matches, report_digest


def test_funding_requires_a_reward_reviewer_and_ordered_deadlines(lab):
    create = lab.contract.functions.createBounty
    deadline = lab.submission_deadline
    review = lab.review_deadline

    funding = {"from": lab.sponsor, "value": lab.reward}

    with pytest.raises(TransactionFailed, match="Fund the reward"):
        create("Title", "Scope", "Rules", lab.reviewer, deadline, review).transact({"from": lab.sponsor})
    with pytest.raises(TransactionFailed, match="Reviewer is required"):
        create("Title", "Scope", "Rules", "0x" + "00" * 20, deadline, review).transact(funding)
    with pytest.raises(TransactionFailed, match="Review deadline must follow"):
        create("Title", "Scope", "Rules", lab.reviewer, deadline, deadline).transact(funding)

    bounty = get_bounty(lab.contract, lab.fund())
    assert (bounty.sponsor, bounty.reviewer, bounty.reward) == (lab.sponsor, lab.reviewer, lab.reward)
    assert bounty.rules == "One clear finding with evidence"
    assert lab.w3.eth.get_balance(lab.contract.address) == lab.reward


def test_commitment_binds_report_attachments_salt_bounty_and_author(lab):
    bounty_id = lab.fund()
    report = lab.submit(bounty_id)
    submission = get_submission(lab.contract, report.id)
    salt = report.evidence["salt"]
    assert lab.contract.functions.computeCommitment(report.digest, salt, bounty_id, lab.researcher).call() == report.commitment
    assert evidence_matches(report.evidence, submission)
    assert not evidence_matches({**report.evidence, "report": report.evidence["report"] + " "}, submission)
    assert not evidence_matches({**report.evidence, "attachments": []}, submission)
    assert not evidence_matches({**report.evidence, "salt": "0x" + "00" * 32}, submission)
    assert commit_report(report.digest, salt, bounty_id + 1, lab.researcher) != report.commitment
    assert commit_report(report.digest, salt, bounty_id, lab.stranger) != report.commitment

    altered = report_digest({**report.evidence, "report": "Changed"})
    with pytest.raises(TransactionFailed, match="Commitment does not match"):
        lab.contract.functions.acceptReport(report.id, altered, salt).transact({"from": lab.reviewer})


def test_duplicate_commitments_conflicting_roles_and_late_submissions(lab):

    bounty_id = lab.fund()
    report = lab.submit(bounty_id)
    submit = lab.contract.functions.submitReport
    with pytest.raises(TransactionFailed, match="Duplicate commitment"):

        submit(bounty_id, report.commitment).transact({"from": lab.researcher})
    with pytest.raises(TransactionFailed, match="Commitment is required"):
        submit(bounty_id, bytes(32)).transact({"from": lab.researcher})
    for party in (lab.sponsor, lab.reviewer):
        with pytest.raises(TransactionFailed, match="Researcher role required"):
            submit(bounty_id, report.commitment).transact({"from": party})

    other_hash = commit_report(report.digest, report.evidence["salt"], bounty_id, lab.stranger)
    submit(bounty_id, other_hash).transact({"from": lab.researcher})
    submit(bounty_id, other_hash).transact({"from": lab.stranger})
    with pytest.raises(TransactionFailed, match="Commitment does not match"):
        lab.contract.functions.acceptReport(2, report.digest, report.evidence["salt"]).transact({"from": lab.reviewer})
    lab.contract.functions.acceptReport(3, report.digest, report.evidence["salt"]).transact({"from": lab.reviewer})

    still_funded = lab.fund()
    lab.advance_to(lab.submission_deadline)
    with pytest.raises(TransactionFailed, match="Submission deadline passed"):
        submit(still_funded, report.commitment).transact({"from": lab.researcher})


def test_only_reviewer_decides_and_payout_only_happens_once(lab):
    bounty_id = lab.fund()
    first = lab.submit(bounty_id)
    second = lab.submit(bounty_id)
    third = lab.submit(bounty_id, lab.stranger)
    accept = lab.contract.functions.acceptReport
    reject = lab.contract.functions.rejectReport
    reviewer = {"from": lab.reviewer}

    with pytest.raises(TransactionFailed, match="Only the reviewer may decide"):
        reject(first.id).transact({"from": lab.sponsor})
    with pytest.raises(TransactionFailed, match="Only the reviewer may decide"):
        accept(second.id, second.digest, second.evidence["salt"]).transact({"from": lab.stranger})
    reject(first.id).transact(reviewer)
    assert get_submission(lab.contract, first.id).status == 2
    assert lab.w3.eth.get_balance(lab.contract.address) == lab.reward
    with pytest.raises(TransactionFailed, match="Report is already reviewed"):
        accept(first.id, first.digest, first.evidence["salt"]).transact(reviewer)

    lab.advance_to(lab.submission_deadline)
    before = lab.w3.eth.get_balance(lab.researcher)
    accept(second.id, second.digest, second.evidence["salt"]).transact(reviewer)
    assert get_submission(lab.contract, second.id).status == 1
    assert get_bounty(lab.contract, bounty_id).status == 1
    assert lab.w3.eth.get_balance(lab.researcher) == before + lab.reward
    assert lab.w3.eth.get_balance(lab.contract.address) == 0
    with pytest.raises(TransactionFailed, match="Escrow is closed"):
        accept(third.id, third.digest, third.evidence["salt"]).transact(reviewer)
    with pytest.raises(TransactionFailed, match="Escrow is closed"):
        lab.contract.functions.refundBounty(bounty_id).transact({"from": lab.sponsor})

    events = list(reversed(read_history(lab.contract, lab.deployment["blockNumber"])))
    assert [event.event for event in events] == [
        "BountyCreated", "BountyValidated", "ReportSubmitted", "ReportSubmitted", "ReportSubmitted",
        "ReportReviewed", "ReportReviewed", "RewardPaid",
    ]
    assert events[-1].args.amount == lab.reward


def test_only_sponsor_can_refund_after_the_review_window(lab):
    bounty_id = lab.fund()
    report = lab.submit(bounty_id)
    refund = lab.contract.functions.refundBounty(bounty_id)
    with pytest.raises(TransactionFailed, match="Review window is still open"):
        refund.transact({"from": lab.sponsor})
    lab.advance_to(lab.review_deadline)
    with pytest.raises(TransactionFailed, match="Only the sponsor may refund"):
        refund.transact({"from": lab.stranger})
    with pytest.raises(TransactionFailed, match="Review deadline passed"):
        lab.contract.functions.rejectReport(report.id).transact({"from": lab.reviewer})
    before = lab.w3.eth.get_balance(lab.sponsor)
    tx = refund.transact({"from": lab.sponsor})
    receipt = lab.w3.eth.wait_for_transaction_receipt(tx)
    assert lab.w3.eth.get_balance(lab.sponsor) == before + lab.reward - receipt.gasUsed * receipt.effectiveGasPrice
    assert get_bounty(lab.contract, bounty_id).status == 2
    assert lab.contract.events.EscrowRefunded().process_receipt(receipt)[0].args.amount == lab.reward
    with pytest.raises(TransactionFailed, match="Escrow is closed"):
        refund.transact({"from": lab.sponsor})


def test_roles_and_bounty_validation_are_enforced_on_chain(lab):
    functions = lab.contract.functions
    with pytest.raises(TransactionFailed, match="Sponsor role required"):
        functions.createBounty("Title", "Scope", "Rules", lab.reviewer, lab.submission_deadline,
                               lab.review_deadline).transact({"from": lab.researcher, "value": lab.reward})

    bounty = lab.fund(validate=False)
    with pytest.raises(TransactionFailed, match="awaits reviewer validation"):
        lab.submit(bounty)
    with pytest.raises(TransactionFailed, match="Only the assigned reviewer may validate"):
        functions.validateBounty(bounty).transact({"from": lab.sponsor})
    functions.validateBounty(bounty).transact({"from": lab.reviewer})
    assert lab.submit(bounty).id == 1
    with pytest.raises(TransactionFailed, match="Only the role admin"):
        functions.registerRole(lab.researcher, 1).transact({"from": lab.sponsor})
    with pytest.raises(TransactionFailed, match="already has a role"):
        functions.registerRole(lab.researcher, 1).transact({"from": lab.w3.eth.accounts[4]})
