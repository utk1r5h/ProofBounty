import {
  AbiCoder, decodeBase64, encodeBase64, hexlify, isHexString, keccak256, randomBytes, toUtf8Bytes
} from "/vendor/ethers.js";
import { walletSigner } from "./wallet.js";

const maxAttachments = 5;
const maxAttachmentBytes = 3 * 1024 * 1024;

function normalizeEvidence(packageData) {
  if (packageData?.version !== 1 || !isHexString(packageData.salt, 32)) {
    throw new Error("Choose a version 1 evidence package with a 32-byte salt.");
  }
  const { report, attachments } = packageData;
  if (typeof report !== "string" || !report.trim() || report.length > 100_000) {
    throw new Error("Enter report text between 1 and 100,000 characters.");
  }
  if (!Array.isArray(attachments) || attachments.length > maxAttachments) {
    throw new Error("Use at most five attachments.");
  }

  let total = 0;
  const files = attachments.map(file => {
    if (typeof file?.name !== "string" || !file.name.trim() || file.name.length > 255 || /[/\\\x00-\x1f\x7f]/.test(file.name)) {
      throw new Error("An attachment has an invalid file name.");
    }
    if (typeof file.data !== "string" || file.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(file.data)) {
      throw new Error("An attachment has invalid base64 data.");
    }
    total += decodeBase64(file.data).length;
    return { name: file.name, data: file.data };
  });
  if (total > maxAttachmentBytes) throw new Error("Attachments must total at most 3 MiB.");
  return { version: 1, report, attachments: files, salt: packageData.salt.toLowerCase() };
}

export async function prepareEvidence(report, files) {
  if (files.length > maxAttachments || files.reduce((size, file) => size + file.size, 0) > maxAttachmentBytes) {
    throw new Error("Use at most five attachments totaling 3 MiB.");
  }
  const attachments = await Promise.all(files.map(async file => ({
    name: file.name,
    data: encodeBase64(new Uint8Array(await file.arrayBuffer()))
  })));
  return normalizeEvidence({ version: 1, report, attachments, salt: hexlify(randomBytes(32)) });
}

export async function readPackage(file) {
  if (!file || file.size > 5 * 1024 * 1024) throw new Error("Choose an evidence JSON file up to 5 MiB.");
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error("Choose the evidence JSON file produced by ProofBounty.");
  }
  return normalizeEvidence(parsed);
}

export function checkProof(evidence, submission) {
  const { version, report, attachments, salt } = normalizeEvidence(evidence);
  const digest = keccak256(toUtf8Bytes(JSON.stringify({ version, report, attachments })));
  const encoded = AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "bytes32", "uint256", "address"], [digest, salt, submission.bountyId, submission.researcher]
  );
  const commitment = keccak256(encoded);
  return { digest, commitment, matches: commitment === submission.commitment };
}

export async function jsonRequest(path, options) {
  const response = await fetch(path, options);
  if (response.status === 204) return;
  const type = response.headers.get("Content-Type");
  if (!type?.includes("application/json")) throw new Error("The local server could not complete the request.");
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "The request failed.");
  return data;
}

export async function requestEvidence(submissionId, operation, evidence) {
  const signer = await walletSigner();
  const path = `/api/evidence/${submissionId}`;
  const { nonce, message } = await jsonRequest(path + "/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet: await signer.getAddress(), operation })
  });
  const signature = await signer.signMessage(message);
  const data = await jsonRequest(path, {
    method: operation === "save" ? "PUT" : "GET",
    headers: {
      "X-Evidence-Nonce": nonce, "X-Evidence-Signature": signature,
      "Content-Type": "application/json"
    },
    body: evidence === undefined ? undefined : JSON.stringify(evidence)
  });
  if (operation === "read") return normalizeEvidence(data);
}

export function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadEvidence(evidence) {
  download(JSON.stringify(evidence, null, 2), "proofbounty-evidence.json", "application/json");
}

export function evidenceAttachment(file) {
  return decodeBase64(file.data);
}
