"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { thaiYesterday, getBatchedLogs, getSwapSummary, formatSwap, formatPool, formatWallet } = require("./report.cjs");

test("report uses the previous Thailand calendar day", () => {
  const period = thaiYesterday(Date.parse("2026-07-20T02:00:00Z"));
  assert.equal(period.date, "2026-07-19");
  assert.equal(new Date(period.start * 1000).toISOString(), "2026-07-18T17:00:00.000Z");
  assert.equal(new Date(period.end * 1000).toISOString(), "2026-07-19T17:00:00.000Z");
});

test("swap logs include the start and exclude the end, preserving token units", async () => {
  const pad = (value) => BigInt(value).toString(16).padStart(64, "0");
  const token = "55d398326f99059ff775485246999027b3197955";
  const logs = [{ block: 3, topics: ["0x00", "0x00", `0x${token.padStart(64, "0")}`, "0x00"], data: `0x${pad(10)}${pad(10)}${pad(10000000000000000n)}${pad(1000000000000000000n)}` }];
  const rpc = async (method, params) => {
    if (method === "eth_chainId") return "0x38";
    if (method === "eth_blockNumber") return "0x9";
    if (method === "eth_getBlockByNumber") return { timestamp: `0x${(Number(BigInt(params[0])) * 10).toString(16)}` };
    if (method === "eth_getLogs") return logs.filter((log) => log.block >= Number(BigInt(params[0].fromBlock)) && log.block <= Number(BigInt(params[0].toBlock)));
    throw new Error("unexpected method");
  };
  const summary = await getSwapSummary(rpc, { start: 30, end: 40 });
  assert.equal(summary.count, 1);
  assert.match(formatSwap(summary), /0\.01 USDT/);
  assert.match(formatSwap(summary), /Quota value: 1\.0 USDT/);
  assert.equal((await getSwapSummary(rpc, { start: 40, end: 50 })).count, 0);
});

test("unavailable data is rejected instead of reported as zero", async () => {
  await assert.rejects(getSwapSummary(async () => { throw new Error("unavailable"); }, { start: 0, end: 1 }));
  assert.throws(() => formatPool({ dailyCapObz: 100 }));
  assert.throws(() => formatWallet({ address: "invalid", bnb: "0" }));
});

test("batched log requests cover the complete range and reject incomplete replies", async () => {
  const ranges = [];
  const batchRpc = async (calls) => calls[0].method === "eth_chainId" ? [{ id: 0, result: "0x38" }] : calls.map((call) => {
    ranges.push(call.params[0]);
    return { id: call.id, result: [] };
  }).reverse();
  assert.deepEqual(await getBatchedLogs(batchRpc, 5, 1106, 50), []);
  assert.equal(ranges.length, 23);
  assert.equal(ranges[0].fromBlock, "0x5");
  assert.equal(ranges[22].toBlock, "0x451");
  await assert.rejects(getBatchedLogs(async (calls) => calls[0].method === "eth_chainId" ? [{ id: 0, result: "0x38" }] : [], 5, 6), /incomplete/);
  await assert.rejects(getBatchedLogs(async (calls) => calls[0].method === "eth_chainId" ? [{ id: 0, result: "0x38" }] : calls.map(() => ({ id: calls[0].id, result: [] })), 5, 105, 50), /invalid/);
  await assert.rejects(getBatchedLogs(async () => [{ id: 0, result: "0x1" }], 5, 6), /wrong log chain/);
  await assert.rejects(getBatchedLogs(batchRpc, 5, 6, 0), /invalid log range/);
});