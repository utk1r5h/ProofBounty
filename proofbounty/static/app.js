import { getAddress, parseEther, ZeroAddress } from "/vendor/ethers.js";
import { connectWallet, sendTransaction } from "./wallet.js";
import {
  checkProof, download, downloadEvidence, evidenceAttachment, jsonRequest,
  prepareEvidence, readPackage, requestEvidence
} from "./proof.js";

const byId = id => document.getElementById(id);
const notice = byId("notice");
let busy = false;

function show(target, message, error = false) {
  target.hidden = !message;
  target.textContent = message;
  target.classList.toggle("error", error);
  target.setAttribute("role", error ? "alert" : "status");
}

function errorMessage(error) {
  if (error.code === "ACTION_REJECTED" || error.code === 4001) return "The wallet action was cancelled.";
  return error.reason ?? error.shortMessage ?? error.message ?? "The action failed.";
}

async function run(control, label, action) {
  if (busy) return;
  const button = control.matches("form") ? control.querySelector('button[type="submit"], button:not([type])') : control;
  const feedback = control.closest("[data-panel]")?.querySelector("[data-status-message]") ?? notice;
  busy = true;
  button.disabled = true;
  show(feedback, label + "…");
  try {
    show(feedback, (await action()) ?? "");
  } catch (error) {
    show(feedback, errorMessage(error), true);
  } finally {
    button.disabled = false;
    busy = false;
  }
}

function go(path, message) {
  sessionStorage.setItem("proofbounty-notice", message);
  location.assign(path);
}

const previousNotice = sessionStorage.getItem("proofbounty-notice");
if (previousNotice) {
  sessionStorage.removeItem("proofbounty-notice");
  show(notice, previousNotice);
}
const login = byId("login");
if (login) {
  login.onsubmit = event => {
    event.preventDefault();
    run(login, "Signing in", async () => {
      const fields = login.elements;
      const signer = await connectWallet();
      const challenge = await jsonRequest("/api/login/challenge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: fields.username.value, password: fields.password.value })
      });
      if (await signer.getAddress() !== challenge.wallet) throw new Error("Select the wallet assigned to this username in MetaMask.");
      const signature = await signer.signMessage(challenge.message);
      const result = await jsonRequest("/api/login/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signature })
      });
      location.assign(result.url);
    });
  };
  login.querySelector("fieldset").disabled = false;
}

const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
for (const date of document.querySelectorAll("time[data-timestamp]")) {
  date.textContent = formatter.format(Number(date.dataset.timestamp) * 1000);
}
for (const filter of document.querySelectorAll("[data-filter]")) {
  filter.addEventListener("change", () => filter.form.requestSubmit());
}

function localDate(seconds) {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const create = byId("create-bounty");
if (create) {
  const fields = create.elements;
  const now = Number(create.dataset.now);
  fields.submission.value = localDate(now + 86400);
  fields.review.value = localDate(now + 172800);
  create.onsubmit = event => {
    event.preventDefault();
    run(create, "Waiting for the funding transaction", async () => {
      const [title, scope, rules] = ["title", "scope", "rules"].map(key => fields[key].value.trim());
      if (!title || !scope || !rules) throw new Error("Enter the title, scope, and eligibility rules.");
      const reviewer = getAddress(fields.reviewer.value.trim());
      const value = parseEther(fields.reward.value.trim());
      const submission = Math.floor(new Date(fields.submission.value).getTime() / 1000);
      const review = Math.floor(new Date(fields.review.value).getTime() / 1000);
      if (reviewer === ZeroAddress) throw new Error("Enter the assigned reviewer's wallet address.");
      if (value <= 0n) throw new Error("Set a reward greater than zero.");
      if (!Number.isFinite(submission) || submission <= now) throw new Error("Set a future submission deadline.");
      if (!Number.isFinite(review) || review <= submission) throw new Error("Set a review deadline after submissions close.");

      const result = await sendTransaction("createBounty", [title, scope, rules, reviewer, submission, review, { value }], "BountyCreated");
      go(`/bounties/${result.bountyId}`, `Bounty #${result.bountyId} is funded.`);
    });
  };
}

const validateBounty = byId("validate-bounty");
if (validateBounty) {
  validateBounty.onclick = () => run(validateBounty, "Waiting for validation", async () => {
    await sendTransaction("validateBounty", [validateBounty.dataset.bounty], "BountyValidated");
    go(location.pathname, "Bounty validated. Researchers can now submit.");
  });
}

const refund = byId("refund-bounty");
if (refund) {
  refund.onclick = () => run(refund, "Waiting for the refund transaction", async () => {
    const id = refund.dataset.bounty;
    await sendTransaction("refundBounty", [id], "EscrowRefunded");
    go(location.pathname, `The escrow for bounty #${id} was refunded.`);
  });
}

const prepare = byId("prepare-report");
if (prepare) {
  const prepared = byId("prepared-report");
  const register = byId("register-report");
  const share = byId("share-prepared");
  const discard = byId("discard-prepared");
  const bountyId = prepare.dataset.bounty;
  let evidence;
  let commitment;
  let submissionId;

  prepare.onsubmit = event => {
    event.preventDefault();
    run(prepare, "Preparing the commitment", async () => {
      evidence = await prepareEvidence(prepare.elements.report.value, Array.from(prepare.elements.attachments.files));
      commitment = checkProof(evidence, { bountyId, researcher: document.body.dataset.wallet }).commitment;
      byId("prepared-commitment").textContent = commitment;
      prepare.hidden = true;
      prepared.hidden = false;
    });
  };
  prepare.querySelector("fieldset").disabled = false;
  byId("download-prepared").onclick = () => downloadEvidence(evidence);
  discard.onclick = () => {
    if (busy) return;
    evidence = undefined;
    prepare.hidden = false;
    prepared.hidden = true;
  };
  register.onclick = () => run(register, "Waiting for the commitment transaction", async () => {
    const result = await sendTransaction("submitReport", [bountyId, commitment], "ReportSubmitted");
    submissionId = result.submissionId.toString();
    byId("report-instructions").textContent = `Submission #${submissionId} is on-chain. Share the evidence with the assigned reviewer.`;
    register.hidden = true;
    discard.hidden = true;
    share.hidden = false;
    const viewSubmission = byId("view-submission");
    if (viewSubmission) {
      viewSubmission.hash = "submission-" + submissionId;
      viewSubmission.hidden = false;
    }
    return `Commitment registered as submission #${submissionId}.`;
  });
  share.onclick = () => run(share, "Waiting for the evidence signature", async () => {
    await requestEvidence(submissionId, "save", evidence);
    share.hidden = true;
    return "Private evidence is available to the assigned reviewer.";
  });
}

function displayProof(panel, proof, expected) {
  const box = panel.querySelector("[data-proof-result]");
  box.querySelector("[data-proof-label]").textContent = proof.matches ? "Commitment matches" : "Commitment does not match";
  box.querySelector("[data-digest]").textContent = proof.digest;
  box.querySelector("[data-computed]").textContent = proof.commitment;
  box.querySelector("[data-expected]").textContent = expected;
  box.classList.toggle("pass", proof.matches);
  box.classList.toggle("fail", !proof.matches);
  box.hidden = false;
}

function displayEvidence(panel, evidence) {
  const box = panel.querySelector("[data-evidence]");
  box.querySelector("[data-report-text]").textContent = evidence.report;
  const list = box.querySelector("[data-attachments]");
  list.replaceChildren();
  for (const file of evidence.attachments) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = "Download " + file.name;
    button.onclick = () => download(evidenceAttachment(file), file.name, "application/octet-stream");
    item.append(button);
    list.append(item);
  }
  box.querySelector("[data-download-evidence]").onclick = () => downloadEvidence(evidence);
  box.hidden = false;
}

for (const panel of document.querySelectorAll("[data-submission]")) {
  const id = panel.dataset.submission;
  const submission = { bountyId: panel.dataset.bounty, researcher: panel.dataset.researcher, commitment: panel.dataset.commitment };
  const open = panel.querySelector("[data-open-evidence]");
  if (!open) continue;
  const accept = panel.querySelector("[data-accept]");
  const reject = panel.querySelector("[data-reject]");
  const recovery = panel.querySelector("[data-recover]");
  let evidence;
  let proof;

  open.onclick = () => run(open, "Waiting for the evidence signature", async () => {
    evidence = await requestEvidence(id, "read");
    proof = checkProof(evidence, submission);
    if (panel.querySelector("[data-proof-result]")) displayProof(panel, proof, submission.commitment);
    if (accept) accept.disabled = !proof.matches;
    displayEvidence(panel, evidence);
  });
  if (recovery) {
    recovery.onsubmit = event => {
      event.preventDefault();
      run(recovery, "Checking the evidence package", async () => {
        const restored = await readPackage(recovery.elements.evidence.files[0]);
        if (!checkProof(restored, submission).matches) throw new Error("The package does not match this submission.");
        await requestEvidence(id, "save", restored);
        displayEvidence(panel, restored);
        return `Evidence shared for submission #${id}.`;
      });
    };
    recovery.querySelector("fieldset").disabled = false;
  }
  if (accept) {
    accept.onclick = () => run(accept, "Waiting for the review transaction", async () => {
      if (!proof?.matches) throw new Error("Open matching evidence before accepting.");
      await sendTransaction("acceptReport", [id, proof.digest, evidence.salt], "RewardPaid");
      go(location.pathname, "Report accepted and the reward was paid.");
    });
  }
  if (reject) {
    reject.onclick = () => run(reject, "Waiting for the review transaction", async () => {
      await sendTransaction("rejectReport", [id], "ReportReviewed");
      go(location.pathname, "Report rejected. The reward remains in escrow.");
    });
  }
}

const verify = byId("verify-proof");
if (verify) {
  verify.onsubmit = event => {
    event.preventDefault();
    const panel = verify.closest("[data-panel]");
    panel.querySelector("[data-proof-result]").hidden = true;
    run(verify, "Verifying the commitment", async () => {
      const id = verify.elements.submissionId.value.trim();
      if (!/^[1-9]\d{0,77}$/.test(id)) throw new Error("Enter a valid submission ID.");
      const evidence = await readPackage(verify.elements.evidence.files[0]);
      const submission = await jsonRequest(`/api/submissions/${id}`);
      displayProof(panel, checkProof(evidence, submission), submission.commitment);
    });
  };
  verify.querySelector("fieldset").disabled = false;
}
