import express from "express";
import { mountEvidenceRoutes } from "./evidence.js";

export function createApp({ contract, deployment, evidenceDir }) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", express.json({ limit: "5mb" }));
  app.get("/api/deployment", (req, res) => res.json({
    address: deployment.address,
    chainId: deployment.chainId,
    rpcUrl: deployment.rpcUrl,
    blockNumber: deployment.blockNumber,
    abi: deployment.abi
  }));
  mountEvidenceRoutes(app, contract, deployment, evidenceDir);

  app.use("/api", (req, res) => res.status(404).json({ error: "Unknown API route." }));
  app.use("/api", (error, req, res, next) => {
    if (error.status === 413) return res.status(413).json({ error: "Evidence file is too large." });
    if (error.status === 400) return res.status(400).json({ error: "Invalid JSON request." });
    console.error("Evidence API request failed:", error.code ?? error.name);
    res.status(503).json({ error: "The evidence service could not complete the request. Check the local chain and server." });
  });
  return app;
}
