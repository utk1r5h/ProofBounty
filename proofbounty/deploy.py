"""Deploy ProofBounty to the running local Hardhat chain."""
import json

from web3 import Web3

from .accounts import ACCOUNTS, sync_roles
from .chain import connect
from .compile import compile_contract
from .settings import BUILD, CHAIN_ID, DEPLOYMENT, RPC_URL


def deploy(w3, artifact):
    factory = w3.eth.contract(abi=artifact["abi"], bytecode=artifact["bytecode"])
    # Account #4 administers roles separately from the three demo participants.
    tx = factory.constructor().transact({"from": w3.eth.accounts[4]})
    receipt = w3.eth.wait_for_transaction_receipt(tx)
    if receipt.status != 1:
        raise RuntimeError("The deployment transaction reverted.")
    return w3.eth.contract(address=receipt.contractAddress, abi=artifact["abi"]), receipt


def main():
    w3 = connect()
    if not w3.is_connected() or w3.eth.chain_id != CHAIN_ID:
        raise SystemExit("Start the local Hardhat chain with npm run chain.")
    artifact = compile_contract()
    contract, receipt = deploy(w3, artifact)
    sync_roles(ACCOUNTS, contract)
    deployment = {
        "address": contract.address,
        "chainId": CHAIN_ID,
        "rpcUrl": RPC_URL,
        "blockNumber": receipt.blockNumber,
        "blockHash": Web3.to_hex(receipt.blockHash),
        "abi": artifact["abi"],
    }
    BUILD.mkdir(exist_ok=True)
    DEPLOYMENT.write_text(json.dumps(deployment, indent=2) + "\n")
    print(f"ProofBounty deployed to {contract.address} in block {receipt.blockNumber}.")


if __name__ == "__main__":
    main()
