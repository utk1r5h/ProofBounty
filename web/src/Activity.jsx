import { useState } from "react";
import { Empty, amount, shortAddress } from "./ui.jsx";

const descriptions = {
  BountyCreated: "Bounty funded",
  ReportSubmitted: "Report committed",
  ReportReviewed: "Review recorded",
  RewardPaid: "Reward paid",
  EscrowRefunded: "Escrow refunded"
};

function describe(log) {
  const row = log.args;
  switch (log.eventName) {
    case "BountyCreated": return `${shortAddress(row.sponsor)} funded ${amount(row.reward)}. Reviewer ${shortAddress(row.reviewer)}.`;
    case "ReportSubmitted": return `Submission #${row.submissionId} by ${shortAddress(row.researcher)}.`;
    case "ReportReviewed": return `Submission #${row.submissionId} ${row.accepted ? "accepted" : "rejected"} by ${shortAddress(row.reviewer)}.`;
    case "RewardPaid": return `${amount(row.amount)} paid to ${shortAddress(row.researcher)} for submission #${row.submissionId}.`;
    case "EscrowRefunded": return `${amount(row.amount)} returned to ${shortAddress(row.sponsor)}.`;
    default: return "";
  }
}

export function Activity({ board, deployment, onRefresh }) {
  const [filter, setFilter] = useState("");
  const events = board.history.filter(log => !filter || log.eventName === filter);

  return (
    <>
      <div className="page-title"><h1>Activity</h1><p>Inspect the events emitted by the ProofBounty contract.</p></div>
      <section className="panel board">
        <div className="section-top">
          <div><h2>Transaction history</h2><p>Contract <code title={deployment.address}>{shortAddress(deployment.address)}</code></p></div>
          <div className="actions">
            <label className="filter"><span className="sr-only">Filter transaction events</span>
              <select value={filter} onChange={event => setFilter(event.target.value)}>
                <option value="">All events</option>
                {Object.entries(descriptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button className="button secondary" onClick={onRefresh}>Refresh</button>
          </div>
        </div>
        {events.length ? (
          <ol className="activity-list">
            {events.map(log => (
              <li key={`${log.transactionHash}-${log.index}`}>
                <details>
                  <summary><span><strong>{descriptions[log.eventName]}</strong><small>{describe(log)}</small></span>
                    <span className="activity-block">Bounty #{String(log.args.bountyId)} · Block {log.blockNumber}</span></summary>
                  <p>Transaction <code>{log.transactionHash}</code></p>
                  {log.eventName === "ReportSubmitted" && <p>Commitment <code>{log.args.commitment}</code></p>}
                </details>
              </li>
            ))}
          </ol>
        ) : <Empty title="No events to show">Confirmed transactions appear here as they are mined.</Empty>}
      </section>
    </>
  );
}
