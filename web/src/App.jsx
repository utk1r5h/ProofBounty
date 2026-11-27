import { useEffect, useRef, useState } from "react";
import { errorMessage, openDeployment, readBoard, useWallet } from "./chain.js";
import { Bounties, CreateBounty } from "./Bounties.jsx";
import { ResearcherView, ReviewerView, VerifyProof } from "./Reports.jsx";
import { Activity } from "./Activity.jsx";
import { Empty, Mark, shortAddress } from "./ui.jsx";

const navigation = [
  { id: "bounties", name: "Bounties", icon: "▤" },
  { id: "submissions", name: "My submissions", icon: "▱" },
  { id: "reviews", name: "Review queue", icon: "◇" },
  { id: "verify", name: "Verify proof", icon: "✓" },
  { id: "activity", name: "Activity", icon: "≋" }
];

export function App() {
  const wallet = useWallet();
  const [view, setView] = useState("bounties");
  const [session, setSession] = useState(null);
  const [board, setBoard] = useState(null);
  const [loadingError, setLoadingError] = useState("");
  const [walletError, setWalletError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const refreshNumber = useRef(0);

  async function refresh() {
    const number = ++refreshNumber.current;
    try {
      const activeSession = session ?? await openDeployment();
      const snapshot = await readBoard(activeSession);
      if (number !== refreshNumber.current) return;
      if (!session) setSession(activeSession);
      setBoard(snapshot);
      setLoadingError("");
    } catch (error) {
      if (number === refreshNumber.current) setLoadingError(errorMessage(error));
    }
  }

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => {
      clearInterval(timer);
      refreshNumber.current += 1;
    };
  }, [session]);

  async function connect() {
    setConnecting(true);
    setWalletError("");
    try {
      await wallet.connect();
    } catch (error) {
      setWalletError(errorMessage(error));
    } finally {
      setConnecting(false);
    }
  }

  const page = view === "create" ? "Create bounty" : navigation.find(item => item.id === view).name;
  const walletLabel = connecting ? "Connecting…" : wallet.ready ? shortAddress(wallet.address)
    : wallet.address ? "Switch network" : "Connect MetaMask";

  return (
    <div className="app">
      <aside className="sidebar">
        <button className="brand" onClick={() => setView("bounties")}>
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span>ProofBounty<small>Blockchain lab</small></span>
        </button>
        <nav aria-label="Workspace">
          {navigation.map(item => (
            <button key={item.id} className={view === item.id ? "nav-link current" : "nav-link"}
              aria-current={view === item.id ? "page" : undefined} onClick={() => setView(item.id)}>
              <Mark>{item.icon}</Mark>{item.name}
            </button>
          ))}
        </nav>
        <div className="network-card">
          <span className="network-dot" aria-hidden="true" />
          <span><strong>Local Ethereum</strong><small>Hardhat · 31337</small></span>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <span className="breadcrumb">Workspace <span aria-hidden="true">/</span> <strong>{page}</strong></span>
          <button className="button wallet-button" onClick={connect} disabled={connecting} title={wallet.address ?? undefined}>
            <span className={wallet.ready ? "wallet-dot connected" : "wallet-dot"} aria-hidden="true" />{walletLabel}
          </button>
        </header>

        <main>
          {walletError && <div className="notice error" role="alert">{walletError}</div>}
          {loadingError && (
            <div className="notice error" role="alert">
              <span>Chain connection failed. {loadingError}</span>
              <button className="text-button" onClick={refresh}>Retry</button>
            </div>
          )}
          {session && board ? (
            <Workspace key={`${wallet.address}-${wallet.chain}-${view}`} {...{ view, setView, wallet, session, board, refresh }} />
          ) : (
            <Empty title={loadingError ? "Waiting for the local chain" : "Loading ProofBounty"}>
              {loadingError ? "Check that Hardhat is running and the contract is deployed." : "Reading the contract deployment and transaction history."}
            </Empty>
          )}
        </main>
      </div>
    </div>
  );
}

function Workspace({ view, setView, wallet, session, board, refresh }) {
  const [working, setWorking] = useState("");
  const [notice, setNotice] = useState(null);
  const actionInProgress = useRef(false);

  async function run(label, action) {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setWorking(label);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice({ message });
    } catch (error) {
      setNotice({ message: errorMessage(error), error: true });
    } finally {
      actionInProgress.current = false;
      setWorking("");
    }
  }

  async function signedContract() {
    return session.contract.connect(await wallet.signer());
  }

  const shared = { wallet, board, run, working, signedContract, refresh };
  return (
    <>
      {(working || notice) && (
        <div className={notice?.error ? "notice error" : "notice"} role={notice?.error ? "alert" : "status"}>
          {working ? `${working}…` : notice.message}
        </div>
      )}
      {view === "bounties" && <Bounties {...shared} onCreate={() => setView("create")} />}
      {view === "create" && <CreateBounty {...shared} onBack={() => setView("bounties")} />}
      {view === "submissions" && <ResearcherView {...shared} />}
      {view === "reviews" && <ReviewerView {...shared} />}
      {view === "verify" && <VerifyProof {...shared} contract={session.contract} />}
      {view === "activity" && <Activity board={board} deployment={session.deployment} onRefresh={refresh} />}
    </>
  );
}
