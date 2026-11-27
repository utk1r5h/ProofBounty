"""Server-rendered pages, public contract reads, and the private evidence API."""
import secrets
from datetime import datetime, timezone

from flask import Flask, abort, g, jsonify, redirect, render_template, request, send_from_directory, session, url_for
from web3 import Web3

from .accounts import ACCOUNTS
from .auth import auth_routes
from .chain import (
    EVENT_NAMES, block_time, count, get_bounty, get_submission, load_deployment,
    private_directory, read_board, read_history,
)
from .evidence import evidence_routes
from .settings import ROOT

EVENT_LABELS = dict(zip(EVENT_NAMES, ("Bounty funded", "Bounty validated", "Report committed", "Review recorded", "Reward paid", "Escrow refunded")))
FILTERS = ("All bounties", "Awaiting validation", "Open", "In review", "Closed")


def amount(value):
    display = format(Web3.from_wei(value, "ether"), "f")
    return (display.rstrip("0").rstrip(".") if "." in display else display) + " ETH"


def short_address(value):
    return f"{value[:6]}…{value[-4:]}" if value else "—"


def timestamp(value):
    return datetime.fromtimestamp(value, timezone.utc).strftime("%b %d, %Y, %H:%M UTC")


def event_description(event):
    args = event.args
    match event.event:
        case "BountyCreated":
            return f"{short_address(args.sponsor)} funded {amount(args.reward)}. Reviewer {short_address(args.reviewer)}."
        case "BountyValidated":
            return f"{short_address(args.reviewer)} validated the bounty."
        case "ReportSubmitted":
            return f"Submission #{args.submissionId} by {short_address(args.researcher)}."
        case "ReportReviewed":
            decision = "accepted" if args.accepted else "rejected"
            return f"Submission #{args.submissionId} {decision} by {short_address(args.reviewer)}."
        case "RewardPaid":
            return f"{amount(args.amount)} paid to {short_address(args.researcher)} for submission #{args.submissionId}."
        case "EscrowRefunded":
            return f"{amount(args.amount)} returned to {short_address(args.sponsor)}."


def create_app(contract=None, deployment=None, evidence_directory=None, accounts_path=ACCOUNTS):
    if contract is None:
        contract, deployment = load_deployment()
    if evidence_directory is None:
        evidence_directory = private_directory(deployment)

    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=secrets.token_hex(32),
        SESSION_COOKIE_SAMESITE="Strict",
        MAX_CONTENT_LENGTH=5 * 1024 * 1024,
        TRUSTED_HOSTS=["localhost", "127.0.0.1"],
    )
    app.register_blueprint(auth_routes(contract, deployment, accounts_path))
    app.register_blueprint(evidence_routes(contract, deployment, evidence_directory))
    public_deployment = {key: deployment[key] for key in ("address", "chainId", "rpcUrl", "blockNumber", "abi")}
    app.jinja_env.filters.update(
        amount=amount, address=short_address, timestamp=timestamp,
        hex=Web3.to_hex, describe_event=event_description,
    )

    @app.before_request
    def require_login():
        g.account = session.get("account", {})
        g.wallet = g.account.get("wallet", "")
        g.role = g.account.get("role", "")
        if (g.wallet or request.endpoint in ("static", "ethers_module", "deployment_metadata")
                or (request.endpoint or "").startswith("auth.")):
            return
        if request.path.startswith("/api/"):
            return jsonify(error="Log in first."), 401
        return redirect(url_for("auth.login"))

    @app.after_request
    def protect_response(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.path.startswith("/api/") or response.mimetype == "text/html":
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.context_processor
    def page_context():
        return dict(deployment=public_deployment, wallet=g.wallet, role=g.role, account=g.account)

    @app.get("/")
    def bounties():
        board, submissions, now = read_board(contract)
        selected = request.args.get("status", FILTERS[0])
        if selected not in FILTERS:
            selected = FILTERS[0]
        visible = list(reversed(board))
        if selected == "Closed":
            visible = [bounty for bounty in visible if bounty.label(now) in ("Paid", "Refunded", "Refund available")]
        elif selected != FILTERS[0]:
            visible = [bounty for bounty in visible if bounty.label(now) == selected]
        return render_template(
            "bounties.html", title="Bounties", visible=visible, has_bounties=bool(board),
            filters=FILTERS, selected=selected, now=now, submissions=submissions,
            open_count=sum(bounty.label(now) == "Open" for bounty in board),
            escrow=sum(bounty.reward for bounty in board if bounty.status == 0),
        )

    @app.get("/bounties/new")
    def create_bounty():
        if g.role != "sponsor":
            abort(403)
        now = block_time(contract.w3.eth.get_block("latest"))
        return render_template("create.html", title="Create bounty", now=now)

    @app.get("/bounties/<int:bounty_id>")
    def bounty_details(bounty_id):
        block = contract.w3.eth.get_block("latest")
        if not 0 < bounty_id <= count(contract, "bounty", block.number):
            abort(404)
        return render_template(
            "bounty.html", title="Bounties", now=block_time(block),
            bounty=get_bounty(contract, bounty_id, block.number),
        )

    @app.get("/submissions")
    @app.get("/reviews")
    @app.get("/sponsor-submissions")
    def reports():
        required, title = {
            "/submissions": ("researcher", "My submissions"),
            "/reviews": ("reviewer", "Review queue"),
            "/sponsor-submissions": ("sponsor", "Bounty submissions"),
        }[request.path]
        if g.role != required:
            abort(403)
        review = required == "reviewer"
        sponsor = required == "sponsor"
        rows = []
        block = contract.w3.eth.get_block("latest")
        if g.wallet:
            bounties = {}
            for index in range(count(contract, "submission", block.number), 0, -1):
                submission = get_submission(contract, index, block.number)
                if g.role == "researcher" and submission.researcher != g.wallet:
                    continue
                if submission.bounty_id not in bounties:
                    bounties[submission.bounty_id] = get_bounty(contract, submission.bounty_id, block.number)
                bounty = bounties[submission.bounty_id]
                if (review and bounty.reviewer == g.wallet or sponsor and bounty.sponsor == g.wallet
                        or g.role == "researcher"):
                    rows.append((submission, bounty))
        return render_template("reports.html", title=title, now=block_time(block), rows=rows, review=review, sponsor=sponsor)

    @app.get("/verify")
    def verify():
        if g.role != "researcher":
            abort(403)
        return render_template("verify.html", title="Verify proof")

    def visible_events():
        block = contract.w3.eth.block_number
        ids = set()
        bounties = set()
        if g.role == "researcher":
            for i in range(1, count(contract, "submission", block) + 1):
                row = get_submission(contract, i, block)
                if row.researcher == g.wallet:
                    ids.add(row.id)
                    bounties.add(row.bounty_id)
        else:
            for i in range(1, count(contract, "bounty", block) + 1):
                row = get_bounty(contract, i, block)
                if getattr(row, g.role) == g.wallet:
                    bounties.add(row.id)
        return [
            event for event in read_history(contract, deployment["blockNumber"])
            if event.args.bountyId in bounties and (
                g.role != "researcher" or "submissionId" not in event.args or event.args.submissionId in ids
            )
        ]

    @app.get("/activity")
    def activity():
        selected = request.args.get("event", "")
        events = visible_events()
        if selected in EVENT_LABELS:
            events = [event for event in events if event.event == selected]
        return render_template("activity.html", title="Activity", events=events, labels=EVENT_LABELS, selected=selected)

    @app.get("/activity/<tx_hash>")
    def transaction_receipt(tx_hash):
        if g.role not in ("sponsor", "reviewer"):
            abort(403)
        event = next((event for event in visible_events() if Web3.to_hex(event.transactionHash) == tx_hash), None)
        if event is None:
            abort(404)
        receipt = contract.w3.eth.get_transaction_receipt(event.transactionHash)
        matches = receipt.to == contract.address and any(
            log.address == contract.address and log.logIndex == event.logIndex for log in receipt.logs
        )
        return render_template("receipt.html", title="Transaction receipt", tx_hash=tx_hash,
                               receipt=receipt, valid=receipt.status == 1 and matches)

    @app.get("/api/deployment")
    def deployment_metadata():
        return jsonify(public_deployment)

    @app.get("/api/submissions/<int:submission_id>")
    def public_submission(submission_id):
        if not 0 < submission_id <= count(contract, "submission"):
            return jsonify(error="Submission not found."), 404
        submission = get_submission(contract, submission_id)
        bounty = get_bounty(contract, submission.bounty_id)
        if g.wallet != getattr(submission if g.role == "researcher" else bounty, g.role):
            return jsonify(error="This submission is outside your account's scope."), 403
        return jsonify(
            id=str(submission.id), bountyId=str(submission.bounty_id),
            researcher=submission.researcher, commitment=submission.commitment_hex,
        )

    @app.get("/vendor/ethers.js")
    def ethers_module():
        return send_from_directory(ROOT / "node_modules" / "ethers" / "dist", "ethers.min.js", mimetype="text/javascript")

    @app.errorhandler(413)
    def upload_too_large(_error):
        return jsonify(error="Evidence file is too large."), 413

    @app.errorhandler(403)
    def forbidden(_error):
        return render_template("not_found.html", title="Access denied",
                               message="This action is unavailable for your account role."), 403

    @app.errorhandler(404)
    def not_found(_error):
        if request.path.startswith("/api/"):
            return jsonify(error="API route not found."), 404
        return render_template("not_found.html", title="Page not found"), 404

    return app
