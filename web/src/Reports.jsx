import { useState } from "react";
import { encodeBase64 } from "ethers";
import { evidenceRequest } from "../../shared/evidence-client.js";
import {
  commitReport, createEvidence, hashReport, maxAttachmentBytes, maxAttachments, maxReportLength,
  normalizeEvidence, verifyEvidence
} from "../../shared/proof.js";
import { eventFromReceipt, submissionStatus } from "./chain.js";
import { Badge, Empty, EvidencePreview, WalletGate, amount, dateTime, downloadEvidence, shortAddress } from "./ui.jsx";

async function readPackage(file) {
  if (!file || file.size > 5 * 1024 * 1024) throw new Error("Choose an evidence JSON file up to 5 MiB.");
  let input;
  try {
    input = JSON.parse(await file.text());
  } catch {
    throw new Error("Choose the evidence JSON file produced by ProofBounty.");
  }
  return normalizeEvidence(input);
}

export function ReportForm({ bounty, wallet, working, run, signedContract, refresh, canRegister }) {
  const [evidence, setEvidence] = useState(null);
  const [submissionId, setSubmissionId] = useState(null);
  const [shared, setShared] = useState(false);
  const commitment = evidence && commitReport(hashReport(evidence), evidence.salt, bounty.id, wallet.address);

  function prepare(event) {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const report = fields.report.value;
    const files = Array.from(fields.attachments.files);
    run("Preparing the commitment", async () => {
      if (files.length > maxAttachments) throw new Error("Choose up to five attachments.");
      if (files.reduce((total, file) => total + file.size, 0) > maxAttachmentBytes) {
        throw new Error("Attachments must total at most 3 MiB.");
      }
      const attachments = await Promise.all(files.map(async file => ({
        name: file.name,
        data: encodeBase64(new Uint8Array(await file.arrayBuffer()))
      })));
      setEvidence(createEvidence(report, attachments));
    });
  }

  function register() {
    run("Waiting for the commitment transaction", async () => {
      const contract = await signedContract();
      const tx = await contract.submitReport(bounty.id, commitment);
      const event = eventFromReceipt(contract, await tx.wait(), "ReportSubmitted");
      setSubmissionId(String(event.args.submissionId));
      await refresh();
      return `Commitment registered as submission #${event.args.submissionId}.`;
    });
  }

  function share() {
    run("Waiting for the evidence signature", async () => {
      await evidenceRequest(await wallet.signer(), submissionId, "save", evidence);
      setShared(true);
      return "Private evidence is available to the assigned reviewer.";
    });
  }

  return (
    <section className="panel form-panel">
      <h2>Submit a report</h2>
      {evidence ? (
        <>
          <p>{submissionId
            ? `Submission #${submissionId} is on-chain. Share the evidence package with the assigned reviewer.`
            : "Back up the evidence package before registering. It contains the report, attachments, and salt."}</p>
          <div className="hash-block"><span>Commitment</span><code>{commitment}</code></div>
          <div className="actions">
            <button className="button secondary" onClick={() => downloadEvidence(evidence)}>Download evidence</button>
            {submissionId ? (
              <button className="button primary" disabled={Boolean(working) || shared} onClick={share}>
                {shared ? "Evidence shared" : "Share private evidence"}
              </button>
            ) : (
              <>
                <button className="button primary" disabled={Boolean(working) || !canRegister} onClick={register}>Register on-chain</button>
                <button className="text-button" disabled={Boolean(working)} onClick={() => setEvidence(null)}>Start over</button>
              </>
            )}
          </div>
          {!submissionId && !canRegister && <p className="hint">This bounty is closed to new submissions.</p>}
        </>
      ) : (
        <form onSubmit={prepare}>
          <label>Private report<textarea name="report" maxLength={maxReportLength} rows={7} required placeholder="Describe the finding, its impact, and supporting context." /></label>
          <label>Attachments <span className="optional">Optional</span><input type="file" name="attachments" multiple />
            <small>Up to five files, 3 MiB total.</small></label>
          <button className="button primary" disabled={Boolean(working) || !canRegister}>Generate commitment</button>
        </form>
      )}
    </section>
  );
}

export function ResearcherView({ board, wallet, run, working }) {
  const records = board.submissions.filter(row => row.researcher === wallet.address).reverse();
  return (
    <>
      <div className="page-title"><h1>My submissions</h1><p>Track your commitments and manage the evidence shared with reviewers.</p></div>
      <WalletGate wallet={wallet}>
        {records.length > 0 ? records.map(submission => (
          <ResearcherSubmission key={submission.id} submission={submission}
            bounty={board.bounties.find(bounty => bounty.id === Number(submission.bountyId))}
            {...{ wallet, run, working, time: board.time }} />
        )) : <Empty title="You have no submissions yet">Open a funded bounty to prepare your first commitment.</Empty>}
      </WalletGate>
    </>
  );
}

function ResearcherSubmission({ submission, bounty, wallet, run, working, time }) {
  const [evidence, setEvidence] = useState(null);

  function read() {
    run("Waiting for the evidence signature", async () => {
      const saved = await evidenceRequest(await wallet.signer(), submission.id, "read");
      setEvidence(normalizeEvidence(saved));
    });
  }

  function share(event) {
    event.preventDefault();
    const file = event.currentTarget.elements.evidence.files[0];
    run("Checking the evidence package", async () => {
      const restored = await readPackage(file);
      if (!verifyEvidence(restored, submission).matches) throw new Error("The package does not match this submission.");
      await evidenceRequest(await wallet.signer(), submission.id, "save", restored);
      setEvidence(restored);
      return `Evidence shared for submission #${submission.id}.`;
    });
  }

  return (
    <section className="panel report">
      <ReportHeading {...{ submission, bounty, time }} />
      <div className="hash-block"><span>Commitment</span><code>{submission.commitment}</code></div>
      <button className="button secondary" disabled={Boolean(working)} onClick={read}>Open shared evidence</button>
      {evidence && <EvidencePreview evidence={evidence} />}
      <details className="recovery"><summary>Share a saved evidence package</summary>
        <form onSubmit={share}>
          <label>Evidence JSON<input name="evidence" type="file" accept=".json,application/json" required /></label>
          <button className="button primary" disabled={Boolean(working)}>Share evidence</button>
        </form>
      </details>
    </section>
  );
}

export function ReviewerView({ board, wallet, run, working, signedContract, refresh }) {
  const assignments = new Map(board.bounties.filter(bounty => bounty.reviewer === wallet.address).map(bounty => [bounty.id, bounty]));
  const records = board.submissions.filter(submission => assignments.has(Number(submission.bountyId))).reverse();
  return (
    <>
      <div className="page-title"><h1>Review queue</h1><p>Open private evidence for your assigned bounties and record a decision.</p></div>
      <WalletGate wallet={wallet}>
        {records.length > 0 ? records.map(submission => (
          <ReviewerSubmission key={submission.id} submission={submission} bounty={assignments.get(Number(submission.bountyId))}
            {...{ wallet, run, working, signedContract, refresh, time: board.time }} />
        )) : <Empty title="No assigned submissions">Reports submitted to bounties assigned to your wallet will appear here.</Empty>}
      </WalletGate>
    </>
  );
}

function ReviewerSubmission({ submission, bounty, time, wallet, run, working, signedContract, refresh }) {
  const [evidence, setEvidence] = useState(null);
  const proof = evidence && verifyEvidence(evidence, submission);
  const pending = submissionStatus(submission, bounty, time) === "Pending";

  function read() {
    run("Waiting for the evidence signature", async () => {
      const saved = await evidenceRequest(await wallet.signer(), submission.id, "read");
      setEvidence(normalizeEvidence(saved));
    });
  }

  function decide(accept) {
    run("Waiting for the review transaction", async () => {
      const contract = await signedContract();
      if (accept && !proof?.matches) throw new Error("Open matching evidence before accepting.");
      const tx = accept
        ? await contract.acceptReport(submission.id, proof.digest, evidence.salt)
        : await contract.rejectReport(submission.id);
      await tx.wait();
      await refresh();
      return accept ? "Report accepted and the reward was paid." : "Report rejected. The reward remains in escrow.";
    });
  }

  return (
    <section className="panel report">
      <ReportHeading {...{ submission, bounty, time }} />
      <details className="recovery"><summary>Scope and eligibility</summary>
        <h4>Scope</h4><p className="preserve-lines">{bounty.scope}</p>
        <h4>Eligibility rules</h4><p className="preserve-lines">{bounty.rules}</p>
      </details>
      <button className="button secondary" disabled={Boolean(working)} onClick={read}>Open private evidence</button>
      {evidence && (
        <>
          <ProofResult proof={proof} expected={submission.commitment} />
          <EvidencePreview evidence={evidence} />
        </>
      )}
      {pending && (
        <div className="actions decision">
          <button className="button primary" disabled={Boolean(working) || !proof?.matches} onClick={() => decide(true)}>Accept and pay {amount(bounty.reward)}</button>
          <button className="button danger" disabled={Boolean(working)} onClick={() => decide(false)}>Reject report</button>
        </div>
      )}
    </section>
  );
}

function ReportHeading({ submission, bounty, time }) {
  return <div className="heading-line">
    <div><p className="eyebrow">Submission #{submission.id} · Bounty #{bounty.id}</p><h2>{bounty.title}</h2>
      <p>Submitted {dateTime(submission.submittedAt)} by <code title={submission.researcher}>{shortAddress(submission.researcher)}</code></p></div>
    <Badge>{submissionStatus(submission, bounty, time)}</Badge>
  </div>;
}

export function VerifyProof({ contract, run, working }) {
  const [result, setResult] = useState(null);

  function verify(event) {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const id = fields.submissionId.value.trim();
    const file = fields.evidence.files[0];
    setResult(null);
    run("Verifying the commitment", async () => {
      if (!/^[1-9]\d{0,76}$/.test(id)) throw new Error("Enter a valid submission ID.");
      const evidence = await readPackage(file);
      const submission = await contract.getSubmission(id);
      setResult({ proof: verifyEvidence(evidence, submission), expected: submission.commitment });
    });
  }

  return (
    <>
      <div className="page-title"><h1>Verify proof</h1><p>Compare an evidence package with its registered commitment.</p></div>
      <section className="panel form-panel">
        <h2>Check a submission</h2>
        <p>This check runs in your browser. It reads the commitment from the chain and hashes your file locally.</p>
        <form onSubmit={verify}>
          <label>Submission ID<input name="submissionId" required inputMode="numeric" placeholder="1" /></label>
          <label>Evidence JSON<input name="evidence" required type="file" accept=".json,application/json" /></label>
          <button className="button primary" disabled={Boolean(working)}>Verify commitment</button>
        </form>
        {result && <ProofResult {...result} />}
      </section>
    </>
  );
}

function ProofResult({ proof, expected }) {
  return <div className={proof.matches ? "proof-result pass" : "proof-result fail"} role="status">
    <strong>{proof.matches ? "Commitment matches" : "Commitment does not match"}</strong>
    <dl><div><dt>Report digest</dt><dd><code>{proof.digest}</code></dd></div>
      <div><dt>Computed commitment</dt><dd><code>{proof.commitment}</code></dd></div>
      <div><dt>On-chain commitment</dt><dd><code>{expected}</code></dd></div></dl>
  </div>;
}
