import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getAddress, isAddress, verifyMessage } from "ethers";
import { normalizeEvidence, verifyEvidence } from "../shared/proof.js";

const challengeLifetime = 5 * 60 * 1000;

export function mountEvidenceRoutes(app, contract, deployment, evidenceDir) {
  const challenges = new Map();

  async function authorize(wallet, id, operation) {
    if (!isAddress(wallet) || !/^[1-9]\d{0,76}$/.test(id)) {
      return { error: "Enter a valid wallet and submission ID.", status: 400 };
    }

    let submission;
    try {
      submission = await contract.getSubmission(id);
    } catch (error) {
      if (error.code !== "CALL_EXCEPTION") throw error;
      return { error: "Submission not found.", status: 404 };
    }

    const address = getAddress(wallet);
    if (address === submission.researcher) return { submission, address };
    if (operation === "read") {
      const bounty = await contract.getBounty(submission.bountyId);
      if (address === bounty.reviewer) return { submission, address };
    }
    return { error: "This wallet does not have evidence access.", status: 403 };
  }

  app.post("/api/evidence/:id/challenge", async (req, res) => {
    const { id } = req.params;
    const { wallet, operation } = req.body ?? {};
    if (operation !== "read" && operation !== "save") {
      return res.status(400).json({ error: "Unknown evidence action." });
    }

    const permission = await authorize(wallet, id, operation);
    if (permission.error) return res.status(permission.status).json({ error: permission.error });

    const now = Date.now();
    for (const [nonce, challenge] of challenges) {
      if (challenge.expiresAt <= now) challenges.delete(nonce);
    }
    if (challenges.size >= 1000) return res.status(429).json({ error: "Try again in a few minutes." });

    const nonce = randomUUID();
    const expiresAt = now + challengeLifetime;
    const message = [
      "ProofBounty local lab evidence access",
      `Action: ${operation} evidence for submission #${id}`,
      `Wallet: ${permission.address}`,
      `Deployment: ${deployment.chainId} / ${deployment.address} / ${deployment.blockHash}`,
      `Nonce: ${nonce}`,
      `Expires: ${new Date(expiresAt).toISOString()}`
    ].join("\n");

    challenges.set(nonce, { id, operation, address: permission.address, message, expiresAt });
    res.json({ nonce, message });
  });

  async function signedSubmission(req, res, operation) {
    const nonce = req.get("X-Evidence-Nonce");
    const challenge = challenges.get(nonce);
    if (!challenge || challenge.expiresAt <= Date.now()
      || challenge.id !== req.params.id || challenge.operation !== operation) {
      res.status(401).json({ error: "Request a fresh signature for this evidence action." });
      return;
    }

    let signer;
    try {
      signer = verifyMessage(challenge.message, req.get("X-Evidence-Signature") ?? "");
    } catch {
      // Invalid signatures follow the same response as a different signer.
    }
    if (signer !== challenge.address) {
      res.status(401).json({ error: "Sign the evidence request with the authorized wallet." });
      return;
    }

    challenges.delete(nonce);
    const permission = await authorize(signer, challenge.id, operation);
    if (permission.error) {
      res.status(permission.status).json({ error: permission.error });
      return;
    }
    return permission.submission;
  }

  function evidencePath(id, submission) {
    return join(evidenceDir, `${id}-${submission.commitment}.json`);
  }

  app.put("/api/evidence/:id", async (req, res) => {
    const submission = await signedSubmission(req, res, "save");
    if (!submission) return;

    let evidence;
    try {
      evidence = normalizeEvidence(req.body);
      if (!verifyEvidence(evidence, submission).matches) {
        return res.status(422).json({ error: "This evidence does not match the on-chain commitment." });
      }
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    await mkdir(evidenceDir, { recursive: true, mode: 0o700 });
    const destination = evidencePath(req.params.id, submission);
    const temporary = destination + "." + randomUUID();
    try {
      await writeFile(temporary, JSON.stringify(evidence), { mode: 0o600, flag: "wx" });
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    res.status(204).end();
  });

  app.get("/api/evidence/:id", async (req, res) => {
    const submission = await signedSubmission(req, res, "read");
    if (!submission) return;

    try {
      const evidence = await readFile(evidencePath(req.params.id, submission), "utf8");
      res.type("application/json").send(evidence);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      res.status(404).json({ error: "The researcher has not shared the evidence yet.", code: "EVIDENCE_MISSING" });
    }
  });
}
