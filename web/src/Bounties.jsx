import { useState } from "react";
import { getAddress, parseEther } from "ethers";
import { bountyStatus, eventFromReceipt } from "./chain.js";
import { ReportForm } from "./Reports.jsx";
import { Badge, Empty, Mark, WalletGate, amount, dateTime, shortAddress } from "./ui.jsx";

const filters = ["All bounties", "Open", "In review", "Closed"];

export function Bounties({ board, onCreate, ...actions }) {
  const [filter, setFilter] = useState(filters[0]);
  const [selectedId, setSelectedId] = useState(null);
  const selected = board.bounties.find(bounty => bounty.id === selectedId);
  const openCount = board.bounties.filter(bounty => bountyStatus(bounty, board.time) === "Open").length;
  const escrow = board.bounties.reduce((total, bounty) => bounty.status === 0n ? total + bounty.reward : total, 0n);
  const visible = board.bounties.slice().reverse().filter(bounty => {
    const status = bountyStatus(bounty, board.time);
    if (filter === "All bounties") return true;
    if (filter === "Closed") return ["Paid", "Refunded", "Refund available"].includes(status);
    return status === filter;
  });

  if (selected) return <BountyDetails key={selected.id} bounty={selected} time={board.time} onBack={() => setSelectedId(null)} {...actions} />;

  return (
    <>
      <section className="hero">
        <div className="hero-content">
          <h1>Bounty board</h1>
          <p>Explore funded bounties, register private report commitments, and track rewards on the local chain.</p>
          <button className="button primary" onClick={onCreate}><span aria-hidden="true">＋</span> Create bounty</button>
        </div>
        <div className="hero-art" aria-hidden="true"><span /><span /><span /></div>
      </section>

      <div className="metrics" aria-label="Bounty totals">
        <Metric icon="▤" label="Open bounties" value={openCount} />
        <Metric icon="◇" label="In escrow" value={amount(escrow)} />
        <Metric icon="▱" label="Submissions" value={board.submissions.length} />
      </div>

      <section className="panel board">
        <div className="section-top">
          <div><h2>Browse bounties</h2><p>Review the scope and eligibility before submitting a report.</p></div>
          <label className="filter"><span className="sr-only">Filter bounties</span><select value={filter} onChange={event => setFilter(event.target.value)}>
            {filters.map(option => <option key={option}>{option}</option>)}
          </select></label>
        </div>
        {visible.length ? (
          <div className="bounty-list">
            {visible.map(bounty => (
              <button className="bounty-row" key={bounty.id} onClick={() => setSelectedId(bounty.id)}>
                <Mark>▤</Mark>
                <span className="row-title"><strong>{bounty.title}</strong><small>Bounty #{bounty.id} · {dateTime(bounty.submissionDeadline)}</small></span>
                <Badge>{bountyStatus(bounty, board.time)}</Badge>
                <span className="row-amount">{amount(bounty.reward)}</span>
                <span className="chevron" aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        ) : (
          <Empty title={board.bounties.length ? "No bounties match this filter" : "No bounties yet"}>
            {board.bounties.length ? "Choose another status to view more bounties." : "Create a bounty to post its terms and fund its reward."}
          </Empty>
        )}
      </section>
    </>
  );
}

function Metric({ icon, label, value }) {
  return <div className="metric"><Mark>{icon}</Mark><span>{label}<strong>{value}</strong></span></div>;
}

function BountyDetails({ bounty, time, onBack, wallet, signedContract, run, working, refresh }) {
  const status = bountyStatus(bounty, time);
  const isSponsor = wallet.address === bounty.sponsor;
  const isReviewer = wallet.address === bounty.reviewer;
  const [isPreparing, setIsPreparing] = useState(false);

  function refund() {
    run("Waiting for the refund transaction", async () => {
      const contract = await signedContract();
      await (await contract.refundBounty(bounty.id)).wait();
      await refresh();
      return `The escrow for bounty #${bounty.id} was refunded.`;
    });
  }

  return (
    <>
      <button className="text-button back" onClick={onBack}>Back to bounties</button>
      <section className="panel detail">
        <div className="heading-line"><div><p className="eyebrow">Bounty #{bounty.id}</p><h1>{bounty.title}</h1></div><Badge>{status}</Badge></div>
        <dl className="terms">
          <div><dt>Reward</dt><dd>{amount(bounty.reward)}</dd></div>
          <div><dt>Submission deadline</dt><dd>{dateTime(bounty.submissionDeadline)}</dd></div>
          <div><dt>Review deadline</dt><dd>{dateTime(bounty.reviewDeadline)}</dd></div>
          <div><dt>Sponsor</dt><dd><code title={bounty.sponsor}>{shortAddress(bounty.sponsor)}</code></dd></div>
          <div><dt>Reviewer</dt><dd><code title={bounty.reviewer}>{shortAddress(bounty.reviewer)}</code></dd></div>
        </dl>
        <h2>Scope</h2><p className="preserve-lines">{bounty.scope}</p>
        <h2>Eligibility rules</h2><p className="preserve-lines">{bounty.rules}</p>
        {isSponsor && status === "Refund available" && (
          <WalletGate wallet={wallet}><button className="button primary" onClick={refund} disabled={Boolean(working)}>Refund escrow</button></WalletGate>
        )}
      </section>
      {isPreparing ? (
        <ReportForm bounty={bounty} {...{ run, working, wallet, signedContract, refresh }} canRegister={status === "Open"} />
      ) : status === "Open" && !isSponsor && !isReviewer && (
        <section className="panel form-panel">
          <h2>Submit a report</h2>
          <WalletGate wallet={wallet}>
            <button className="button primary" onClick={() => setIsPreparing(true)}>Prepare commitment</button>
          </WalletGate>
        </section>
      )}
    </>
  );
}

function localDate(timestamp) {
  const date = new Date(timestamp * 1000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function CreateBounty({ board, onBack, wallet, signedContract, run, working, refresh }) {
  const [created, setCreated] = useState(null);

  function create(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    run("Waiting for the funding transaction", async () => {
      const title = fields.get("title").trim();
      const scope = fields.get("scope").trim();
      const rules = fields.get("rules").trim();
      if (!title || !scope || !rules) throw new Error("Enter the title, scope, and eligibility rules.");

      const reviewer = getAddress(fields.get("reviewer").trim());
      const reward = parseEther(fields.get("reward").trim());
      const submissionDeadline = Math.floor(new Date(fields.get("submission")).getTime() / 1000);
      const reviewDeadline = Math.floor(new Date(fields.get("review")).getTime() / 1000);
      if (reward <= 0n) throw new Error("Set a reward greater than zero.");
      if (!Number.isFinite(submissionDeadline) || submissionDeadline <= board.time) throw new Error("Set a future submission deadline.");
      if (!Number.isFinite(reviewDeadline) || reviewDeadline <= submissionDeadline) throw new Error("Set a review deadline after submissions close.");

      const contract = await signedContract();
      const tx = await contract.createBounty(title, scope, rules, reviewer, submissionDeadline, reviewDeadline, { value: reward });
      const result = eventFromReceipt(contract, await tx.wait(), "BountyCreated");
      setCreated(result.args.bountyId.toString());
      await refresh();
      return `Bounty #${result.args.bountyId} is funded.`;
    });
  }

  return (
    <>
      <button className="text-button back" onClick={onBack}>Back to bounties</button>
      <section className="panel form-panel">
        <h1>Create a bounty</h1>
        <p>The reward is held in the contract until an eligible report is accepted or the unspent escrow can be refunded.</p>
        <WalletGate wallet={wallet}>
          {created ? (
            <div className="actions"><button className="button primary" onClick={onBack}>View bounty board</button>
              <button className="button secondary" onClick={() => setCreated(null)}>Create another bounty</button></div>
          ) : (
            <form onSubmit={create}>
              <label>Title<input name="title" required maxLength={100} placeholder="Example: lab portal feedback" /></label>
              <div className="form-grid">
                <label>Reviewer wallet<input name="reviewer" required spellCheck={false} placeholder="0x…" /></label>
                <label>Reward in ETH<input name="reward" required inputMode="decimal" placeholder="0.25" /></label>
              </div>
              <label>Scope<textarea name="scope" rows={3} required maxLength={1200} placeholder="Describe which systems and report types are in scope." /></label>
              <label>Eligibility rules<textarea name="rules" rows={3} required maxLength={1200} placeholder="State the conditions a report must meet to earn the reward." /></label>
              <div className="form-grid">
                <label>Submission deadline<input name="submission" type="datetime-local" required defaultValue={localDate(board.time + 86400)} /></label>
                <label>Review deadline<input name="review" type="datetime-local" required defaultValue={localDate(board.time + 172800)} /></label>
              </div>
              <button className="button primary" disabled={Boolean(working)}>Fund bounty</button>
            </form>
          )}
        </WalletGate>
      </section>
    </>
  );
}
