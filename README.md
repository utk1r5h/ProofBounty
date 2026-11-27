# ProofBounty

ProofBounty is a local Ethereum dApp for the Fundamentals of Blockchain Technology Lab (26B16CS317). A sponsor funds a bounty with test ETH, a researcher registers a salted commitment to a private report, and an assigned reviewer decides whether the report earns the reward. The contract records the decision and releases or refunds the escrow. The activity screen reads the original contract events.

## Run locally

Use Node.js 20.19 or newer, npm, and a browser with the MetaMask extension. Run all commands from this project folder.

```sh
npm ci

# Terminal 1. Keep the chain running.
npm run chain

# Terminal 2.
npm run deploy
npm run dev
```

Open [ProofBounty locally](http://127.0.0.1:5173). The board, activity, and file verification work without a wallet. To send transactions or access private evidence, import Hardhat's printed **test account** keys into MetaMask. These are publicly known keys for use with test ETH on this lab chain. [Hardhat Network overview](https://v2.hardhat.org/hardhat-network/docs/overview)

| Hardhat account | Use during the lab |
| --- | --- |
| #0 | Sponsor who creates the bounty and can refund unspent funds |
| #1 | Researcher who commits and shares the report |
| #2 | Reviewer who reads the report and accepts or rejects |
| #3 | Unassigned wallet for permission checks |

Choose **Connect MetaMask** in the app. If you need to add the network manually, use **ProofBounty Local**, RPC **http://127.0.0.1:8545**, chain ID **31337**, and currency symbol **ETH**. Approve the local-network switch and select the role's account in the extension. [MetaMask custom network setup](https://support.metamask.com/configure/networks/how-to-add-a-custom-network-rpc/)

With the chain and app running, you can optionally populate the dashboard with fictional reports. Each run adds three bounties and uses real local transactions and the signed evidence API.

```sh
npm run demo
```

To serve the built frontend, run `npm run build` and then `npm start` in place of `npm run dev`. Restart the app after each deploy. Restarting Hardhat starts a fresh chain. Deploy again before starting the app, and clear MetaMask's activity for the lab network if it holds stale transactions or nonces. The app groups evidence by deployment, so an old deployment's files remain on disk until you remove them.

## Lab walkthrough

1. **Fund a bounty.** As account #0, choose **Create bounty**. Enter the title, scope, eligibility rules, account #2's address, a test ETH reward, and the two deadlines. Confirm the transaction in MetaMask. The funded amount appears in the board's escrow total.
2. **Prepare and commit a report.** Switch to account #1, open the bounty, and choose **Prepare commitment**. Enter a fictional report and optionally attach supporting files. Generate the commitment, download the evidence JSON as a backup, and choose **Register on-chain**. Confirm the transaction and note the submission ID.
3. **Share the evidence.** Choose **Share private evidence** and sign the wallet prompt. This signature authorizes an off-chain upload without a blockchain transaction or gas fee. If you leave or decline the prompt after registering, open **My submissions**, expand **Share a saved evidence package**, and upload the backup for that submission.
4. **Check the proof.** In **Verify proof**, enter the submission ID and choose the downloaded JSON. The app shows the digest and both commitments. Save a copy with a change inside the `report` string or in an attachment and verify it again. The edited input fails the proof check. Changing whitespace around JSON fields preserves the same report data.
5. **Review and settle.** Switch to account #2 and open **Review queue**. Open the private evidence with a wallet signature. Check the proof and read the bounty terms. Choose **Accept and pay** to pay the full reward in the same transaction, or **Reject report** to keep the reward in escrow. Use a second report to demonstrate both decisions on the same bounty. Acceptance settles that bounty.
6. **Inspect the chain record.** In **Activity**, expand events to see the transaction hash and, for submissions, the commitment. The history shows creation, registration, decisions, payout, and any refund. Use a fresh bounty if you want to demonstrate the refund separately.
7. **Refund unused escrow.** When the review deadline is reached, account #0 can open an unpaid bounty and click **Refund escrow**. For a faster demo, the automated tests advance the local clock to cover the precise deadline checks.

## Where to read the code

| File | Where each flow starts |
| --- | --- |
| [contracts/ProofBounty.sol](contracts/ProofBounty.sol) | `createBounty`, `submitReport`, `acceptReport`, `rejectReport`, `refundBounty`, and the five public events |
| [shared/proof.js](shared/proof.js) | Evidence format, 32-byte salt, report digest, commitment, and comparison |
| [web/src/chain.js](web/src/chain.js) | MetaMask account and chain changes, ethers signers, consistent board reads at one block, event queries |
| [web/src/Bounties.jsx](web/src/Bounties.jsx) | Bounty board, on-chain terms, funding form, and sponsor refund |
| [web/src/Reports.jsx](web/src/Reports.jsx) | Researcher draft and backup, registration, evidence sharing and recovery, reviewer queue, and standalone verification |
| [shared/evidence-client.js](shared/evidence-client.js) | Request a challenge, sign its message, and make the authenticated read or write |
| [server/evidence.js](server/evidence.js) | Read wallet permissions from Solidity, check the signature and evidence, and read or write the private file |
| [web/src/Activity.jsx](web/src/Activity.jsx) | Display contract logs and transaction hashes |
| [scripts/compile.js](scripts/compile.js) and [scripts/deploy.js](scripts/deploy.js) | Compile with pinned local solc and deploy the bytecode. Deployment metadata goes in `build/deployment.json`. |
| [test/contract.test.js](test/contract.test.js) and [test/evidence.test.js](test/evidence.test.js) | Assert contract behavior, event ordering and balances, and use signed HTTP requests against a real local contract |

### 1. Fund the bounty and escrow

The funding form reads its fields, parses the reward with ethers `parseEther`, and calls the contract through a MetaMask signer. The transaction's `msg.value` is the entire reward, held by the contract. `createBounty` sets the caller as sponsor and saves the named reviewer, the scope and eligibility text, and the deadlines. It returns the new bounty ID and emits `BountyCreated`. Read operations use the local RPC provider, and the app uses the wallet provider for writes. [ethers provider documentation](https://docs.ethers.org/v6/api/providers/)

### 2. Build the proof and register it

The browser generates a random 32-byte salt. An evidence package contains `version`, `report`, `attachments`, and `salt`. Each attachment contributes its filename and base64-encoded bytes. The project supports up to five attachments totaling 3 MiB and report text up to 100,000 characters.

```text
reportDigest = keccak256(UTF8(JSON.stringify({ version, report, attachments })))
commitment   = keccak256(abi.encode(reportDigest, salt, bountyId, researcherAddress))
```

`normalizeEvidence` builds the fields in a fixed order before hashing. Report whitespace and attachment contents, names, and order affect the digest. The salt is outside the digest and enters the commitment as a separate `bytes32`. The bounty ID and the researcher address bind the commitment to its intended record. Solidity uses the same four ABI types as ethers: `bytes32`, `bytes32`, `uint256`, `address`.

`submitReport` stores the bounty ID, sender, commitment, block timestamp, and `Pending` status. It rejects identical commitments from the same wallet on the same bounty. A new salt produces a different commitment, so detecting equivalent findings is part of private review.

### 3. Share and retrieve private evidence

```mermaid
sequenceDiagram
    participant Browser as Author or reviewer
    participant API as Local evidence API
    participant Chain as ProofBounty contract
    participant Disk as Private evidence directory
    Browser->>API: Request a challenge for a submission and action
    API->>Chain: Read author and assigned reviewer
    API-->>Browser: Return a single-use challenge
    Browser->>Browser: Sign the challenge with MetaMask
    Browser->>API: Send nonce and signature with the read or save request
    API->>Chain: Recheck wallet access and commitment
    API->>Disk: Read package or verify and save package
    API-->>Browser: Return private evidence or acknowledge the upload
```

| Endpoint | Action |
| --- | --- |
| `POST /api/evidence/:id/challenge` | Request a five-minute signature challenge for `read` or `save`. The signed text includes the deployment, submission, action, wallet, expiration, and nonce. |
| `PUT /api/evidence/:id` | Recover the signer, consume the challenge, and authorize the report author. Recompute the commitment before atomically saving the file. |
| `GET /api/evidence/:id` | Recover the signer, consume the challenge, and authorize the report author or the assigned reviewer before reading. |

The local server keeps files under the ignored `.private/` directory with restricted filesystem permissions. A sponsor has evidence access if they are also the assigned reviewer. The server operator and anyone with access to the local files can read them. This lab uses synthetic reports, test accounts, one local machine, and plain JSON evidence at rest.

### 4. Verify, review, and pay

The verification page reads a submission by ID and recomputes the digest and commitment in the browser. The same helper verifies the report shown in the reviewer queue. A match proves that the package corresponds to the stored commitment. The reviewer decides whether it satisfies the posted scope and eligibility text.

`acceptReport` checks the reviewer, pending status, escrow state, and review deadline. It recomputes the commitment with the supplied digest and salt. On success, it sets the report to `Accepted` and the bounty to `Paid` before sending ETH to the researcher. A failed transfer reverts the entire transaction. `rejectReport` records `Rejected` and leaves the escrow funded. The contract allows at most one successful payout per bounty.

The full report and attachments stay off-chain. The digest and salt become visible in acceptance transaction calldata because Solidity checks the opening. Anyone who already has a candidate package can check it against that digest. The transaction events record IDs, addresses, commitments and decisions, or amounts, depending on the event.

### 5. Deadlines, refunds, and status

| Contract rule | Effect |
| --- | --- |
| Before the submission deadline | Researchers may commit while the bounty is funded. The sponsor and reviewer for that bounty cannot submit. |
| Before the review deadline | The assigned reviewer may decide a pending report while escrow is funded. This includes the time before submissions close. |
| At or after the review deadline | The sponsor may reclaim funded, unspent escrow. |
| After a payout or refund | The bounty is settled. Any undecided report keeps its stored `Pending` enum, and the UI shows it as **Closed**. This avoids writing to every submission when one report wins or escrow expires. |

The contract uses EVM block timestamps. The board uses the latest block time or the current wall clock, whichever is later, to display deadlines on the local network while it is idle. The contract has final say when the transaction is mined. The bounty and submission tables come from the stored records, and **Activity** comes directly from contract event logs.

## Team responsibilities from the synopsis

| Teammate | Code and flow to present |
| --- | --- |
| Utkarsh Shukla | Bounty, submission, and escrow logic in Solidity. Pair with Parnit on permissions and reward-rule tests. |
| Parnit Gupta | Hashing, salt generation, verification, and ethers integration. Pair with Utkarsh on transaction tests. |
| Kushagra Sharma | Researcher submission screens, evidence backup and recovery. Pair with Sidharth on MetaMask status and form validation. |
| Sidharth Gupta | Bounty and reviewer dashboards and event history. Pair with Kushagra on UI flows and event-based tests. |

## Checks

```sh
npm run compile   # Pinned local compiler, writes build/ProofBounty.json
npm test          # Isolated Hardhat chain and temporary evidence directory
npm run build     # Production React bundle
```

The tests cover funding and deadlines, altered reports/files/salts, duplicate commitments, assignment permissions, rejected and accepted reports, ETH transfers, one payout per bounty, sponsor refunds, signed evidence access, and challenge replay. The test suite never uses the running demo chain.
