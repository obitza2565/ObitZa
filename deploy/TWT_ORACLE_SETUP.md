# TWT oracle on BSC Mainnet

On 2026-12-26 the owner configured TWT in the deployed quota oracle:

- Chain ID: `56`.
- TWT: `0x4B0F1812e5Df2A09796481Ff14017e6005508003`.
- Quota oracle: `0x34C0ea401764CAc28E156350abD41BE1CBaB1058`.
- Adapter: `0xa0A3cbfF56b96bE9F3bBDf56D2b7Acfe746092d3`.
- Deployment transaction: `0xa78b58bfd928170a42c4c417e09d1e3864a99559a3b56cf8bde5b58be58f999a`.
- `setFeed` transaction: `0x41c93334aa9b137245bc6af0c620ddc10179d9ead6bfa1002850c8e3e52f9aa5`.
- TWT/BNB feed: `0x7E728dFA6bCa9023d9aBeE759fDF56BEAb8aC7aD`, maximum age 86400 seconds.
- BNB/USD feed: `0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE`, maximum age 54 seconds.
- Oracle adapter maximum age: 86400 seconds.

The adapter combines the two answers into an eight-decimal TWT/USD price and checks both input rounds and timestamps. Its round identifier is synthetic and is intended for the quota oracle, not as a general historical Chainlink round interface. Do not configure the BNB-denominated TWT/BNB feed directly as a USD feed.

The TWT/BNB feed has a 24-hour heartbeat. An accepted price may therefore be almost 24 hours old, potentially mispricing the per-wallet quota during market moves; delayed updates can also make trades unavailable. The adapter does not protect against incorrect source prices or rapid market changes. The BNB/USD freshness check can also temporarily make trades unavailable. Liquidity and execution prices can change.

Local adapter tests passed, including a test against the locally available oracle source; a BSC fork test was not completed. The adapter has not received an independent security audit. These checks do not guarantee security. Before changing the configuration, review feed identity, heartbeat, deviation, quota exposure and operational monitoring; never disclose the owner key.

Read `feeds(TWT)` and `quoteUsdt(TWT, 1000000000000000000)` on the oracle to check the current configuration and price. Router quotes and actual swaps can still fail if data becomes stale or liquidity is unavailable.