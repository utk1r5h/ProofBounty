# ProofBounty

ProofBounty is a Python web application for the Fundamentals of Blockchain Technology Lab (26B16CS317). A sponsor funds a bounty with test ETH, a researcher registers a salted commitment to a private report, and an assigned reviewer decides whether the report earns the reward. The Solidity contract records the decision and handles payment and refunds. The activity screen reads the contract's original events.

## Technology

| Layer | What runs there |
| --- | --- |
| Python and Flask | Server-rendered pages, public contract reads, private evidence storage, wallet-signature verification, deployment, and demo commands |
| Python and Web3.py | Ethereum RPC, contract calls and events, Keccak hashing, and ABI encoding |
| Solidity and Hardhat | Bounty state, deadlines, reviewer permissions, commitments, and test ETH transfers |
| HTML, CSS, and browser JavaScript | Jinja templates render the pages. The browser modules call MetaMask and hash private files locally. |
| pytest and PyEVM | Contract and Flask integration tests on an isolated test chain |

Node.js provides the pinned Hardhat node, Solidity compiler, and ethers browser module. Flask serves that module from the local installation. Flask and Web3.py handle the application and chain reads. [Flask quickstart](https://flask.palletsprojects.com/en/stable/quickstart/), [Web3.py contracts](https://web3py.readthedocs.io/en/v7.14.0/web3.contract.html)

## Run locally

Use Python 3.11 or 3.12, Node.js 20.19 or newer, npm, and a browser with MetaMask. Run the following commands from this folder. The migration was verified with Python 3.12.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
```

On Windows PowerShell, create the environment with `py -3.12 -m venv .venv` and activate it with `.\.venv\Scripts\Activate.ps1`.

```sh
# Terminal 1. Keep the chain running.
npm run chain

# Terminal 2. Activate .venv in this terminal too.
python -m proofbounty.deploy
python -m proofbounty.accounts demo
python -m proofbounty
```

Open [ProofBounty locally](http://127.0.0.1:5173). Copy the three generated usernames and passwords when the account command displays them. A repeat run reports existing accounts without replacing their passwords. Import Hardhat test accounts **#0**, **#1**, and **#2** into MetaMask using the local node's printed test keys. The app receives the username, password, and a wallet signature. Wallet keys are entered only in MetaMask. [Hardhat Network overview](https://v2.hardhat.org/hardhat-network/docs/overview), [MetaMask account import](https://support.metamask.com/start/how-to-import-an-account)

Use **ProofBounty Local**, RPC **http://127.0.0.1:8545**, chain ID **31337**, and currency **ETH** for manual MetaMask setup.

| Account | Permissions |
| --- | --- |
| #0 Sponsor | Fund bounties, see submission metadata and logs on their bounties, validate transaction receipts, and refund unused escrow after the review deadline |
| #1 Researcher | View bounties, submit reports to validated bounties, manage their own evidence, and see their own results and related activity |
| #2 Reviewer | Validate assigned bounties, read assigned private reports, accept or reject those reports, and validate related transaction receipts |

To register a different test wallet, run `python -m proofbounty.accounts add USERNAME ROLE WALLET_ADDRESS`. It prompts for a password and registers the role using Hardhat account #4, the local deployer. Keep this admin account separate from the three presentation roles. Choose `sponsor`, `researcher`, or `reviewer` for ROLE. Each wallet is assigned one role per deployment.

The login database stores password hashes in `.private/accounts.sqlite3`. Deploying a fresh contract reapplies those wallet roles. Old bounties and submissions belong to their original contract, and deployment-specific evidence stays in its original local directory. After a server restart, log in again. This is a one-machine Hardhat lab using publicly known test accounts and a local administrator. On-chain metadata remains readable through the blockchain even when application pages are role-filtered.

## Lab walkthrough

1. Select MetaMask account #0 and log in as **sponsor**. Create a bounty, fund it with test ETH, and paste account #2's public address as the reviewer.
2. Log out, switch to MetaMask account #2, and log in as **reviewer**. Open that bounty and choose **Validate bounty**. This on-chain action opens submissions.
3. Log out, switch to account #1, and log in as **researcher**. Open the bounty, prepare a report, download the evidence JSON, and choose **Register on-chain**. Confirm the transaction and then choose **Share private evidence**, or upload your backup later from **My submissions**.
4. Verify the package in **Verify proof** as the researcher. Change the report text or an attachment in a copy of the package to demonstrate a commitment mismatch.
5. Log back in as reviewer #2. In **Review queue**, open private evidence with a signature, then accept and pay or reject the report. Log back in as the researcher to see the result.
6. Open **Activity** as the sponsor or reviewer. Expand a transaction and choose **Validate transaction receipt** to check its mined status and confirm the contract emitted the recorded event. This is a read-only check.
7. After the review deadline on an unpaid bounty, the sponsor can reclaim escrow.

With the chain and Flask running, `python -m proofbounty.demo` optionally creates three fictional bounties. It asks for the demo researcher's password and exercises the signed evidence API.

## Where to read the implementation

| File | What to present |
| --- | --- |
| [contracts/ProofBounty.sol](contracts/ProofBounty.sol) | `createBounty`, `submitReport`, `acceptReport`, `rejectReport`, `refundBounty`, and contract events |
| [proofbounty/accounts.py](proofbounty/accounts.py) and [proofbounty/auth.py](proofbounty/auth.py) | Account provisioning, password hashes, wallet login challenge, and signed session |
| [proofbounty/app.py](proofbounty/app.py) | Flask routes that load the board, show submissions by wallet, render activity, and expose public proof data |
| [proofbounty/chain.py](proofbounty/chain.py) | Web3.py provider, named bounty and submission records, reads at a single block, and event ordering |
| [proofbounty/evidence.py](proofbounty/evidence.py) | Issue a challenge, recover the signer, check the on-chain role, and save or retrieve private evidence |
| [proofbounty/proof.py](proofbounty/proof.py) | Normalize evidence, generate a salt, hash the report, encode a commitment, and compare it with the chain |
| [proofbounty/templates/bounty.html](proofbounty/templates/bounty.html), [proofbounty/templates/reports.html](proofbounty/templates/reports.html), and [proofbounty/templates/verify.html](proofbounty/templates/verify.html) | Researcher, reviewer, and proof verification views |
| [proofbounty/static/wallet.js](proofbounty/static/wallet.js), [proofbounty/static/proof.js](proofbounty/static/proof.js), and [proofbounty/static/app.js](proofbounty/static/app.js) | MetaMask calls, local file hashing and signed evidence requests, and browser form handlers |
| [proofbounty/compile.py](proofbounty/compile.py), [proofbounty/deploy.py](proofbounty/deploy.py), and [proofbounty/demo.py](proofbounty/demo.py) | Compile with pinned Solidity, deploy using Web3.py, and generate fictional lab examples |
| [tests/test_contract.py](tests/test_contract.py) and [tests/test_evidence.py](tests/test_evidence.py) | Python tests for Solidity rules, balances, event order, evidence access, HTML rendering, and hash compatibility |

### 1. Login, funding, and bounty validation

Flask checks the password hash, then verifies a single-use wallet signature before issuing a signed session for the registered account. Flask scopes routes and records by that session. Solidity independently checks the wallet role and bounty assignment for every transaction.

On the funding form, the browser converts the ETH amount to wei and asks MetaMask to call `createBounty` with that amount as `msg.value`. Solidity holds the funds, records the caller as sponsor, stores the assigned reviewer and posted terms, and emits `BountyCreated`. The assigned reviewer calls `validateBounty` before research submissions open. The Python board reads records at the same block so its counts and rows agree.

### 2. Commitment and local verification

Each evidence package has a `version`, `report`, `attachments`, and `salt`. File names and base64 attachment contents are part of the report digest. The package supports five attachments totaling 3 MiB and report text up to 100,000 characters. A fresh package uses a random 32-byte salt.

```text
reportDigest = keccak256(UTF8(JSON({ version, report, attachments })))
commitment   = keccak256(abi.encode(reportDigest, salt, bountyId, researcherAddress))
```

Both Python and the browser normalize field order and use compact UTF-8 JSON. Report whitespace and attachment content, file names, and order affect the digest. The Solidity and browser encoders use ABI types `bytes32`, `bytes32`, `uint256`, and `address`.

`submitReport` records the ID, caller, commitment, timestamp, and pending status. It rejects a repeated commitment from the same wallet on the same bounty. A different salt produces a new commitment, so the reviewer handles duplicate findings during private review.

On **Verify proof**, Flask returns the public submission metadata. The browser hashes the file locally and compares the result with the on-chain commitment. The evidence file only leaves the browser when the author chooses to share it.

### 3. Private evidence and signed access

```mermaid
sequenceDiagram
    participant Browser as Author or reviewer
    participant Flask as Python evidence API
    participant Chain as Solidity contract
    participant Disk as Private evidence directory
    Browser->>Flask: Request a challenge for the submission and action
    Flask->>Chain: Check the author and assigned reviewer
    Flask-->>Browser: Return a single-use challenge
    Browser->>Browser: Sign the message with MetaMask
    Browser->>Flask: Send the nonce and signature
    Flask->>Chain: Recheck the recovered wallet and commitment
    Flask->>Disk: Read matching evidence or verify and save it
    Flask-->>Browser: Return private evidence or acknowledge the upload


```

| Endpoint | Behavior |
| --- | --- |
| `POST /api/evidence/<id>/challenge` | Issue a five-minute challenge bound to the deployment, wallet, action, and submission. |
| `PUT /api/evidence/<id>` | Recover the signer and consume the challenge. The author can save evidence that matches the on-chain commitment. |
| `GET /api/evidence/<id>` | Read the evidence after authorizing the author or assigned reviewer. |

The local Flask service stores JSON in the ignored `.private/` directory. The deployment directory and evidence files have restricted permissions. The machine operator can read the stored files. The setup uses synthetic reports, test accounts, and one local machine.

### 4. Reviewer decision, escrow, and history

Before accepting, the browser checks that the evidence opens the commitment. The reviewer evaluates the report against the scope and eligibility rules. `acceptReport` checks that the caller is the reviewer, the report is pending, the escrow is open, and the review deadline has yet to pass. It recomputes the commitment with the supplied digest and salt, marks the report and bounty as accepted and paid, and transfers ETH. A transfer failure reverts the whole transaction. A rejection records the decision and leaves the escrow funded.

There is one reviewer and one reward per bounty. New submissions stop at the submission deadline. A pending report can be reviewed before the review deadline, including while submissions are open. At or after the review deadline, the sponsor can reclaim unused funds. Once escrow is paid or refunded, the UI displays undecided reports as **Closed** while their original on-chain status stays **Pending**.

The complete report and attachments stay off-chain. Accepting a report makes the digest and salt visible in transaction calldata because Solidity checks the opening. Activity comes from contract events and shows the original transaction hashes. The contract uses EVM timestamps, and pages use the later of the last block time and the current wall clock when they load.

## Team responsibilities from the synopsis

| Teammate | Code and flow to present |
| --- | --- |
| Utkarsh Shukla | Bounty, submission, and escrow logic in Solidity. Pair with Parnit on permissions and reward-rule tests. |
| Parnit Gupta | Hashing, salt generation, verification, and blockchain integration using Web3.py and the wallet bridge. Pair with Utkarsh on transaction tests. |
| Kushagra Sharma | Researcher views, evidence backup and recovery. Pair with Sidharth on MetaMask status and form validation. |
| Sidharth Gupta | Bounty and reviewer dashboards and event history. Pair with Kushagra on UI flows and event-based tests. |

## Verification commands

```sh
python -m proofbounty.compile
python -m pip install -r requirements-dev.txt
python -m pytest
```

Compilation writes `build/ProofBounty.json`. Deployment compiles the same source and writes `build/deployment.json`. The Python test suite deploys to a fresh in-process Ethereum chain, uses temporary evidence directories, and checks funding, deadlines, altered evidence, duplicate commitments, role permissions, rejection, payout, refund, signed reads and writes, and challenge replay.
