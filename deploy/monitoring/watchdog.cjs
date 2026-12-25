"use strict";

const ALERT_COOLDOWN_MS = 8 * 60 * 60 * 1000;
const RESTART_COOLDOWN_MS = 15 * 60 * 1000;

async function runWatchdog({ services, endpoints, state, now, serviceStatus, restart, checkHttp, alert, saveState = () => {} }) {
  state.alerts ||= {};
  state.restarts ||= {};
  const problems = [];

  for (const service of services) {
    let status;
    try {
      status = await serviceStatus(service);
    } catch {
      status = "unknown";
    }
    if (status === "active") continue;
    let detail = `Service ${service}: ${status}`;
    if ((status === "inactive" || status === "failed") &&
        (state.restarts[service] === undefined || now - state.restarts[service] >= RESTART_COOLDOWN_MS)) {
      state.restarts[service] = now;
      saveState(state);
      try {
        await restart(service);
        detail += "; restart requested";
      } catch {
        detail += "; restart failed";
      }
    }
    problems.push({ id: `service:${service}`, detail });
  }

  for (const endpoint of endpoints) {
    try {
      if (!await checkHttp(endpoint)) problems.push({ id: `http:${endpoint.name}`, detail: `HTTP check failed: ${endpoint.name}` });
    } catch {
      problems.push({ id: `http:${endpoint.name}`, detail: `HTTP check failed: ${endpoint.name}` });
    }
  }

  for (const problem of problems) {
    const last = state.alerts[problem.id];
    if (last !== undefined && now - last < ALERT_COOLDOWN_MS) continue;
    let sent = false;
    try {
      sent = await alert(problem.detail);
    } catch {}
    if (sent) {
      state.alerts[problem.id] = now;
      saveState(state);
    }
  }
  return problems;
}

module.exports = { runWatchdog, ALERT_COOLDOWN_MS, RESTART_COOLDOWN_MS };