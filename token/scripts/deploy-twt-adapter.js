const { ethers, network } = require('hardhat');

const ORACLE = '0x34C0ea401764CAc28E156350abD41BE1CBaB1058';
const OWNER = '0x63aB85cB6e5A35c3b15439E92ac9a72F2c243DEa';
const TWT = '0x4B0F1812e5Df2A09796481Ff14017e6005508003';
const TWT_BNB = '0x7E728dFA6bCa9023d9aBeE759fDF56BEAb8aC7aD';
const BNB_USD = '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE';
const TWT_MAX_AGE = 86400;
const BNB_MAX_AGE = 54;
const EXECUTE = process.env.TWT_DEPLOY_EXECUTE === '1';

async function main() {
  if (network.name !== 'bscMainnet' || (await ethers.provider.getNetwork()).chainId !== 56n) throw Error('Not BSC Mainnet');
  const [signer] = await ethers.getSigners();
  if (!signer || signer.address.toLowerCase() !== OWNER.toLowerCase()) throw Error('Unexpected signer');
  const oracle = new ethers.Contract(ORACLE, [
    'function owner() view returns (address)',
    'function feeds(address) view returns (address source,uint32 maxAge,uint8 tokenDecimals,uint8 feedDecimals)',
    'function setFeed(address,address,uint32)',
    'function quoteUsdt(address,uint256) view returns (uint256)',
  ], signer);
  if ((await oracle.owner()).toLowerCase() !== signer.address.toLowerCase()) throw Error('Signer is not oracle owner');
  if ((await oracle.feeds(TWT)).source !== ethers.ZeroAddress) throw Error('TWT already has a feed; inspect it before proceeding');
  const feedAbi = [
    'function description() view returns (string)',
    'function decimals() view returns (uint8)',
    'function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)',
  ];
  const block = await ethers.provider.getBlock('latest');
  for (const [address, description, decimals, maxAge] of [
    [TWT_BNB, 'TWT / BNB', 18, TWT_MAX_AGE],
    [BNB_USD, 'BNB / USD', 8, BNB_MAX_AGE],
  ]) {
    if (await ethers.provider.getCode(address) === '0x') throw Error(`Missing feed: ${address}`);
    const feed = new ethers.Contract(address, feedAbi, signer);
    const [actualDescription, actualDecimals, data] = await Promise.all([feed.description(), feed.decimals(), feed.latestRoundData()]);
    if (actualDescription !== description || actualDecimals !== BigInt(decimals)) throw Error(`Unexpected feed: ${address}`);
    if (data[0] === 0n || data[4] < data[0] || data[1] <= 0n || data[3] === 0n || data[3] > BigInt(block.timestamp) || BigInt(block.timestamp) - data[3] > BigInt(maxAge)) throw Error(`Invalid or stale feed: ${description}`);
    console.log(`${description}: age=${BigInt(block.timestamp) - data[3]}s, maxAge=${maxAge}s`);
  }
  const balance = await ethers.provider.getBalance(signer.address);
  const Factory = await ethers.getContractFactory('TwtUsdAdapter', signer);
  const args = [TWT_BNB, BNB_USD, TWT_MAX_AGE, BNB_MAX_AGE];
  const request = await Factory.getDeployTransaction(...args);
  const deployGas = await ethers.provider.estimateGas({ ...request, from: signer.address });
  const feeData = await ethers.provider.getFeeData();
  const fee = feeData.gasPrice || feeData.maxFeePerGas;
  if (!fee || balance < (deployGas + 250000n) * fee) throw Error('Insufficient BNB for estimated deployment and configuration gas');
  console.log(`Owner: ${signer.address}; balance: ${ethers.formatEther(balance)} BNB; deployment gas estimate: ${deployGas}`);
  if (!EXECUTE) return console.log('Preflight only; no transactions sent.');
  const adapter = await Factory.deploy(...args);
  console.log(`Deployment transaction: ${adapter.deploymentTransaction().hash}`);
  await adapter.waitForDeployment();
  const address = await adapter.getAddress();
  console.log(`Adapter: ${address}`);
  if (await adapter.twtMaxAge() !== BigInt(TWT_MAX_AGE) || await adapter.bnbMaxAge() !== BigInt(BNB_MAX_AGE)) throw Error('Unexpected deployed max ages');
  const price = await adapter.latestRoundData();
  console.log(`Adapter TWT/USD: ${ethers.formatUnits(price[1], 8)}; updatedAt=${price[3]}`);
  await oracle.setFeed.staticCall(TWT, address, TWT_MAX_AGE);
  const transaction = await oracle.setFeed(TWT, address, TWT_MAX_AGE);
  console.log(`setFeed transaction: ${transaction.hash}`);
  await transaction.wait(2);
  const configured = await oracle.feeds(TWT);
  if (configured.source.toLowerCase() !== address.toLowerCase() || configured.maxAge !== BigInt(TWT_MAX_AGE)) throw Error('Feed verification failed');
  console.log(`Configured quote for 1 TWT: ${ethers.formatEther(await oracle.quoteUsdt(TWT, ethers.parseEther('1')))} USDT`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });