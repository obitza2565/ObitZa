# TWT oracle setup on BSC Mainnet

TWT is listed in the frontend, but TWT swaps remain unavailable until the deployed quota oracle has a usable TWT/USD price feed. Do not treat the frontend listing as on-chain approval.

Read-only checks on 2026-12-26 found:

- BSC chain ID: `56`.
- TWT: `0x4B0F1812e5Df2A09796481Ff14017e6005508003`, 18 decimals.
- OBZ quota oracle: `0x34C0ea401764CAc28E156350abD41BE1CBaB1058`.
- Oracle owner: `0x63aB85cB6e5A35c3b15439E92ac9a72F2c243DEa`.
- Oracle `feeds(TWT)` has a zero source and `quoteUsdt(TWT, 1e18)` reverts with `price unavailable`.
- The [Chainlink BSC feed directory](https://reference-data-directory.vercel.app/feeds-bsc-mainnet.json) listed TWT/BNB at `0x7E728dFA6bCa9023d9aBeE759fDF56BEAb8aC7aD`, with a 24-hour heartbeat. No direct TWT/USD feed was identified in that directory.

**Do not configure the TWT/BNB proxy directly as TWT/USD.** The current oracle treats each configured price as USD, so using a BNB-denominated answer would miscalculate the 10 USDT quota. An independently reviewed adapter that safely combines TWT/BNB and BNB/USD, or another independently verified compatible TWT/USD feed, is required first. The oracle's `maxAge` cannot exceed 86400 seconds; a 24-hour heartbeat leaves no margin and can result in stale prices or unavailable swaps. Review the price-source, heartbeat, deviation and quota risks before deploying or configuring any adapter. No adapter is supplied or approved by this change.

## Owner steps after feed review

1. Verify the proposed feed is on BSC Mainnet, returns TWT/USD (not TWT/BNB), and meets the oracle's `decimals()` and `latestRoundData()` interface. Review its source, ownership, round and timestamp validation, heartbeat, staleness limits, and security audit. Independently confirm the oracle and token addresses above.
2. With the owner wallet on BSC Mainnet, open the oracle's verified contract interface on BscScan. Under **Contract > Write Contract**, connect the wallet and select `setFeed(address token, address feed, uint32 maxAge)`.
3. Enter the TWT token address above, the independently verified TWT/USD feed or reviewed adapter address, and a reviewed `maxAge` in seconds greater than zero and at most `86400`. Confirm the transaction only after reviewing the values and gas cost. Never disclose a seed phrase or private key.
4. After confirmation, use **Read Contract** to check `feeds(TWT)` and `quoteUsdt(TWT, 1000000000000000000)`. Verify the value against independent market data and then simulate both directions through the live router before enabling actual trading. Liquidity and oracle availability can change; a displayed pair does not guarantee execution.

Until a compatible feed has been independently reviewed and configured, there is no safe `setFeed` transaction to run for TWT. This change does not submit transactions, deploy an adapter, change oracle settings, or access the owner wallet.