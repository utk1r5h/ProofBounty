import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, parseEther } from "ethers";
import { defaultPort } from "../shared/network.js";
import { evidenceRequest } from "../shared/evidence-client.js";
import { commitReport, createEvidence, hashReport } from "../shared/proof.js";

const deployment = JSON.parse(await readFile(new URL("../build/deployment.json", import.meta.url), "utf8"));
const provider = new JsonRpcProvider(deployment.rpcUrl, undefined, { cacheTimeout: -1 });
const port = process.env.PORT ?? defaultPort;
const url = `http://127.0.0.1:${port}`;
const response = await fetch(url + "/api/deployment");
if (!response.ok || (await response.json()).address !== deployment.address) {
  throw new Error("Start the application against this deployment before running the demo.");
}

const sponsor = await provider.getSigner(0);
const researcher = await provider.getSigner(1);
const reviewer = await provider.getSigner(2);
const contract = new Contract(deployment.address, deployment.abi, sponsor);
const now = Math.max((await provider.getBlock("latest")).timestamp, Math.floor(Date.now() / 1000));

async function fund(title, scope, rules, reward) {
  const tx = await contract.createBounty(title, scope, rules, reviewer.address, now + 86400, now + 172800, { value: parseEther(reward) });
  const receipt = await tx.wait();
  return contract.interface.parseLog(receipt.logs[0]).args.bountyId;
}

async function submit(bountyId, report) {
  const evidence = createEvidence(report);
  const digest = hashReport(evidence);
  const commitment = commitReport(digest, evidence.salt, bountyId, researcher.address);
  const tx = await contract.connect(researcher).submitReport(bountyId, commitment);
  const receipt = await tx.wait();
  const id = contract.interface.parseLog(receipt.logs[0]).args.submissionId;
  await evidenceRequest(researcher, id, "save", evidence, url);
  return { id, digest, salt: evidence.salt };
}

const completed = await fund(
  "Lab inventory labels", "Labels and units shown in the fictional lab inventory.",
  "Include the inconsistent label, its screen, and the expected wording.", "0.2"
);
const accepted = await submit(completed, "The inventory card says grams, but its detail view labels the same value as kilograms.");
await (await contract.connect(reviewer).acceptReport(accepted.id, accepted.digest, accepted.salt)).wait();

const pending = await fund(
  "Course portal review", "Date formatting and accessibility in the sample course portal.",
  "Use sample records. Include the displayed value and explain the discrepancy.", "0.45"
);
const queued = await submit(pending, "The portal displays the same due date in two different date formats.");
const open = await fund(
  "Campus status dashboard", "Status labels and timestamps in the fictional campus dashboard.",
  "Include the original timestamp and the displayed label.", "0.35"
);

console.log(`Bounties #${completed} (paid), #${pending} (pending), and #${open} (open) are ready at ${url}.`);
console.log(`Reviewer account #2 can open submission #${queued.id} in Review queue.`);
