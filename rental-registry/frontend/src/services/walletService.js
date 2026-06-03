import { ethers } from "ethers";
import contractInfo from "../contracts/RentalAgreementRegistry.json";

/**
 * walletService.js
 * Student 2 — User Interaction & Wallet Integration
 *
 * This file handles:
 *   - Connecting and disconnecting MetaMask
 *   - Sending transactions to the smart contract
 *   - Reading data from the smart contract
 *   - Listening for blockchain events
 *
 * Usage in React (Student 4):
 *   import * as wallet from "../services/walletService";
 *   const account = await wallet.connectWallet();
 *   const id = await wallet.registerAgreement({ ... });
 */

// -------------------------------------------------------
// INTERNAL HELPERS
// -------------------------------------------------------

/**
 * Returns a read-only provider (no wallet needed).
 * Used for reading data without asking the user to connect.
 */
function getProvider() {
  if (!window.ethereum) {
    throw new Error("MetaMask is not installed. Please install it to use this app.");
  }
  return new ethers.BrowserProvider(window.ethereum);
}

/**
 * Returns a signer — the connected MetaMask account.
 * Required for any transaction that writes to the blockchain.
 */
async function getSigner() {
  const provider = getProvider();
  const signer = await provider.getSigner();
  return signer;
}

/**
 * Returns a contract instance.
 * @param {boolean} withSigner - true for write operations, false for reads
 */
async function getContract(withSigner = false) {
  if (withSigner) {
    const signer = await getSigner();
    return new ethers.Contract(contractInfo.address, contractInfo.abi, signer);
  } else {
    const provider = getProvider();
    return new ethers.Contract(contractInfo.address, contractInfo.abi, provider);
  }
}

// -------------------------------------------------------
// WALLET CONNECTION
// -------------------------------------------------------

/**
 * Connect the user's MetaMask wallet.
 * Opens the MetaMask popup and asks the user to approve.
 *
 * @returns {string} The connected wallet address
 */
export async function connectWallet() {
  if (!window.ethereum) {
    throw new Error("MetaMask is not installed.");
  }

  // Request account access — opens MetaMask popup
  const accounts = await window.ethereum.request({
    method: "eth_requestAccounts",
  });

  return accounts[0];
}

/**
 * Get the currently connected wallet address without prompting.
 * Returns null if no wallet is connected.
 *
 * @returns {string|null} The wallet address or null
 */
export async function getConnectedAccount() {
  if (!window.ethereum) return null;

  const accounts = await window.ethereum.request({
    method: "eth_accounts",
  });

  return accounts.length > 0 ? accounts[0] : null;
}

/**
 * Get the current network the wallet is connected to.
 *
 * @returns {object} { chainId, name }
 */
export async function getNetwork() {
  const provider = getProvider();
  const network = await provider.getNetwork();
  return {
    chainId: network.chainId.toString(),
    name: network.name,
  };
}

/**
 * Listen for account changes in MetaMask.
 * Call this once when the app loads.
 *
 * @param {function} callback - called with the new address when account changes
 */
export function onAccountChange(callback) {
  if (!window.ethereum) return;
  window.ethereum.on("accountsChanged", (accounts) => {
    callback(accounts[0] || null);
  });
}

/**
 * Listen for network changes in MetaMask.
 *
 * @param {function} callback - called with the new chainId
 */
export function onNetworkChange(callback) {
  if (!window.ethereum) return;
  window.ethereum.on("chainChanged", (chainId) => {
    callback(chainId);
  });
}

// -------------------------------------------------------
// WRITE FUNCTIONS (require MetaMask approval)
// -------------------------------------------------------

/**
 * Register a new rental agreement on the blockchain.
 *
 * @param {object} params
 * @param {string} params.documentHash   - keccak256 hash of the document (bytes32)
 * @param {string} params.tenantAddress  - Ethereum address of the tenant
 * @param {string} params.rentAmountEth  - Monthly rent as a string in ETH e.g. "0.5"
 * @param {number} params.startDate      - Unix timestamp for lease start
 * @param {number} params.endDate        - Unix timestamp for lease end
 * @param {string} params.propertyAddress - Human readable property address
 *
 * @returns {number} The new agreement ID
 */
export async function registerAgreement({
  documentHash,
  tenantAddress,
  rentAmountEth,
  startDate,
  endDate,
  propertyAddress,
}) {
  const contract = await getContract(true);

  // Convert ETH amount to wei for the contract
  const rentInWei = ethers.parseEther(rentAmountEth.toString());

  const tx = await contract.registerAgreement(
    documentHash,
    tenantAddress,
    rentInWei,
    startDate,
    endDate,
    propertyAddress
  );

  // Wait for the transaction to be mined
  const receipt = await tx.wait();

  // Pull the agreement ID from the emitted event
  const event = receipt.logs
    .map((log) => {
      try { return contract.interface.parseLog(log); } catch { return null; }
    })
    .find((e) => e && e.name === "AgreementRegistered");

  return event ? Number(event.args.id) : null;
}

/**
 * Sign an agreement on-chain.
 * The caller must be either the landlord or tenant of the agreement.
 *
 * @param {number} agreementId - The ID of the agreement to sign
 * @returns {object} Transaction receipt
 */
export async function signAgreement(agreementId) {
  const contract = await getContract(true);
  const tx = await contract.signAgreement(agreementId);
  return await tx.wait();
}

/**
 * Raise a dispute on an active agreement.
 *
 * @param {number} agreementId - The ID of the agreement
 * @param {string} reason      - Reason for the dispute
 * @returns {object} Transaction receipt
 */
export async function raiseDispute(agreementId, reason) {
  const contract = await getContract(true);
  const tx = await contract.raiseDispute(agreementId, reason);
  return await tx.wait();
}

/**
 * Terminate an active or disputed agreement.
 *
 * @param {number} agreementId - The ID of the agreement to terminate
 * @returns {object} Transaction receipt
 */
export async function terminateAgreement(agreementId) {
  const contract = await getContract(true);
  const tx = await contract.terminateAgreement(agreementId);
  return await tx.wait();
}

/**
 * Cancel a pending agreement (landlord only).
 *
 * @param {number} agreementId - The ID of the agreement to cancel
 * @returns {object} Transaction receipt
 */
export async function cancelAgreement(agreementId) {
  const contract = await getContract(true);
  const tx = await contract.cancelAgreement(agreementId);
  return await tx.wait();
}

/**
 * Verify a document and record the verification on-chain.
 * This creates a permanent on-chain record that verification happened.
 *
 * @param {string} documentHash - The keccak256 hash to verify
 * @returns {object} { isValid, agreementId, status }
 */
export async function verifyDocument(documentHash) {
  const contract = await getContract(true);
  const tx = await contract.verifyDocument(documentHash);
  const receipt = await tx.wait();

  // Read the result from the emitted event
  const event = receipt.logs
    .map((log) => {
      try { return contract.interface.parseLog(log); } catch { return null; }
    })
    .find((e) => e && e.name === "DocumentVerified");

  if (event) {
    return {
      isValid:     event.args.isValid,
      agreementId: Number(event.args.id),
      status:      null,
    };
  }

  return { isValid: false, agreementId: 0, status: null };
}

// -------------------------------------------------------
// READ FUNCTIONS (free — no transaction needed)
// -------------------------------------------------------

/**
 * Verify a document hash instantly without a transaction.
 * Use this for the frontend verification form.
 *
 * @param {string} documentHash - The keccak256 hash to check
 * @returns {object} { isValid, agreementId }
 */
export async function verifyDocumentFree(documentHash) {
  const contract = await getContract(false);
  const [isValid, agreementId] = await contract.verifyDocumentView(documentHash);
  return { isValid, agreementId: Number(agreementId) };
}

/**
 * Get full details of an agreement by its ID.
 *
 * @param {number} agreementId
 * @returns {object} Agreement details
 */
export async function getAgreement(agreementId) {
  const contract = await getContract(false);
  const a = await contract.getAgreement(agreementId);

  // Convert raw contract data into a friendly object
  return {
    id:              agreementId,
    documentHash:    a.documentHash,
    landlord:        a.landlord,
    tenant:          a.tenant,
    rentAmount:      ethers.formatEther(a.rentAmount), // convert wei to ETH
    startDate:       new Date(Number(a.startDate) * 1000).toLocaleDateString(),
    endDate:         new Date(Number(a.endDate) * 1000).toLocaleDateString(),
    registeredAt:    new Date(Number(a.registeredAt) * 1000).toLocaleString(),
    propertyAddress: a.propertyAddress,
    status:          getStatusLabel(Number(a.status)),
    landlordSigned:  a.landlordSigned,
    tenantSigned:    a.tenantSigned,
  };
}

/**
 * Get the current status of an agreement.
 *
 * @param {number} agreementId
 * @returns {string} Status label e.g. "Active"
 */
export async function getStatus(agreementId) {
  const contract = await getContract(false);
  const status = await contract.getStatus(agreementId);
  return getStatusLabel(Number(status));
}

/**
 * Get all agreement IDs for a landlord address.
 *
 * @param {string} address
 * @returns {number[]} Array of agreement IDs
 */
export async function getLandlordAgreements(address) {
  const contract = await getContract(false);
  const ids = await contract.getLandlordAgreements(address);
  return ids.map(Number);
}

/**
 * Get all agreement IDs for a tenant address.
 *
 * @param {string} address
 * @returns {number[]} Array of agreement IDs
 */
export async function getTenantAgreements(address) {
  const contract = await getContract(false);
  const ids = await contract.getTenantAgreements(address);
  return ids.map(Number);
}

/**
 * Get the total number of agreements registered.
 *
 * @returns {number}
 */
export async function getTotalAgreements() {
  const contract = await getContract(false);
  const total = await contract.totalAgreements();
  return Number(total);
}

// -------------------------------------------------------
// UTILITY FUNCTIONS
// -------------------------------------------------------

/**
 * Hash a file using keccak256 so it can be registered on-chain.
 * Call this before registerAgreement to get the documentHash.
 *
 * @param {File} file - A browser File object (e.g. from an <input type="file">)
 * @returns {string} The keccak256 hash as a hex string (bytes32)
 */
export async function hashFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      const bytes = new Uint8Array(e.target.result);
      const hash = ethers.keccak256(bytes);
      resolve(hash);
    };

    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Convert a date string like "2026-01-01" into a unix timestamp.
 * Use this when calling registerAgreement.
 *
 * @param {string} dateString - e.g. "2026-06-01"
 * @returns {number} Unix timestamp
 */
export function dateToTimestamp(dateString) {
  return Math.floor(new Date(dateString).getTime() / 1000);
}

/**
 * Convert a status number from the contract into a readable label.
 *
 * @param {number} statusCode
 * @returns {string}
 */
export function getStatusLabel(statusCode) {
  const labels = {
    0: "Pending",
    1: "Active",
    2: "Disputed",
    3: "Terminated",
    4: "Cancelled",
  };
  return labels[statusCode] ?? "Unknown";
}
