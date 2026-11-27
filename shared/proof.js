import { AbiCoder, isHexString, keccak256, randomBytes, hexlify, toUtf8Bytes } from "ethers";

export const maxReportLength = 100_000;
export const maxAttachmentBytes = 3 * 1024 * 1024;
export const maxAttachments = 5;

export function normalizeEvidence(input) {
  if (input?.version !== 1 || !isHexString(input.salt, 32)) {
    throw new Error("An evidence file must contain a version and a 32-byte salt.");
  }

  const { report, attachments } = input;
  if (typeof report !== "string" || !report.trim() || report.length > maxReportLength) {
    throw new Error("Enter report text between 1 and 100,000 characters.");
  }
  if (!Array.isArray(attachments) || attachments.length > maxAttachments) {
    throw new Error("Use at most five attachments.");
  }

  let totalBytes = 0;
  const files = attachments.map(file => {
    if (typeof file?.name !== "string" || !file.name.trim() || file.name.length > 255 || /[/\\\x00-\x1f\x7f]/.test(file.name)) {
      throw new Error("An attachment has an invalid file name.");
    }
    if (typeof file.data !== "string" || file.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(file.data)) {
      throw new Error("An attachment has invalid base64 data.");
    }

    const base64 = file.data.replace(/=+$/, "");
    if (base64.includes("=") || file.data.length - base64.length > 2) {
      throw new Error("An attachment has invalid base64 data.");
    }
    totalBytes += Math.floor(base64.length * 3 / 4);
    return { name: file.name, data: file.data };
  });
  if (totalBytes > maxAttachmentBytes) throw new Error("Attachments must total at most 3 MiB.");

  return { version: 1, report, attachments: files, salt: input.salt.toLowerCase() };
}

export function createEvidence(report, attachments = []) {
  return normalizeEvidence({ version: 1, report, attachments, salt: hexlify(randomBytes(32)) });
}

export function hashReport(evidence) {
  const { version, report, attachments } = normalizeEvidence(evidence);
  return keccak256(toUtf8Bytes(JSON.stringify({ version, report, attachments })));
}

export function commitReport(reportDigest, salt, bountyId, researcher) {
  const encoded = AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "bytes32", "uint256", "address"],
    [reportDigest, salt, bountyId, researcher]
  );
  return keccak256(encoded);
}

export function verifyEvidence(evidence, submission) {
  const digest = hashReport(evidence);
  const commitment = commitReport(digest, evidence.salt, submission.bountyId, submission.researcher);
  return { digest, commitment, matches: commitment === submission.commitment };
}
