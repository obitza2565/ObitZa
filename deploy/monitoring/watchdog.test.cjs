"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { runWatchdog, ALERT_COOLDOWN_MS, RESTART_COOLDOWN_MS } = require("./watchdog.cjs");

test("HTTP failure alerts without restarting a healthy service", async () => {
  const restarted = [];
  const alerts = [];
  const state = {};
  const options = {
    services: ["nginx"], endpoints: [{ name: "home" }], state, now: 1000,
    serviceStatus: async () => "active", restart: async (service) => restarted.push(service),
    checkHttp: async () => false, alert: async (message) => { alerts.push(message); return true; },
  };
  await runWatchdog(options);
  await runWatchdog({ ...options, now: 2000 });
  assert.deepEqual(restarted, []);
  assert.equal(alerts.length, 1);
  await runWatchdog({ ...options, now: 1000 + ALERT_COOLDOWN_MS });
  assert.equal(alerts.length, 2);
});

test("only inactive or failed services restart, with a separate retry cooldown", async () => {
  const restarted = [];
  const alerts = [];
  const options = {
    services: ["nginx", "obz-api", "obz-vmining"], endpoints: [], state: {}, now: 1000,
    serviceStatus: async (service) => ({ nginx: "failed", "obz-api": "unknown", "obz-vmining": "activating" })[service],
    restart: async (service) => restarted.push(service), checkHttp: async () => true,
    alert: async (message) => { alerts.push(message); return true; },
  };
  await runWatchdog(options);
  await runWatchdog({ ...options, now: 2000 });
  assert.deepEqual(restarted, ["nginx"]);
  assert.equal(alerts.length, 3);
  await runWatchdog({ ...options, now: 1000 + RESTART_COOLDOWN_MS });
  assert.deepEqual(restarted, ["nginx", "nginx"]);
});

test("a failed Telegram delivery does not suppress the next attempt", async () => {
  let attempts = 0;
  const options = {
    services: [], endpoints: [{ name: "trade" }], state: {}, now: 1000,
    serviceStatus: async () => "active", restart: async () => {}, checkHttp: async () => false,
    alert: async () => { attempts += 1; return false; },
  };
  await runWatchdog(options);
  await runWatchdog({ ...options, now: 2000 });
  assert.equal(attempts, 2);
});

test("restart cooldown is saved before the restart is attempted", async () => {
  const saved = [];
  await runWatchdog({
    services: ["nginx"], endpoints: [], state: {}, now: 1000,
    serviceStatus: async () => "failed",
    restart: async () => { assert.equal(saved[0].restarts.nginx, 1000); },
    checkHttp: async () => true, alert: async () => true,
    saveState: (state) => saved.push(structuredClone(state)),
  });
  assert.equal(saved.length, 2);
});