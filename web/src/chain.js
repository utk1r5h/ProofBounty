import { useEffect, useState } from "react";
import { BrowserProvider, Contract, JsonRpcProvider, getAddress } from "ethers";
import { chainId, rpcUrl } from "../../shared/network.js";

const chainHex = "0x" + chainId.toString(16);

export function useWallet() {
  const [wallet, setWallet] = useState({ address: null, chain: null });
  const ethereum = window.ethereum;

  useEffect(() => {
    if (!ethereum) return;
    let current = true;
    let requestNumber = 0;

    async function update() {
      const number = ++requestNumber;
      try {
        const [accounts, chain] = await Promise.all([
          ethereum.request({ method: "eth_accounts" }),
          ethereum.request({ method: "eth_chainId" })
        ]);
        if (current && number === requestNumber) {
          setWallet({ address: accounts[0] ? getAddress(accounts[0]) : null, chain });
        }
      } catch {
        if (current && number === requestNumber) setWallet({ address: null, chain: null });
      }
    }

    update();
    ethereum.on("accountsChanged", update);
    ethereum.on("chainChanged", update);
    ethereum.on("connect", update);
    ethereum.on("disconnect", update);
    return () => {
      current = false;
      ethereum.removeListener("accountsChanged", update);
      ethereum.removeListener("chainChanged", update);
      ethereum.removeListener("connect", update);
      ethereum.removeListener("disconnect", update);
    };
  }, [ethereum]);

  async function connect() {
    if (!ethereum) throw new Error("Install MetaMask and reload this page to connect a lab wallet.");
    await ethereum.request({ method: "eth_requestAccounts" });
    let chain = await ethereum.request({ method: "eth_chainId" });
    if (chain !== chainHex) {
      const params = [{ chainId: chainHex }];
      try {
        await ethereum.request({ method: "wallet_switchEthereumChain", params });
      } catch (error) {
        if (error.code !== 4902) throw error;
        await ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: chainHex,
            chainName: "ProofBounty Local",
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            rpcUrls: [rpcUrl]
          }]
        });
        await ethereum.request({ method: "wallet_switchEthereumChain", params });
      }
      chain = await ethereum.request({ method: "eth_chainId" });
    }
    const currentAccounts = await ethereum.request({ method: "eth_accounts" });
    const address = currentAccounts[0];
    setWallet({ address: address ? getAddress(address) : null, chain });
  }

  async function signer() {
    if (!ethereum || !wallet.address || wallet.chain !== chainHex) {
      throw new Error("Connect a wallet to the local network first.");
    }
    const [accounts, chain] = await Promise.all([
      ethereum.request({ method: "eth_accounts" }),
      ethereum.request({ method: "eth_chainId" })
    ]);
    if (!accounts[0] || getAddress(accounts[0]) !== wallet.address || chain !== chainHex) {
      throw new Error("The wallet changed. Try the action again with the current account.");
    }
    return new BrowserProvider(ethereum).getSigner(wallet.address);
  }

  return { ...wallet, ready: Boolean(wallet.address && wallet.chain === chainHex), connect, signer };
}

export async function openDeployment() {
  const response = await fetch("/api/deployment");
  if (!response.ok) throw new Error("The local ProofBounty server is unavailable.");
  const deployment = await response.json();
  const provider = new JsonRpcProvider(deployment.rpcUrl, undefined, { cacheTimeout: -1 });
  const contract = new Contract(deployment.address, deployment.abi, provider);
  return { deployment, provider, contract };
}

export async function readBoard({ deployment, provider, contract }) {
  const block = await provider.getBlock("latest");
  if (!block || block.number < deployment.blockNumber) throw new Error("Deploy the contract on the running local chain.");
  const blockTag = block.number;
  const [bountyCount, submissionCount, history] = await Promise.all([
    contract.bountyCount({ blockTag }),
    contract.submissionCount({ blockTag }),
    contract.queryFilter("*", deployment.blockNumber, blockTag)
  ]);

  const [bounties, submissions] = await Promise.all([
    Promise.all(Array.from({ length: Number(bountyCount) }, async (_, index) => {
      const id = index + 1;
      const row = await contract.getBounty(id, { blockTag });
      return { ...row.toObject(), id };
    })),
    Promise.all(Array.from({ length: Number(submissionCount) }, async (_, index) => {
      const id = index + 1;
      const row = await contract.getSubmission(id, { blockTag });
      return { ...row.toObject(), id };
    }))
  ]);
  return { bounties, submissions, history: history.reverse(), time: Math.max(block.timestamp, Math.floor(Date.now() / 1000)) };
}

export function eventFromReceipt(contract, receipt, name) {
  for (const log of receipt.logs) {
    const event = contract.interface.parseLog(log);
    if (event?.name === name) return event;
  }
  throw new Error(`The confirmed transaction did not emit ${name}.`);
}

export function bountyStatus(bounty, time) {
  if (bounty.status === 1n) return "Paid";
  if (bounty.status === 2n) return "Refunded";
  if (time >= bounty.reviewDeadline) return "Refund available";
  if (time >= bounty.submissionDeadline) return "In review";
  return "Open";
}

export function submissionStatus(submission, bounty, time) {
  if (submission.status === 1n) return "Accepted";
  if (submission.status === 2n) return "Rejected";
  if (bounty.status !== 0n || time >= bounty.reviewDeadline) return "Closed";
  return "Pending";
}

export function errorMessage(error) {
  if (error.code === "ACTION_REJECTED" || error.code === 4001) return "The wallet action was cancelled.";
  return error.reason ?? error.shortMessage ?? error.message ?? "The action failed.";
}
