import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { test } from "node:test";
import { evidenceRequest } from "../shared/evidence-client.js";
import { createApp } from "../server/app.js";
import { setup } from "./fixture.js";

test("evidence stays private and signed requests use one valid challenge", async context => {
  const lab = await setup();
  const bountyId = await lab.createBounty();
  const { submissionId, evidence } = await lab.submit(bountyId);
  const evidenceDir = await mkdtemp(join(tmpdir(), "proofbounty-test-"));
  const chain = await lab.provider.getNetwork();
  const server = createApp({
    contract: lab.contract,
    deployment: {
      address: await lab.contract.getAddress(),
      chainId: Number(chain.chainId),
      blockNumber: lab.deploymentReceipt.blockNumber,
      blockHash: lab.deploymentReceipt.blockHash,
      abi: lab.contract.interface.formatJson()
    },
    evidenceDir
  }).listen(0, "127.0.0.1");
  context.after(async () => {
    server.close();
    await rm(evidenceDir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  const route = `${url}/api/evidence/${submissionId}`;

  assert.equal((await fetch(route)).status, 401);
  await assert.rejects(evidenceRequest(lab.reviewer, submissionId, "read", undefined, url), { code: "EVIDENCE_MISSING" });
  await assert.rejects(evidenceRequest(lab.sponsor, submissionId, "read", undefined, url), /does not have evidence access/);
  await assert.rejects(evidenceRequest(lab.stranger, submissionId, "read", undefined, url), /does not have evidence access/);
  await assert.rejects(evidenceRequest(lab.reviewer, submissionId, "save", evidence, url), /does not have evidence access/);
  await assert.rejects(evidenceRequest(lab.researcher, submissionId, "save", { ...evidence, report: "Changed" }, url), /does not match/);
  await evidenceRequest(lab.researcher, submissionId, "save", evidence, url);
  assert.deepEqual(await evidenceRequest(lab.researcher, submissionId, "read", undefined, url), evidence);
  assert.deepEqual(await evidenceRequest(lab.reviewer, submissionId, "read", undefined, url), evidence);

  const challenge = await fetch(route + "/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet: lab.reviewer.address, operation: "read" })
  }).then(response => response.json());

  const headers = {
    "X-Evidence-Nonce": challenge.nonce,
    "X-Evidence-Signature": await lab.stranger.signMessage(challenge.message)
  };
  assert.equal((await fetch(route, { headers })).status, 401);
  headers["X-Evidence-Signature"] = await lab.reviewer.signMessage(challenge.message);
  assert.equal((await fetch(route, { headers, method: "PUT" })).status, 401);
  const permitted = await fetch(route, { headers });
  assert.equal(permitted.status, 200);
  assert.equal(permitted.headers.get("Cache-Control"), "no-store");
  assert.equal((await fetch(route, { headers })).status, 401);
});
