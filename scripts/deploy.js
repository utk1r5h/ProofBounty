import { mkdir, writeFile } from "node:fs/promises";
import { ContractFactory, JsonRpcProvider } from "ethers";
import { chainId, rpcUrl } from "../shared/network.js";
import { compileContract } from "./compile.js";

const provider = new JsonRpcProvider(rpcUrl);
const network = await provider.getNetwork();
if (network.chainId !== BigInt(chainId)) throw new Error("Start the local Hardhat chain with npm run chain.");

const { abi, bytecode } = await compileContract();
const signer = await provider.getSigner(0);
const contract = await new ContractFactory(abi, bytecode, signer).deploy();
const receipt = await contract.deploymentTransaction().wait();

const deployment = {
  address: await contract.getAddress(),
  chainId,
  rpcUrl,
  blockNumber: receipt.blockNumber,
  blockHash: receipt.blockHash,
  abi
};

await mkdir(new URL("../build/", import.meta.url), { recursive: true });
await writeFile(new URL("../build/deployment.json", import.meta.url), JSON.stringify(deployment, null, 2));
console.log(`ProofBounty deployed to ${deployment.address} in block ${receipt.blockNumber}.`);
