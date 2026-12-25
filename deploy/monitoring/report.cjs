"use strict";

const ROUTER = "0x540eAF3D8DeD8E9B76EE5A605307dacC903E134b";
const SWAP_TOPIC = "0x4872f2d906673aaa9b0a313a64d9ac2b382c4b7428e170bf7d85223bc51ddbc5";
const TOKENS = {
  "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c": "BNB/WBNB",
  "0x55d398326f99059ff775485246999027b3197955": "USDT",
  "0x5e1834c8d1b50f0b9e13712cd9ed1d90892a9bf7": "OBZ",
};

function thaiYesterday(now) {
  const day = 86400;
  const offset = 7 * 3600;
  const end = Math.floor((Math.floor(now / 1000) + offset) / day) * day - offset;
  return { start: end - day, end, date: new Date((end - day + offset) * 1000).toISOString().slice(0, 10) };
}

function formatUnits(value, decimals = 18) {
  const digits = value.toString().padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals).replace(/0+$/, "") || "0"}`;
}

async function firstBlockAtOrAfter(rpc, timestamp, latest) {
  let low = 0;
  let high = latest + 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const block = await rpc("eth_getBlockByNumber", [`0x${middle.toString(16)}`, false]);
    if (!block || typeof block.timestamp !== "string") throw new Error("block unavailable");
    if (Number(BigInt(block.timestamp)) < timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
}

async function getBatchedLogs(batchRpc, start, end, blockRange = 2000) {
  if (!Number.isInteger(blockRange) || blockRange < 1 || blockRange > 10000) throw new Error("invalid log range");
  const chain = await batchRpc([{ jsonrpc: "2.0", id: 0, method: "eth_chainId", params: [] }]);
  if (!Array.isArray(chain) || chain.length !== 1 || chain[0].id !== 0 || chain[0].result !== "0x38") throw new Error("wrong log chain");
  const logs = [];
  let nextId = 1;
  for (let from = start; from < end;) {
    const calls = [];
    for (let index = 0; index < 20 && from < end; index++) {
      const to = Math.min(end - 1, from + blockRange - 1);
      calls.push({ jsonrpc: "2.0", id: nextId++, method: "eth_getLogs", params: [{
        address: ROUTER, topics: [SWAP_TOPIC], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`,
      }] });
      from = to + 1;
    }
    const response = await batchRpc(calls);
    if (!Array.isArray(response) || response.length !== calls.length) throw new Error("incomplete log batch");
    const expected = new Set(calls.map((call) => call.id));
    for (const result of response) {
      if (!result || !expected.delete(result.id) || result.error || !Array.isArray(result.result)) throw new Error("invalid log batch");
      logs.push(...result.result);
    }
    if (expected.size) throw new Error("incomplete log batch");
  }
  return logs;
}

async function getSwapSummary(rpc, period, getLogs) {
  if (await rpc("eth_chainId", []) !== "0x38") throw new Error("wrong chain");
  const latest = Number(BigInt(await rpc("eth_blockNumber", [])));
  const latestBlock = await rpc("eth_getBlockByNumber", [`0x${latest.toString(16)}`, false]);
  if (!latestBlock || Number(BigInt(latestBlock.timestamp)) < period.end) throw new Error("chain not caught up");
  const start = await firstBlockAtOrAfter(rpc, period.start, latest);
  const end = await firstBlockAtOrAfter(rpc, period.end, latest);
  if (end < start || end - start > 250000) throw new Error("unexpected block range");
  let logs;
  if (getLogs) {
    logs = await getLogs(start, end);
  } else {
    logs = [];
    for (let from = start; from < end; from += 2000) {
      const to = Math.min(end - 1, from + 1999);
      const batch = await rpc("eth_getLogs", [{ address: ROUTER, topics: [SWAP_TOPIC], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }]);
      if (!Array.isArray(batch)) throw new Error("invalid logs");
      logs.push(...batch);
    }
  }
  if (!Array.isArray(logs)) throw new Error("invalid logs");
  let quota = 0n;
  const fees = {};
  for (const log of logs) {
    if (log.removed || !Array.isArray(log.topics) || log.topics.length !== 4 ||
        !/^0x[0-9a-f]{256}$/i.test(log.data) || !/^0x[0-9a-f]{64}$/i.test(log.topics[2])) {
      throw new Error("invalid swap log");
    }
    const token = `0x${log.topics[2].slice(-40).toLowerCase()}`;
    const fee = BigInt(`0x${log.data.slice(130, 194)}`);
    quota += BigInt(`0x${log.data.slice(194, 258)}`);
    fees[token] = (fees[token] || 0n) + fee;
  }
  return { count: logs.length, quota, fees };
}

function formatSwap(summary) {
  const fees = Object.entries(summary.fees).map(([token, amount]) =>
    TOKENS[token] ? `${formatUnits(amount)} ${TOKENS[token]}` : `${amount} base units (${token})`);
  return `Swap V2: ${summary.count} transactions\nQuota value: ${formatUnits(summary.quota)} USDT (quota accounting; 1 OBZ = 1 USDT)\nNominal 1% input fees: ${fees.length ? fees.join(", ") : "none"}`;
}

function formatPool(pool) {
  const fields = [pool.dailyCapObz, pool.totalMinedTodayObz, pool.remainingObz];
  if (fields.some((value) => typeof value !== "number" || !Number.isFinite(value)) || typeof pool.dateKey !== "string") {
    throw new Error("invalid pool status");
  }
  return `Mining quota (${pool.dateKey}): ${pool.totalMinedTodayObz.toFixed(4)} / ${pool.dailyCapObz} OBZ; remaining ${pool.remainingObz.toFixed(4)} OBZ`;
}

function formatWallet(wallet) {
  if (!/^0x[0-9a-f]{40}$/i.test(wallet.address) || !/^\d+(\.\d+)?$/.test(wallet.bnb)) throw new Error("invalid wallet status");
  return `Payout wallet: ${wallet.address}\nGas balance: ${wallet.bnb} BNB`;
}

module.exports = { thaiYesterday, formatUnits, firstBlockAtOrAfter, getBatchedLogs, getSwapSummary, formatSwap, formatPool, formatWallet };