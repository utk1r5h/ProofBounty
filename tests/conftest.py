from types import SimpleNamespace

import pytest
from web3 import Web3

from proofbounty.chain import count
from proofbounty.compile import compile_contract
from proofbounty.deploy import deploy
from proofbounty.proof import commit_report, create_evidence, report_digest


@pytest.fixture(scope="session")
def artifact():
    return compile_contract()


@pytest.fixture
def lab(artifact):
    w3 = Web3(Web3.EthereumTesterProvider())
    contract, receipt = deploy(w3, artifact)
    sponsor, researcher, reviewer, stranger = w3.eth.accounts[:4]
    for address, role in zip(w3.eth.accounts[:4], (1, 2, 3, 2)):
        contract.functions.registerRole(address, role).transact({"from": w3.eth.accounts[4]})
    now = w3.eth.get_block("latest").timestamp
    submission_deadline = now + 60
    review_deadline = now + 120
    reward = Web3.to_wei(1, "ether")

    def fund(title="Lab portal", validate=True):
        contract.functions.createBounty(
            title, "Local sample application", "One clear finding with evidence",
            reviewer, submission_deadline, review_deadline,
        ).transact({"from": sponsor, "value": reward})
        bounty_id = count(contract, "bounty")
        if validate:
            contract.functions.validateBounty(bounty_id).transact({"from": reviewer})
        return bounty_id

    def submit(bounty_id, author=researcher):
        evidence = create_evidence("The status label disagrees with the displayed value.", [
            {"name": "observation.txt", "data": "TGFib3JhdG9yeQ=="},
        ])
        digest = report_digest(evidence)
        commitment = commit_report(digest, evidence["salt"], bounty_id, author)
        contract.functions.submitReport(bounty_id, commitment).transact({"from": author})
        return SimpleNamespace(id=count(contract, "submission"), evidence=evidence, digest=digest, commitment=commitment)

    def advance_to(timestamp):
        w3.provider.ethereum_tester.time_travel(timestamp)
        w3.provider.ethereum_tester.mine_block()

    deployment = {
        "address": contract.address, "abi": artifact["abi"], "chainId": w3.eth.chain_id,
        "blockNumber": receipt.blockNumber, "blockHash": Web3.to_hex(receipt.blockHash),
        "rpcUrl": "http://127.0.0.1:8545",
    }
    return SimpleNamespace(
        w3=w3, contract=contract, deployment=deployment, reward=reward, fund=fund, submit=submit,
        advance_to=advance_to, sponsor=sponsor, researcher=researcher, reviewer=reviewer,
        stranger=stranger, submission_deadline=submission_deadline, review_deadline=review_deadline,
    )
