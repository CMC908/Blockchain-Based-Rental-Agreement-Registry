import { expect } from "chai";
import hre from "hardhat";

// Helper to get the current block timestamp
async function now() {
  const block = await hre.ethers.provider.getBlock("latest");
  return block.timestamp;
}

// Helper to convert a date into a unix timestamp
function toUnix(date) {
  return Math.floor(new Date(date).getTime() / 1000);
}

describe("RentalAgreementRegistry", function () {

  let registry;
  let owner, landlord, tenant, stranger;

  // Sample agreement values reused across tests
  const PROPERTY  = "12 Cairo Road, Lusaka, Zambia";
  const RENT      = hre.ethers.parseEther("0.5"); // 0.5 ETH per month

  // We compute the document hash the same way the contract does
  async function makeHash(content) {
    return await registry.computeHash(content);
  }

  // Deploy a fresh contract before every test
  beforeEach(async function () {
    [owner, landlord, tenant, stranger] = await hre.ethers.getSigners();

    const Registry = await hre.ethers.getContractFactory("RentalAgreementRegistry");
    registry = await Registry.deploy();
    await registry.waitForDeployment();
  });

  // --------------------------------------------------------
  // DEPLOYMENT TESTS
  // --------------------------------------------------------
  describe("Deployment", function () {

    it("Should set the correct owner", async function () {
      expect(await registry.owner()).to.equal(owner.address);
    });

    it("Should start with zero agreements", async function () {
      expect(await registry.totalAgreements()).to.equal(0);
    });

  });

  // --------------------------------------------------------
  // REGISTRATION TESTS
  // --------------------------------------------------------
  describe("Registration", function () {

    it("Should register an agreement and emit AgreementRegistered event", async function () {
      const hash      = await makeHash("Rental Agreement - Alice and Bob");
      const startDate = (await now()) + 86400;       // tomorrow
      const endDate   = (await now()) + 86400 * 365; // one year from now

      await expect(
        registry.connect(landlord).registerAgreement(
          hash, tenant.address, RENT, startDate, endDate, PROPERTY
        )
      ).to.emit(registry, "AgreementRegistered")
       .withArgs(1, hash, landlord.address, tenant.address, PROPERTY, RENT, await now() + 1);

      expect(await registry.totalAgreements()).to.equal(1);
    });

    it("Should store the correct agreement data on-chain", async function () {
      const hash      = await makeHash("Agreement Data Test");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );

      const agreement = await registry.getAgreement(1);

      expect(agreement.landlord).to.equal(landlord.address);
      expect(agreement.tenant).to.equal(tenant.address);
      expect(agreement.documentHash).to.equal(hash);
      expect(agreement.rentAmount).to.equal(RENT);
      expect(agreement.propertyAddress).to.equal(PROPERTY);
      expect(agreement.status).to.equal(0); // 0 = Pending
      expect(agreement.landlordSigned).to.equal(false);
      expect(agreement.tenantSigned).to.equal(false);
    });

    it("Should index the agreement under both landlord and tenant", async function () {
      const hash      = await makeHash("Index Test Agreement");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );

      const landlordList = await registry.getLandlordAgreements(landlord.address);
      const tenantList   = await registry.getTenantAgreements(tenant.address);

      expect(landlordList).to.include(1n);
      expect(tenantList).to.include(1n);
    });

    it("Should reject a duplicate document hash", async function () {
      const hash      = await makeHash("Duplicate Hash Test");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );

      await expect(
        registry.connect(landlord).registerAgreement(
          hash, tenant.address, RENT, startDate, endDate, PROPERTY
        )
      ).to.be.revertedWithCustomError(registry, "HashAlreadyExists");
    });

    it("Should reject zero rent amount", async function () {
      const hash      = await makeHash("Zero Rent Test");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await expect(
        registry.connect(landlord).registerAgreement(
          hash, tenant.address, 0, startDate, endDate, PROPERTY
        )
      ).to.be.revertedWithCustomError(registry, "InvalidRent");
    });

    it("Should reject end date before start date", async function () {
      const hash      = await makeHash("Bad Dates Test");
      const startDate = (await now()) + 86400 * 365;
      const endDate   = (await now()) + 86400; // end before start

      await expect(
        registry.connect(landlord).registerAgreement(
          hash, tenant.address, RENT, startDate, endDate, PROPERTY
        )
      ).to.be.revertedWithCustomError(registry, "InvalidDates");
    });

    it("Should reject landlord registering themselves as tenant", async function () {
      const hash      = await makeHash("Self Tenant Test");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await expect(
        registry.connect(landlord).registerAgreement(
          hash, landlord.address, RENT, startDate, endDate, PROPERTY
        )
      ).to.be.revertedWithCustomError(registry, "InvalidTenant");
    });

  });

  // --------------------------------------------------------
  // SIGNING TESTS
  // --------------------------------------------------------
  describe("Signing", function () {

    // Register a fresh agreement before each signing test
    beforeEach(async function () {
      const hash      = await makeHash("Signing Test Agreement");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );
    });

    it("Landlord should be able to sign", async function () {
      await expect(registry.connect(landlord).signAgreement(1))
        .to.emit(registry, "AgreementSigned")
        .withArgs(1, landlord.address, "landlord", await now() + 1);
    });

    it("Tenant should be able to sign", async function () {
      await expect(registry.connect(tenant).signAgreement(1))
        .to.emit(registry, "AgreementSigned")
        .withArgs(1, tenant.address, "tenant", await now() + 1);
    });

    it("Should activate the agreement once both parties have signed", async function () {
      await registry.connect(landlord).signAgreement(1);

      await expect(registry.connect(tenant).signAgreement(1))
        .to.emit(registry, "AgreementActivated")
        .withArgs(1, await now() + 1);

      expect(await registry.getStatus(1)).to.equal(1); // 1 = Active
    });

    it("Should not allow the same party to sign twice", async function () {
      await registry.connect(landlord).signAgreement(1);

      await expect(
        registry.connect(landlord).signAgreement(1)
      ).to.be.revertedWithCustomError(registry, "AlreadySigned");
    });

    it("Should not allow a stranger to sign", async function () {
      await expect(
        registry.connect(stranger).signAgreement(1)
      ).to.be.revertedWithCustomError(registry, "OnlyParty");
    });

  });

  // --------------------------------------------------------
  // VERIFICATION TESTS
  // --------------------------------------------------------
  describe("Verification", function () {

    let hash;

    beforeEach(async function () {
      hash            = await makeHash("Verification Test Agreement");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );
    });

    it("Should return valid for a registered document hash", async function () {
      const [isValid, id] = await registry.verifyDocumentView(hash);
      expect(isValid).to.equal(true);
      expect(id).to.equal(1);
    });

    it("Should return invalid for an unregistered hash", async function () {
      const fakeHash  = await makeHash("This document was never registered");
      const [isValid, id] = await registry.verifyDocumentView(fakeHash);
      expect(isValid).to.equal(false);
      expect(id).to.equal(0);
    });

    it("Should emit DocumentVerified event when verifyDocument is called", async function () {
      await expect(registry.connect(stranger).verifyDocument(hash))
        .to.emit(registry, "DocumentVerified")
        .withArgs(1, hash, stranger.address, true, await now() + 1);
    });

    it("Should allow anyone to verify — not just parties", async function () {
      const [isValid] = await registry.connect(stranger).verifyDocumentView(hash);
      expect(isValid).to.equal(true);
    });

  });

  // --------------------------------------------------------
  // STATE TRANSITION TESTS
  // --------------------------------------------------------
  describe("State transitions", function () {

    // Register and fully activate an agreement before each test
    beforeEach(async function () {
      const hash      = await makeHash("State Transition Agreement");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );

      // Both parties sign to make it Active
      await registry.connect(landlord).signAgreement(1);
      await registry.connect(tenant).signAgreement(1);
    });

    it("A party should be able to raise a dispute on an active agreement", async function () {
      await expect(
        registry.connect(tenant).raiseDispute(1, "Landlord not fixing leaking roof")
      ).to.emit(registry, "DisputeRaised")
       .withArgs(1, tenant.address, "Landlord not fixing leaking roof", await now() + 1);

      expect(await registry.getStatus(1)).to.equal(2); // 2 = Disputed
    });

    it("A party should be able to terminate an active agreement", async function () {
      await expect(registry.connect(landlord).terminateAgreement(1))
        .to.emit(registry, "StatusChanged");

      expect(await registry.getStatus(1)).to.equal(3); // 3 = Terminated
    });

    it("Owner should be able to terminate a disputed agreement", async function () {
      await registry.connect(tenant).raiseDispute(1, "Dispute reason");

      await expect(registry.connect(owner).terminateAgreement(1))
        .to.emit(registry, "StatusChanged");

      expect(await registry.getStatus(1)).to.equal(3); // 3 = Terminated
    });

    it("Should not allow raising a dispute on a terminated agreement", async function () {
      await registry.connect(landlord).terminateAgreement(1);

      await expect(
        registry.connect(tenant).raiseDispute(1, "Too late")
      ).to.be.revertedWithCustomError(registry, "MustBeActive");
    });

    it("Should not allow a stranger to terminate an agreement", async function () {
      await expect(
        registry.connect(stranger).terminateAgreement(1)
      ).to.be.revertedWithCustomError(registry, "OnlyParty");
    });

  });

  // --------------------------------------------------------
  // CANCELLATION TESTS
  // --------------------------------------------------------
  describe("Cancellation", function () {

    beforeEach(async function () {
      const hash      = await makeHash("Cancellation Test Agreement");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );
    });

    it("Landlord should be able to cancel a pending agreement", async function () {
      await expect(registry.connect(landlord).cancelAgreement(1))
        .to.emit(registry, "StatusChanged");

      expect(await registry.getStatus(1)).to.equal(4); // 4 = Cancelled
    });

    it("Should not allow tenant to cancel", async function () {
      await expect(
        registry.connect(tenant).cancelAgreement(1)
      ).to.be.revertedWithCustomError(registry, "OnlyParty");
    });

    it("Should not allow cancelling an already active agreement", async function () {
      await registry.connect(landlord).signAgreement(1);
      await registry.connect(tenant).signAgreement(1);

      await expect(
        registry.connect(landlord).cancelAgreement(1)
      ).to.be.revertedWithCustomError(registry, "MustBePendingToCancel");
    });

  });

  // --------------------------------------------------------
  // GAS USAGE TESTS
  // --------------------------------------------------------
  describe("Gas usage", function () {

    it("Should report gas used for registerAgreement", async function () {
      const hash      = await makeHash("Gas Test Agreement");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      const tx = await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );
      const receipt = await tx.wait();
      console.log("      Gas used — registerAgreement:", receipt.gasUsed.toString());
    });

    it("Should report gas used for signAgreement", async function () {
      const hash      = await makeHash("Gas Sign Test");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );

      const tx = await registry.connect(landlord).signAgreement(1);
      const receipt = await tx.wait();
      console.log("      Gas used — signAgreement:", receipt.gasUsed.toString());
    });

    it("Should report gas used for verifyDocument", async function () {
      const hash      = await makeHash("Gas Verify Test");
      const startDate = (await now()) + 86400;
      const endDate   = (await now()) + 86400 * 365;

      await registry.connect(landlord).registerAgreement(
        hash, tenant.address, RENT, startDate, endDate, PROPERTY
      );

      const tx = await registry.connect(stranger).verifyDocument(hash);
      const receipt = await tx.wait();
      console.log("      Gas used — verifyDocument:", receipt.gasUsed.toString());
    });

  });

});
