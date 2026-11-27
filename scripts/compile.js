import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import solc from "solc";

const sourceName = "ProofBounty.sol";
const artifactFile = new URL("../build/ProofBounty.json", import.meta.url);

export async function compileContract() {
  const content = await readFile(new URL("../contracts/ProofBounty.sol", import.meta.url), "utf8");
  const input = {
    language: "Solidity",
    sources: { [sourceName]: { content } },
    settings: {
      evmVersion: "cancun",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } }
    }
  };

  const result = JSON.parse(solc.compile(JSON.stringify(input)));
  const messages = result.errors ?? [];
  for (const message of messages) console.error(message.formattedMessage);
  if (messages.some(message => message.severity === "error")) {
    throw new Error("Solidity compilation failed");
  }

  const contract = result.contracts[sourceName].ProofBounty;
  return { abi: contract.abi, bytecode: "0x" + contract.evm.bytecode.object };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const artifact = await compileContract();
  await mkdir(new URL("../build/", import.meta.url), { recursive: true });
  await writeFile(artifactFile, JSON.stringify(artifact, null, 2));
  console.log("Compiled contracts/ProofBounty.sol into build/ProofBounty.json");
}
