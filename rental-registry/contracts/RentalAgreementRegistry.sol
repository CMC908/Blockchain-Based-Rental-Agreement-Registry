// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title  RentalAgreementRegistry
 * @notice Decentralized registry for rental agreements on Ethereum.
 *         Landlords register agreements, tenants sign them on-chain,
 *         and anyone can verify the authenticity of any document.
 *
 * @dev    Student 1 — Smart Contracts
 *         Covers:
 *           - Registration using cryptographic hash and metadata
 *           - Verification mechanisms
 *           - Immutable audit trail via events
 *           - Gas optimizations (packed structs, custom errors, uint64 timestamps)
 */
contract RentalAgreementRegistry {

    // -------------------------------------------------------
    // ENUMS
    // -------------------------------------------------------

    /**
     * @notice The lifecycle states of a rental agreement.
     * @dev Stored as uint8 (1 byte) to save gas inside the struct.
     *
     *  Pending    — Registered by landlord, waiting for tenant to sign
     *  Active     — Both parties have signed, lease is in force
     *  Disputed   — A party has raised a dispute
     *  Terminated — Lease ended normally
     *  Cancelled  — Cancelled before both parties signed
     */
    enum Status {
        Pending,
        Active,
        Disputed,
        Terminated,
        Cancelled
    }

    // -------------------------------------------------------
    // STRUCTS
    // -------------------------------------------------------

    /**
     * @notice All data stored on-chain for one rental agreement.
     *
     * @dev Gas optimisation — struct fields are ordered to pack into
     *      as few 32-byte storage slots as possible:
     *        Slot 1: documentHash  (bytes32)
     *        Slot 2: landlord (address 20B) + status (uint8 1B) + landlordSigned (bool 1B) + tenantSigned (bool 1B)
     *        Slot 3: tenant (address 20B)
     *        Slot 4: rentAmount (uint256)
     *        Slot 5: startDate (uint64) + endDate (uint64) + registeredAt (uint64) + updatedAt (uint64)
     *        Slot 6+: propertyAddress (dynamic string)
     */
    struct Agreement {
        bytes32 documentHash;     // keccak256 hash of the off-chain PDF
        address landlord;         // wallet address of the landlord
        Status  status;           // current lifecycle state
        bool    landlordSigned;   // has landlord confirmed on-chain?
        bool    tenantSigned;     // has tenant signed on-chain?
        address tenant;           // wallet address of the tenant
        uint256 rentAmount;       // monthly rent in wei
        uint64  startDate;        // unix timestamp — lease start
        uint64  endDate;          // unix timestamp — lease end
        uint64  registeredAt;     // block timestamp at registration
        uint64  updatedAt;        // block timestamp of last change
        string  propertyAddress;  // human-readable property address
    }

    // -------------------------------------------------------
    // STATE VARIABLES
    // -------------------------------------------------------

    /// @notice The account that deployed this contract (platform admin)
    address public owner;

    /// @notice Running count of all registered agreements
    uint256 public totalAgreements;

    /// @notice Primary store: agreement ID => Agreement data
    mapping(uint256 => Agreement) private agreements;

    /// @notice Reverse lookup: document hash => agreement ID
    mapping(bytes32 => uint256) private hashToId;

    /// @notice All agreement IDs registered by a landlord
    mapping(address => uint256[]) private landlordAgreements;

    /// @notice All agreement IDs a tenant is party to
    mapping(address => uint256[]) private tenantAgreements;

    // -------------------------------------------------------
    // EVENTS — Immutable Audit Trail
    //
    // Every important action emits an event.
    // Events are stored permanently on the blockchain and
    // cannot be altered or deleted — this IS the audit trail.
    // -------------------------------------------------------

    /// @notice Fired when a new agreement is registered
    event AgreementRegistered(
        uint256 indexed id,
        bytes32 indexed documentHash,
        address indexed landlord,
        address         tenant,
        string          propertyAddress,
        uint256         rentAmount,
        uint64          timestamp
    );

    /// @notice Fired when a party signs the agreement on-chain
    event AgreementSigned(
        uint256 indexed id,
        address indexed signer,
        string          role,
        uint64          timestamp
    );

    /// @notice Fired when both parties have signed and lease becomes active
    event AgreementActivated(
        uint256 indexed id,
        uint64          timestamp
    );

    /// @notice Fired on every status change — the full history is on-chain
    event StatusChanged(
        uint256 indexed id,
        Status          oldStatus,
        Status          newStatus,
        address indexed changedBy,
        uint64          timestamp
    );

    /// @notice Fired when a dispute is raised
    event DisputeRaised(
        uint256 indexed id,
        address indexed raisedBy,
        string          reason,
        uint64          timestamp
    );

    /// @notice Fired every time someone calls verifyDocument
    event DocumentVerified(
        uint256 indexed id,
        bytes32 indexed documentHash,
        address indexed verifiedBy,
        bool            isValid,
        uint64          timestamp
    );

    // -------------------------------------------------------
    // CUSTOM ERRORS
    // @dev Custom errors cost less gas than require(... , "string")
    // -------------------------------------------------------

    error OnlyOwner();
    error OnlyParty();
    error NotFound();
    error HashAlreadyExists();
    error InvalidTenant();
    error InvalidDates();
    error InvalidRent();
    error AlreadySigned();
    error MustBePending();
    error MustBeActive();
    error MustBePendingToCancel();

    // -------------------------------------------------------
    // MODIFIERS
    // -------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    modifier onlyParty(uint256 id) {
        Agreement storage a = agreements[id];
        if (msg.sender != a.landlord && msg.sender != a.tenant)
            revert OnlyParty();
        _;
    }

    modifier exists(uint256 id) {
        if (agreements[id].landlord == address(0)) revert NotFound();
        _;
    }

    // -------------------------------------------------------
    // CONSTRUCTOR
    // -------------------------------------------------------

    constructor() {
        owner = msg.sender;
    }

    // -------------------------------------------------------
    // FUNCTION 1 — Register an agreement
    //
    // Called by the landlord to put a rental agreement on-chain.
    // The documentHash is the keccak256 hash of the PDF/document
    // computed off-chain before calling this function.
    // -------------------------------------------------------

    function registerAgreement(
        bytes32         _documentHash,
        address         _tenant,
        uint256         _rentAmount,
        uint64          _startDate,
        uint64          _endDate,
        string calldata _propertyAddress
    ) external returns (uint256) {

        // Validate inputs
        if (_tenant == address(0) || _tenant == msg.sender)
            revert InvalidTenant();
        if (_endDate <= _startDate || _startDate < uint64(block.timestamp))
            revert InvalidDates();
        if (_rentAmount == 0)
            revert InvalidRent();
        if (hashToId[_documentHash] != 0)
            revert HashAlreadyExists();

        // Assign new ID
        totalAgreements++;
        uint256 newId = totalAgreements;

        // Store the agreement
        agreements[newId] = Agreement({
            documentHash:    _documentHash,
            landlord:        msg.sender,
            tenant:          _tenant,
            rentAmount:      _rentAmount,
            startDate:       _startDate,
            endDate:         _endDate,
            registeredAt:    uint64(block.timestamp),
            updatedAt:       uint64(block.timestamp),
            status:          Status.Pending,
            landlordSigned:  false,
            tenantSigned:    false,
            propertyAddress: _propertyAddress
        });

        // Register the reverse hash lookup
        hashToId[_documentHash] = newId;

        // Index by both parties for easy lookup
        landlordAgreements[msg.sender].push(newId);
        tenantAgreements[_tenant].push(newId);

        // Emit audit trail event
        emit AgreementRegistered(
            newId,
            _documentHash,
            msg.sender,
            _tenant,
            _propertyAddress,
            _rentAmount,
            uint64(block.timestamp)
        );

        return newId;
    }

    // -------------------------------------------------------
    // FUNCTION 2 — Sign an agreement
    //
    // Called by either the landlord or tenant to sign on-chain.
    // Once both have signed the status automatically becomes Active.
    // -------------------------------------------------------

    function signAgreement(uint256 id)
        external
        exists(id)
        onlyParty(id)
    {
        Agreement storage a = agreements[id];

        if (a.status != Status.Pending) revert MustBePending();

        string memory role;

        if (msg.sender == a.landlord) {
            if (a.landlordSigned) revert AlreadySigned();
            a.landlordSigned = true;
            role = "landlord";
        } else {
            if (a.tenantSigned) revert AlreadySigned();
            a.tenantSigned = true;
            role = "tenant";
        }

        a.updatedAt = uint64(block.timestamp);

        emit AgreementSigned(id, msg.sender, role, uint64(block.timestamp));

        // If both parties have now signed, activate the agreement
        if (a.landlordSigned && a.tenantSigned) {
            a.status = Status.Active;
            emit AgreementActivated(id, uint64(block.timestamp));
            emit StatusChanged(
                id,
                Status.Pending,
                Status.Active,
                msg.sender,
                uint64(block.timestamp)
            );
        }
    }

    // -------------------------------------------------------
    // FUNCTION 3 — Raise a dispute
    //
    // Either party can flag an active agreement as disputed.
    // -------------------------------------------------------

    function raiseDispute(uint256 id, string calldata reason)
        external
        exists(id)
        onlyParty(id)
    {
        Agreement storage a = agreements[id];
        if (a.status != Status.Active) revert MustBeActive();

        a.status    = Status.Disputed;
        a.updatedAt = uint64(block.timestamp);

        emit DisputeRaised(id, msg.sender, reason, uint64(block.timestamp));
        emit StatusChanged(
            id,
            Status.Active,
            Status.Disputed,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------
    // FUNCTION 4 — Terminate an agreement
    //
    // Can be called by either party or the owner (admin).
    // -------------------------------------------------------

    function terminateAgreement(uint256 id)
        external
        exists(id)
    {
        Agreement storage a = agreements[id];

        bool isParty = (msg.sender == a.landlord || msg.sender == a.tenant);
        bool isAdmin = (msg.sender == owner);
        if (!isParty && !isAdmin) revert OnlyParty();

        if (a.status != Status.Active && a.status != Status.Disputed)
            revert MustBeActive();

        Status oldStatus = a.status;
        a.status    = Status.Terminated;
        a.updatedAt = uint64(block.timestamp);

        emit StatusChanged(
            id,
            oldStatus,
            Status.Terminated,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------
    // FUNCTION 5 — Cancel a pending agreement
    //
    // Only the landlord or admin can cancel before both sign.
    // -------------------------------------------------------

    function cancelAgreement(uint256 id)
        external
        exists(id)
    {
        Agreement storage a = agreements[id];

        bool isLandlord = (msg.sender == a.landlord);
        bool isAdmin    = (msg.sender == owner);
        if (!isLandlord && !isAdmin) revert OnlyParty();

        if (a.status != Status.Pending) revert MustBePendingToCancel();

        a.status    = Status.Cancelled;
        a.updatedAt = uint64(block.timestamp);

        emit StatusChanged(
            id,
            Status.Pending,
            Status.Cancelled,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------
    // FUNCTION 6 — Verify a document (with audit trail)
    //
    // Anyone can call this to verify a document hash.
    // Emits a DocumentVerified event as permanent proof.
    // -------------------------------------------------------

    function verifyDocument(bytes32 _documentHash)
        external
        returns (bool isValid, uint256 id, Status status)
    {
        id      = hashToId[_documentHash];
        isValid = (id != 0);

        if (isValid) {
            status = agreements[id].status;
        }

        emit DocumentVerified(
            id,
            _documentHash,
            msg.sender,
            isValid,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------
    // FUNCTION 7 — Verify a document (read-only, no gas cost)
    //
    // Same result as verifyDocument but no transaction needed.
    // Use this in the frontend for instant free checks.
    // -------------------------------------------------------

    function verifyDocumentView(bytes32 _documentHash)
        external
        view
        returns (bool isValid, uint256 id)
    {
        id      = hashToId[_documentHash];
        isValid = (id != 0);
    }

    // -------------------------------------------------------
    // GETTERS
    // -------------------------------------------------------

    /// @notice Get full agreement details by ID
    function getAgreement(uint256 id)
        external
        view
        exists(id)
        returns (Agreement memory)
    {
        return agreements[id];
    }

    /// @notice Get current status of an agreement
    function getStatus(uint256 id)
        external
        view
        exists(id)
        returns (Status)
    {
        return agreements[id].status;
    }

    /// @notice Get all agreement IDs for a landlord
    function getLandlordAgreements(address landlord)
        external
        view
        returns (uint256[] memory)
    {
        return landlordAgreements[landlord];
    }

    /// @notice Get all agreement IDs for a tenant
    function getTenantAgreements(address tenant)
        external
        view
        returns (uint256[] memory)
    {
        return tenantAgreements[tenant];
    }

    /// @notice Look up agreement ID from a document hash
    function getIdByHash(bytes32 _documentHash)
        external
        view
        returns (uint256)
    {
        return hashToId[_documentHash];
    }

    // -------------------------------------------------------
    // UTILITY
    // -------------------------------------------------------

    /**
     * @notice Compute a keccak256 hash from a string.
     * @dev    Useful for testing. In production the frontend should
     *         hash the actual PDF file bytes off-chain using ethers.js:
     *         ethers.utils.keccak256(ethers.utils.toUtf8Bytes(fileContent))
     */
    function computeHash(string calldata data)
        external
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(data));
    }
}
