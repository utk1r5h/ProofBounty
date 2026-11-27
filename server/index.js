import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import express from "express";
import { Contract, JsonRpcProvider } from "ethers";
import { createApp } from "./app.js";
import { defaultPort } from "../shared/network.js";

const deploymentFile = new URL("../build/deployment.json", import.meta.url);

async function start() {
  const deployment = JSON.parse(await readFile(deploymentFile, "utf8"));
  const provider = new JsonRpcProvider(deployment.rpcUrl, undefined, { cacheTimeout: -1 });
  const block = await provider.getBlock(deployment.blockNumber);
  if (block?.hash !== deployment.blockHash || await provider.getCode(deployment.address) === "0x") {
    throw new Error("Deployment does not match the running chain.");
  }

  const contract = new Contract(deployment.address, deployment.abi, provider);
  const evidenceDir = fileURLToPath(new URL(`../.private/${deployment.address}-${deployment.blockHash}/`, import.meta.url));
  const app = createApp({ contract, deployment, evidenceDir });
  const server = createServer(app);

  if (process.argv.includes("--dev")) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({ server: { middlewareMode: true, hmr: { server } } });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(fileURLToPath(new URL("../dist/", import.meta.url))));
  }

  const port = Number(process.env.PORT ?? defaultPort);
  server.listen(port, "127.0.0.1", () => console.log(`ProofBounty is ready at http://127.0.0.1:${port}`));
}

start().catch(error => {
  console.error(`${error.shortMessage ?? error.message}\nStart the local chain, deploy the contract, then start ProofBounty.`);
  process.exit(1);
});
