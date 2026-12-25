"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { runWatchdog } = require("./watchdog.cjs");
const { thaiYesterday, getBatchedLogs, getSwapSummary, formatSwap, formatPool, formatWallet } = require("./report.cjs");

const SERVICES = ["nginx", "obz-api", "obz-vmining"];
const ENDPOINTS = [
  { name: "Homepage", url: "https://obzexchange.com/", type: "html" },
  { name: "Swap", url: "https://obzexchange.com/swap.html", type: "html" },
  { name: "Trade", url: "https://obzexchange.com/trade.html", type: "html" },
  { name: "Backend API", url: "https://api.obzexchange.com/api/mining/network", type: "json" },
  { name: "Mining API", url: "https://api.obzexchange.com/api/vmining/pool", type: "pool" },
];
const MINING_BASE = "http://127.0.0.1:4100/api/vmining";
const RPC_URL = process.env.OBZ_MONITOR_RPC_URL || "https://bsc-rpc.publicnode.com";
const LOG_RPC_URL = process.env.OBZ_MONITOR_LOG_RPC_URL || RPC_URL;
const LOG_BLOCK_RANGE = Number(process.env.OBZ_MONITOR_LOG_BLOCK_RANGE || 2000);
const STATE_PATH = "/var/lib/obz-monitor/watchdog.json";

async function request(url, options = {}) {
  const timeout = AbortSignal.timeout(10000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetch(url, { ...options, redirect: "error", signal });
  if (!response.ok) throw new Error("request failed");
  return response;
}

async function getJson(url) {
  return (await request(url)).json();
}

async function rpc(method, params, signal) {
  const response = await request(RPC_URL, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal,
  });
  const data = await response.json();
  if (data.error || data.result === undefined || data.result === null) throw new Error("RPC unavailable");
  return data.result;
}

async function batchRpc(calls, signal) {
  const response = await request(LOG_RPC_URL, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(calls), signal,
  });
  return response.json();
}

function serviceStatus(service) {
  if (!SERVICES.includes(service)) throw new Error("unknown service");
  try {
    return execFileSync("systemctl", ["is-active", service], { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch (error) {
    const status = String(error.stdout || "").trim();
    return ["inactive", "failed", "activating", "deactivating"].includes(status) ? status : "unknown";
  }
}

function restart(service) {
  if (!SERVICES.includes(service)) throw new Error("unknown service");
  execFileSync("systemctl", ["restart", service], { timeout: 30000, stdio: "ignore" });
}

async function checkHttp(endpoint) {
  const response = await request(endpoint.url);
  if (endpoint.type === "html") return (await response.text()).includes("support-chat.js");
  const body = await response.json();
  if (endpoint.type === "pool") return typeof body.dailyCapObz === "number" && typeof body.remainingObz === "number";
  return !!body && typeof body === "object";
}

function telegramCredentials() {
  const requireMining = createRequire("/opt/obz_project/virtual-mining/package.json");
  const dotenv = requireMining("dotenv");
  const env = dotenv.parse(fs.readFileSync("/opt/obz_project/virtual-mining/.env"));
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("Telegram is not configured");
  return { token, chat };
}

async function sendTelegram(message) {
  try {
    const { token, chat } = telegramCredentials();
    const response = await request(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: message, disable_web_page_preview: true }),
    });
    return (await response.json()).ok === true;
  } catch {
    return false;
  }
}

function readState() {
  try {
    const state = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("invalid state");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error("monitor state unavailable");
  }
}

function writeState(state) {
  const temporary = `${STATE_PATH}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true, mode: 0o700 });
  fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(temporary, STATE_PATH);
}

async function watchdog() {
  const state = readState();
  let deliveryFailed = false;
  const problems = await runWatchdog({
    services: SERVICES, endpoints: ENDPOINTS, state, now: Date.now(), serviceStatus, restart, checkHttp, saveState: writeState,
    alert: async (message) => {
      const sent = await sendTelegram(`OBZ alert\n${message}`);
      if (!sent) deliveryFailed = true;
      return sent;
    },
  });
  writeState(state);
  console.log(`Watchdog: ${problems.length} issue(s); Telegram delivery ${deliveryFailed ? "failed" : "ok or not needed"}`);
  if (deliveryFailed) process.exitCode = 1;
}

async function dailyReport() {
  const period = thaiYesterday(Date.now());
  const chainTimeout = AbortSignal.timeout(180000);
  const health = SERVICES.map((service) => `${service}: ${serviceStatus(service)}`).join(", ");
  const disk = fs.statfsSync("/");
  const freeDisk = (Number(disk.bavail) * Number(disk.bsize) / 1024 ** 3).toFixed(1);
  const freeMemory = (os.freemem() / 1024 ** 3).toFixed(2);
  const results = await Promise.allSettled([
    getJson(`${MINING_BASE}/hot-wallet/balance`).then(formatWallet),
    getJson(`${MINING_BASE}/pool`).then(formatPool),
    getSwapSummary(
      (method, params) => rpc(method, params, chainTimeout), period,
      (start, end) => getBatchedLogs((calls) => batchRpc(calls, chainTimeout), start, end, LOG_BLOCK_RANGE)
    ).then(formatSwap),
    Promise.all(ENDPOINTS.map(async (endpoint) => `${endpoint.name}: ${await checkHttp(endpoint).catch(() => false) ? "OK" : "FAILED"}`)),
  ]);
  const value = (index, label) => results[index].status === "fulfilled" ? results[index].value : `${label}: unavailable`;
  return [
    `OBZ daily report | ${period.date} (Thailand previous day)`,
    `Services: ${health}`, `Free disk: ${freeDisk} GiB; free memory: ${freeMemory} GiB`,
    value(3, "HTTP checks").toString(), value(0, "Payout wallet"), value(1, "Mining quota"), value(2, "Swap V2"),
    "Fee figures are nominal and may differ from actual received amounts for transfer-tax tokens.",
  ].join("\n");
}

async function main() {
  if (process.argv[2] === "watchdog") return watchdog();
  if (process.argv[2] === "report" || process.argv[2] === "preview") {
    const message = await dailyReport();
    if (process.argv[2] === "preview") return console.log(message);
    if (!await sendTelegram(message)) throw new Error("Telegram report delivery failed");
    console.log("Daily report delivered to Telegram");
    return;
  }
  throw new Error("Expected watchdog, report, or preview");
}

main().catch(() => { console.error("Monitoring job failed; inspect configuration and connectivity without exposing credentials"); process.exitCode = 1; });