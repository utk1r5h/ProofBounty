import { BrowserProvider, ContractFactory, parseEther } from "ethers";
import hardhat from "hardhat";
import { compileContract } from "../scripts/compile.js";
import { commitReport, createEvidence, hashReport } from "../shared/proof.js";

const artifact = compileContract();

export async function setup() {
  const rpc = hardhat.network.provider;
  await rpc.request({ method: "hardhat_reset" });
  const provider = new BrowserProvider(rpc, undefined, { cacheTimeout: -1 });
  const [sponsor, researcher, reviewer, stranger] = await Promise.all(
    [0, 1, 2, 3].map(index => provider.getSigner(index))
  );
  const { abi, bytecode } = await artifact;
  const contract = await new ContractFactory(abi, bytecode, sponsor).deploy();
  const deploymentReceipt = await contract.deploymentTransaction().wait();
  const timestamp = (await provider.getBlock("latest")).timestamp;
  const submissionDeadline = timestamp + 60;
  const reviewDeadline = timestamp + 120;
  const reward = parseEther("1");

  async function createBounty() {
    await (await contract.createBounty(
      "Lab portal", "Local sample application", "One clear finding with evidence",
      reviewer.address, submissionDeadline, reviewDeadline, { value: reward }
    )).wait();
    return contract.bountyCount();
  }

  async function submit(bountyId, author = researcher) {
    const evidence = createEvidence("The lab status label disagrees with its displayed value.", [
      { name: "observation.txt", data: "TGFib3JhdG9yeQ==" }
    ]);
    const digest = hashReport(evidence);
    const commitment = commitReport(digest, evidence.salt, bountyId, author.address);
    await (await contract.connect(author).submitReport(bountyId, commitment)).wait();
    return { evidence, digest, commitment, submissionId: await contract.submissionCount() };
  }

  async function advanceTo(nextTimestamp) {
    await provider.send("evm_setNextBlockTimestamp", [nextTimestamp]);
    await provider.send("evm_mine", []);
  }

  return {
    provider, contract, deploymentReceipt, sponsor, researcher, reviewer, stranger,
    createBounty, submit, advanceTo, submissionDeadline, reviewDeadline, reward
  };
}
