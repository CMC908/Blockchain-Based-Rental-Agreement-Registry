import hre from "hardhat";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

// ESM does not have __dirname so we recreate it
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  console.log("==============================================");
  console.log("  Deploying RentalAgreementRegistry...");
  console.log("==============================================");

  // Get the deployer account
  const [deployer] = await hre.ethers.getSigners();

  console.log("Deploying with account:", deployer.address);

  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", hre.ethers.formatEther(balance), "ETH");

  // Deploy the contract
  const Registry = await hre.ethers.getContractFactory("RentalAgreementRegistry");
  const registry = await Registry.deploy();
  await registry.waitForDeployment();

  const contractAddress = await registry.getAddress();

  console.log("----------------------------------------------");
  console.log("Contract deployed to:", contractAddress);
  console.log("----------------------------------------------");

  // Save the contract address and ABI so the frontend can use them
  saveContractInfo(contractAddress);

  console.log("Contract info saved to frontend/src/contracts/");
  console.log("==============================================");
  console.log("  Deployment complete!");
  console.log("==============================================");
}

function saveContractInfo(contractAddress) {
  // Read the compiled ABI from Hardhat artifacts
  const artifactPath = path.join(
    __dirname,
    "../artifacts/contracts/RentalAgreementRegistry.sol/RentalAgreementRegistry.json"
  );

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));

  // The object we will save for the frontend
  const contractInfo = {
    address: contractAddress,
    abi: artifact.abi,
  };

  // Make sure the output folder exists
  const outputDir = path.join(__dirname, "../frontend/src/contracts");
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Write the file
  const outputPath = path.join(outputDir, "RentalAgreementRegistry.json");
  fs.writeFileSync(outputPath, JSON.stringify(contractInfo, null, 2));
}

main().catch((error) => {
  console.error("Deployment failed:", error);
  process.exit(1);
});
