// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

contract ProofBounty {
    enum BountyStatus { Funded, Paid, Refunded }
    enum ReportStatus { Pending, Accepted, Rejected }

    struct Bounty {
        address sponsor;
        address reviewer;
        string title;
        string scope;
        string rules;
        uint256 reward;
        uint256 submissionDeadline;
        uint256 reviewDeadline;
        BountyStatus status;
    }

    struct Submission {
        uint256 bountyId;
        address researcher;
        bytes32 commitment;
        uint256 submittedAt;
        ReportStatus status;
    }

    uint256 public bountyCount;
    uint256 public submissionCount;
    mapping(uint256 => Bounty) private bounties;
    mapping(uint256 => Submission) private submissions;
    mapping(uint256 => mapping(address => mapping(bytes32 => bool))) private usedCommitments;

    event BountyCreated(
        uint256 indexed bountyId, address indexed sponsor, address indexed reviewer, uint256 reward
    );
    event ReportSubmitted(
        uint256 indexed bountyId, uint256 indexed submissionId, address indexed researcher, bytes32 commitment
    );
    event ReportReviewed(
        uint256 indexed bountyId, uint256 indexed submissionId, address indexed reviewer, bool accepted
    );
    event RewardPaid(
        uint256 indexed bountyId, uint256 indexed submissionId, address indexed researcher, uint256 amount
    );
    event EscrowRefunded(uint256 indexed bountyId, address indexed sponsor, uint256 amount);

    function createBounty(
        string calldata title,
        string calldata scope,
        string calldata rules,
        address reviewer,
        uint256 submissionDeadline,
        uint256 reviewDeadline
    ) external payable returns (uint256 bountyId) {
        require(msg.value > 0, "Fund the reward");
        require(reviewer != address(0), "Reviewer is required");
        require(bytes(title).length > 0 && bytes(scope).length > 0 && bytes(rules).length > 0, "Terms are required");
        require(submissionDeadline > block.timestamp, "Submission deadline must be in the future");
        require(reviewDeadline > submissionDeadline, "Review deadline must follow submission deadline");

        bountyId = ++bountyCount;
        bounties[bountyId] = Bounty({
            sponsor: msg.sender,
            reviewer: reviewer,
            title: title,
            scope: scope,
            rules: rules,
            reward: msg.value,
            submissionDeadline: submissionDeadline,
            reviewDeadline: reviewDeadline,
            status: BountyStatus.Funded
        });
        emit BountyCreated(bountyId, msg.sender, reviewer, msg.value);
    }

    function submitReport(uint256 bountyId, bytes32 commitment) external returns (uint256 submissionId) {
        Bounty storage bounty = bounties[bountyId];
        require(bounty.sponsor != address(0), "Bounty does not exist");
        require(bounty.status == BountyStatus.Funded, "Escrow is closed");
        require(block.timestamp < bounty.submissionDeadline, "Submission deadline passed");
        require(msg.sender != bounty.sponsor && msg.sender != bounty.reviewer, "Sponsor and reviewer cannot submit");
        require(commitment != bytes32(0), "Commitment is required");
        require(!usedCommitments[bountyId][msg.sender][commitment], "Duplicate commitment");

        usedCommitments[bountyId][msg.sender][commitment] = true;
        submissionId = ++submissionCount;
        submissions[submissionId] = Submission(bountyId, msg.sender, commitment, block.timestamp, ReportStatus.Pending);
        emit ReportSubmitted(bountyId, submissionId, msg.sender, commitment);
    }

    function acceptReport(uint256 submissionId, bytes32 reportDigest, bytes32 salt) external {
        (Submission storage submission, Bounty storage bounty) = reviewableReport(submissionId);
        require(
            computeCommitment(reportDigest, salt, submission.bountyId, submission.researcher) == submission.commitment,
            "Commitment does not match"
        );

        // Set both states before transferring the single reward.
        submission.status = ReportStatus.Accepted;
        bounty.status = BountyStatus.Paid;
        emit ReportReviewed(submission.bountyId, submissionId, msg.sender, true);
        emit RewardPaid(submission.bountyId, submissionId, submission.researcher, bounty.reward);

        (bool paid, ) = payable(submission.researcher).call{value: bounty.reward}("");
        require(paid, "Reward transfer failed");
    }

    function rejectReport(uint256 submissionId) external {
        (Submission storage submission, ) = reviewableReport(submissionId);
        submission.status = ReportStatus.Rejected;
        emit ReportReviewed(submission.bountyId, submissionId, msg.sender, false);
    }

    function refundBounty(uint256 bountyId) external {
        Bounty storage bounty = bounties[bountyId];
        require(msg.sender == bounty.sponsor, "Only the sponsor may refund");
        require(bounty.status == BountyStatus.Funded, "Escrow is closed");
        require(block.timestamp >= bounty.reviewDeadline, "Review window is still open");

        bounty.status = BountyStatus.Refunded;
        emit EscrowRefunded(bountyId, msg.sender, bounty.reward);
        (bool refunded, ) = payable(bounty.sponsor).call{value: bounty.reward}("");
        require(refunded, "Refund transfer failed");
    }

    function computeCommitment(
        bytes32 reportDigest, bytes32 salt, uint256 bountyId, address researcher
    ) public pure returns (bytes32) {
        return keccak256(abi.encode(reportDigest, salt, bountyId, researcher));
    }

    function getBounty(uint256 bountyId) external view returns (Bounty memory) {
        require(bounties[bountyId].sponsor != address(0), "Bounty does not exist");
        return bounties[bountyId];
    }

    function getSubmission(uint256 submissionId) external view returns (Submission memory) {
        require(submissions[submissionId].researcher != address(0), "Submission does not exist");
        return submissions[submissionId];
    }

    function reviewableReport(uint256 submissionId) private view returns (Submission storage, Bounty storage) {
        Submission storage submission = submissions[submissionId];
        require(submission.researcher != address(0), "Submission does not exist");

        Bounty storage bounty = bounties[submission.bountyId];
        require(msg.sender == bounty.reviewer, "Only the reviewer may decide");
        require(submission.status == ReportStatus.Pending, "Report is already reviewed");
        require(bounty.status == BountyStatus.Funded, "Escrow is closed");
        require(block.timestamp < bounty.reviewDeadline, "Review deadline passed");
        return (submission, bounty);
    }
}
