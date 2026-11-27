import assert from "node:assert/strict";
import { test } from "node:test";
import { ZeroAddress, ZeroHash } from "ethers";
import { commitReport, hashReport, verifyEvidence } from "../shared/proof.js";
import { setup } from "./fixture.js";

test("creation records terms and requires funded escrow, a reviewer, and ordered deadlines", async () => {
  const lab = await setup();
  const { contract, reviewer, sponsor, submissionDeadline, reviewDeadline, reward, provider } = lab;
  await assert.rejects(contract.createBounty("Title", "Scope", "Rules", reviewer.address, submissionDeadline, reviewDeadline), /Fund the reward/);
  await assert.rejects(contract.createBounty("Title", "Scope", "Rules", ZeroAddress, submissionDeadline, reviewDeadline, { value: reward }), /Reviewer is required/);
  await assert.rejects(contract.createBounty("Title", "Scope", "Rules", reviewer.address, submissionDeadline, submissionDeadline, { value: reward }), /Review deadline must follow/);

  const id = await lab.createBounty();
  const bounty = await contract.getBounty(id);
  assert.equal(bounty.sponsor, sponsor.address);
  assert.equal(bounty.reviewer, reviewer.address);
  assert.equal(bounty.rules, "One clear finding with evidence");
  assert.equal(bounty.reward, reward);
  assert.equal(await provider.getBalance(await contract.getAddress()), reward);
});

test("commitment binds report bytes, files, salt, bounty ID, and researcher", async () => {
  const lab = await setup();
  const bountyId = await lab.createBounty();
  const { evidence, digest, commitment, submissionId } = await lab.submit(bountyId);
  const submission = await lab.contract.getSubmission(submissionId);
  assert.equal(submission.commitment, commitment);
  assert.equal(await lab.contract.computeCommitment(digest, evidence.salt, bountyId, lab.researcher.address), commitment);
  assert.equal(verifyEvidence(evidence, submission).matches, true);
  assert.equal(verifyEvidence({ ...evidence, report: evidence.report + " " }, submission).matches, false);
  assert.equal(verifyEvidence({ ...evidence, attachments: [] }, submission).matches, false);
  assert.equal(verifyEvidence({ ...evidence, salt: ZeroHash }, submission).matches, false);
  assert.notEqual(commitReport(digest, evidence.salt, bountyId + 1n, lab.researcher.address), commitment);
  assert.notEqual(commitReport(digest, evidence.salt, bountyId, lab.stranger.address), commitment);

  const alteredDigest = hashReport({ ...evidence, report: "A different report" });
  await assert.rejects(
    lab.contract.connect(lab.reviewer).acceptReport(submissionId, alteredDigest, evidence.salt),
    /Commitment does not match/
  );
});

test("duplicate commitments from the same researcher, conflicting roles, and late submissions are rejected", async () => {
  const lab = await setup();
  const bountyId = await lab.createBounty();
  const { commitment } = await lab.submit(bountyId);
  const authored = lab.contract.connect(lab.researcher);
  await assert.rejects(authored.submitReport(bountyId, commitment), /Duplicate commitment/);
  await assert.rejects(authored.submitReport(bountyId, ZeroHash), /Commitment is required/);
  await assert.rejects(lab.contract.submitReport(bountyId, commitment), /Sponsor and reviewer cannot submit/);
  await assert.rejects(lab.contract.connect(lab.reviewer).submitReport(bountyId, commitment), /Sponsor and reviewer cannot submit/);

  const competing = await lab.createBounty();
  const { digest, evidence } = await lab.submit(competing);
  const secondHash = commitReport(digest, evidence.salt, competing, lab.stranger.address);
  await (await lab.contract.connect(lab.researcher).submitReport(competing, secondHash)).wait();
  await (await lab.contract.connect(lab.stranger).submitReport(competing, secondHash)).wait();
  await assert.rejects(lab.contract.connect(lab.reviewer).acceptReport(3n, digest, evidence.salt), /Commitment does not match/);
  await (await lab.contract.connect(lab.reviewer).acceptReport(4n, digest, evidence.salt)).wait();

  await lab.advanceTo(lab.submissionDeadline);
  await assert.rejects(authored.submitReport(bountyId, commitment), /Submission deadline passed/);
});

test("only the assigned reviewer can reject or accept, and one acceptance settles the bounty", async () => {
  const lab = await setup();
  const bountyId = await lab.createBounty();
  const first = await lab.submit(bountyId);
  const second = await lab.submit(bountyId);
  const third = await lab.submit(bountyId, lab.stranger);
  const reviewerContract = lab.contract.connect(lab.reviewer);
  await assert.rejects(lab.contract.rejectReport(first.submissionId), /Only the reviewer may decide/);
  await assert.rejects(lab.contract.connect(lab.stranger).acceptReport(second.submissionId, second.digest, second.evidence.salt), /Only the reviewer may decide/);

  await (await reviewerContract.rejectReport(first.submissionId)).wait();
  assert.equal((await lab.contract.getSubmission(first.submissionId)).status, 2n);
  assert.equal(await lab.provider.getBalance(await lab.contract.getAddress()), lab.reward);
  await assert.rejects(reviewerContract.acceptReport(first.submissionId, first.digest, first.evidence.salt), /Report is already reviewed/);

  await lab.advanceTo(lab.submissionDeadline);
  const before = await lab.provider.getBalance(lab.researcher.address);
  await (await reviewerContract.acceptReport(second.submissionId, second.digest, second.evidence.salt)).wait();
  assert.equal((await lab.contract.getSubmission(second.submissionId)).status, 1n);
  assert.equal((await lab.contract.getBounty(bountyId)).status, 1n);
  assert.equal(await lab.provider.getBalance(lab.researcher.address), before + lab.reward);
  assert.equal(await lab.provider.getBalance(await lab.contract.getAddress()), 0n);
  await assert.rejects(reviewerContract.acceptReport(third.submissionId, third.digest, third.evidence.salt), /Escrow is closed/);
  await assert.rejects(lab.contract.refundBounty(bountyId), /Escrow is closed/);

  const history = await lab.contract.queryFilter("*");
  assert.deepEqual(history.map(event => event.eventName), [
    "BountyCreated", "ReportSubmitted", "ReportSubmitted", "ReportSubmitted",
    "ReportReviewed", "ReportReviewed", "RewardPaid"
  ]);
  assert.equal(history.at(-1).args.amount, lab.reward);
});

test("unspent escrow is refundable by the sponsor after review ends", async () => {
  const lab = await setup();
  const bountyId = await lab.createBounty();
  const report = await lab.submit(bountyId);
  await assert.rejects(lab.contract.refundBounty(bountyId), /Review window is still open/);
  await lab.advanceTo(lab.reviewDeadline);
  await assert.rejects(lab.contract.connect(lab.stranger).refundBounty(bountyId), /Only the sponsor may refund/);
  await assert.rejects(lab.contract.connect(lab.reviewer).rejectReport(report.submissionId), /Review deadline passed/);
  const before = await lab.provider.getBalance(lab.sponsor.address);
  const receipt = await (await lab.contract.refundBounty(bountyId)).wait();
  assert.equal(await lab.provider.getBalance(lab.sponsor.address), before + lab.reward - receipt.fee);
  assert.equal((await lab.contract.getBounty(bountyId)).status, 2n);
  assert.equal((await lab.contract.queryFilter("EscrowRefunded"))[0].args.amount, lab.reward);
  await assert.rejects(lab.contract.refundBounty(bountyId), /Escrow is closed/);
});
