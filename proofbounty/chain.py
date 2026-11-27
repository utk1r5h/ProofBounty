"""Read the contract and translate Solidity tuples into named Python records."""
import json
import time
from dataclasses import dataclass

from web3 import Web3

from .settings import DEPLOYMENT, RPC_URL, ROOT

EVENT_NAMES = ("BountyCreated", "BountyValidated", "ReportSubmitted", "ReportReviewed", "RewardPaid", "EscrowRefunded")


@dataclass(frozen=True)
class Bounty:
    id: int
    sponsor: str
    reviewer: str
    title: str
    scope: str
    rules: str
    reward: int
    submission_deadline: int
    review_deadline: int
    status: int
    validated: bool

    def label(self, now):
        if self.status == 1:
            return "Paid"
        if self.status == 2:
            return "Refunded"
        if now >= self.review_deadline:
            return "Refund available"
        if now >= self.submission_deadline:
            return "In review"
        return "Open" if self.validated else "Awaiting validation"


@dataclass(frozen=True)
class Submission:
    id: int
    bounty_id: int
    researcher: str
    commitment: bytes
    submitted_at: int
    status: int

    @property
    def commitment_hex(self):
        return Web3.to_hex(self.commitment)

    def label(self, bounty, now):
        if self.status == 1:
            return "Accepted"
        if self.status == 2:
            return "Rejected"
        if bounty.status or now >= bounty.review_deadline:
            return "Closed"
        return "Pending"


def connect(rpc_url=RPC_URL):
    return Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 3}))


def load_deployment():
    deployment = json.loads(DEPLOYMENT.read_text())
    w3 = connect(deployment["rpcUrl"])
    block = w3.eth.get_block(deployment["blockNumber"])
    if (w3.eth.chain_id != deployment["chainId"] or
            Web3.to_hex(block.hash) != deployment["blockHash"] or
            not w3.eth.get_code(deployment["address"])):
        raise RuntimeError("Deployment does not match the running chain. Run the deployment command again.")

    contract = w3.eth.contract(address=deployment["address"], abi=deployment["abi"])
    return contract, deployment


def private_directory(deployment):
    return ROOT / ".private" / f"{deployment['address']}-{deployment['blockHash']}"


def get_bounty(contract, bounty_id, block="latest"):
    values = contract.functions.getBounty(bounty_id).call(block_identifier=block)
    return Bounty(bounty_id, *values)


def get_submission(contract, submission_id, block="latest"):
    values = contract.functions.getSubmission(submission_id).call(block_identifier=block)
    return Submission(submission_id, *values)


def block_time(block):
    return max(block.timestamp, int(time.time()))


def count(contract, kind, block="latest"):
    function = contract.functions.bountyCount if kind == "bounty" else contract.functions.submissionCount
    return function().call(block_identifier=block)


def read_board(contract):
    block = contract.w3.eth.get_block("latest")
    bounties = [get_bounty(contract, index, block.number)
                for index in range(1, count(contract, "bounty", block.number) + 1)]
    return bounties, count(contract, "submission", block.number), block_time(block)


def read_history(contract, from_block):
    end = contract.w3.eth.block_number
    events = []
    for name in EVENT_NAMES:
        event = getattr(contract.events, name)()
        events.extend(event.get_logs(from_block=from_block, to_block=end))
    return sorted(events, key=lambda event: (event.blockNumber, event.logIndex), reverse=True)
