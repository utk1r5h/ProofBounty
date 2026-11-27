import { BrowserProvider, Contract, getAddress } from "/vendor/ethers.js";

export const deployment = JSON.parse(document.getElementById("deployment").textContent);
const ethereum = window.ethereum;
const chainId = "0x" + deployment.chainId.toString(16);
const selectedWallet = document.body.dataset.wallet;

async function currentWallet() {
  if (!ethereum) return { address: "", correctChain: false };
  const [accounts, chain] = await Promise.all([
    ethereum.request({ method: "eth_accounts" }),
    ethereum.request({ method: "eth_chainId" })
  ]);
  return { address: accounts[0] ? getAddress(accounts[0]) : "", correctChain: chain === chainId };
}

async function syncWallet() {
  const { address, correctChain } = await currentWallet();
  const active = correctChain ? address : "";
  if (active !== selectedWallet) {
    document.cookie = `pb_wallet=${active}; Path=/; SameSite=Strict${active ? "" : "; Max-Age=0"}`;
    location.reload();
  } else if (address && !correctChain) {
    document.querySelector("#connect-wallet > span:last-child").textContent = "Switch network";
  }
}

export function watchWallet(reportError) {
  const update = () => syncWallet().catch(reportError);
  update();
  for (const event of ["accountsChanged", "chainChanged", "connect", "disconnect"]) {
    ethereum?.on(event, update);
  }
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });
}

export async function connectWallet() {
  if (!ethereum) throw new Error("Install MetaMask and reload this page to connect a lab wallet.");
  await ethereum.request({ method: "eth_requestAccounts" });
  if (!(await currentWallet()).correctChain) {
    const params = [{ chainId }];
    try {
      await ethereum.request({ method: "wallet_switchEthereumChain", params });
    } catch (error) {
      if (error.code !== 4902) throw error;
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId,
          chainName: "ProofBounty Local",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: [deployment.rpcUrl]
        }]
      });
      await ethereum.request({ method: "wallet_switchEthereumChain", params });
    }
  }
  await syncWallet();
}

export async function walletSigner() {
  const { address, correctChain } = await currentWallet();
  if (!address || address !== selectedWallet || !correctChain) {
    throw new Error("Connect the current wallet to the local network and try again.");
  }
  return new BrowserProvider(ethereum).getSigner(address);
}

export async function sendTransaction(method, args, eventName) {
  const contract = new Contract(deployment.address, deployment.abi, await walletSigner());
  const transaction = await contract[method](...args);
  const receipt = await transaction.wait();
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== deployment.address.toLowerCase()) continue;
    const event = contract.interface.parseLog(log);
    if (event?.name === eventName) return event.args;
  }
  throw new Error(`The confirmed transaction did not emit ${eventName}.`);
}
