import { decodeBase64, formatEther } from "ethers";

export function shortAddress(value) {
  return value ? value.slice(0, 6) + "…" + value.slice(-4) : "—";
}

export function amount(value) {
  return formatEther(value).replace(/\.0$/, "") + " ETH";
}

export function dateTime(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short"
  }).format(Number(timestamp) * 1000);
}

export function Badge({ children }) {
  return <span className="badge" data-status={children}><i aria-hidden="true" />{children}</span>;
}

export function Mark({ children }) {
  return <span className="mark" aria-hidden="true">{children}</span>;
}

export function Empty({ title, children }) {
  return <div className="empty"><div className="empty-mark" aria-hidden="true">◇</div><h3>{title}</h3><p>{children}</p></div>;
}

export function WalletGate({ children, wallet }) {
  if (wallet.ready) return children;
  return <p className="hint">Connect MetaMask to the local network to continue.</p>;
}

export function download(content, name, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadEvidence(evidence) {
  download(JSON.stringify(evidence, null, 2), "proofbounty-evidence.json", "application/json");
}

export function EvidencePreview({ evidence }) {
  return (
    <div className="evidence">
      <h4>Private report</h4>
      <pre>{evidence.report}</pre>
      {evidence.attachments.length > 0 && (
        <ul className="files">
          {evidence.attachments.map((file, index) => (
            <li key={index}>
              <button className="text-button" type="button" onClick={() => download(decodeBase64(file.data), file.name, "application/octet-stream")}>
                Download {file.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="button secondary" type="button" onClick={() => downloadEvidence(evidence)}>Download evidence package</button>
    </div>
  );
}
