# Privacy-coin routes: the study behind benches 320 and 321

Every route that can buy or sell Monero (XMR) or Zcash (ZEC), checked one by
one on **2026-12-24** between 00:50 and 02:30 UTC, before any probe was
written. Read-only throughout: quotes, order books, offer lists, status
endpoints, address-validation endpoints and public explorers. No wallet was
funded, nothing was signed, no order, shift or deposit address was created.
Where an API creates an order or a deposit address when quoted, it was not
called unless it offered a dry mode.

Each fact below comes from a response recorded that day (the harness's
`testdata/` holds the ones the code relies on, byte for byte, with their
request, time and status) or from a page opened that day. A point no
response or page proved is written **unverified**.

Verdicts:

- **probed**: automatable read-only and in `harnesses/privacy-rails`.
- **by hand**: real, but not automatable without breaking a rule (terms of
  service, a key we do not hold, HTML only, no machine-readable book).
- **dropped**: does not carry the asset, is defunct, or would be counted twice.

Four states are never merged, here or in the metrics: an **outage** (no
answer, DNS, TLS, timeout, 5xx), a **refusal** (the route answered no, with a
reason), **not listed / pool absent** (the route does not carry the pair),
and a **real zero**.

Columns, in order: name · type · direction · source assets · custody ·
account required · EEA availability · endpoint · key required · rate limit ·
min / max · fees in the quote · announced time · status 2026-12-24 · source ·
verdict.

## No account: atomic swaps and P2P

| Route | Type | Dir. | From | Custody | Account | EEA | Endpoint | Key | Rate limit | Min / max | Fees in quote | Announced | Status 2026-12-24 | Source | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| eigenwallet (ex-UnstoppableSwap) | BTC→XMR atomic swap, independent makers | buy | BTC | non-custodial | no | no geo gate found | `GET api.unstoppableswap.net/api/list` | no | unverified | per maker, sats: e.g. 300,000 to 77,655,360 | maker price all-in; protocol takes nothing | ~40 min, refund after a 30-block timelock (site) | 5 mainnet makers (9 then 7 in Oct.); price +2.1 % to +3.3 % over mid | the list itself; eigenwallet.org | **probed** (buy only: the protocol swaps BTC into XMR, not back) |
| BasicSwap | adaptor-signature atomic swaps | buy, sell | BTC (also LTC, ETH, BCH...) | non-custodial | no ("No signup, email, or identity check") | no geo gate | `GET orderbook.basicswapdex.com/orderbook.json` | no | unverified | per offer, `min_bid_amount` to `amount_from` | 0 % protocol fee; each side pays its own lock and redeem tx | not announced | 37 live XMR→BTC offers, 15 BTC→XMR; **no ZEC** in its coin list or source | the book; basicswap source | **probed**. `addr_from` is per offer, not per maker (166 addresses for 174 offers), so offers are never reported as makers |
| RetoSwap (Haveno) | P2P, 2-of-3 multisig with arbitrator | buy, sell | BTC, other crypto, fiat | non-custodial escrow | no | no geo gate | `GET haveno.markets/api/v1/depth/BTC_XMR?level=2` (third-party aggregator, "Data from: Retoswap") | no | unverified | per offer | taker 0.8 % crypto (2 % fiat), maker 0.1 %; refundable 15 % deposit | not announced | **27 BTC/XMR offers** (18 bids, 9 asks), newest 00:45 UTC; 0 trades in 24 h, last 2026-12-18. The 2026-12-21 "no offers" reading likely used the `XMR_BTC` key, which answers 404 | haveno.markets `/networks`, `/depth` | **probed**, with one inferred point: the aggregator does not say which side a bid is. Read base/quote (base BTC), the book is uncrossed and consistent with the Kraken mid; a crossed book is never priced. Incidents: trading suspended 2026-06-17 after a protocol attack; a 2026-05-21 exploit (~$2.7M) is reported by a secondary source only |
| Haveno, other networks | same software | | | | | | haveno.markets `/networks` lists only `reto` | | | | | | none public | haveno.exchange ("We do not endorse any networks") | **dropped** |
| Bisq 1 | P2P, 2-of-2 multisig | buy, sell | BTC | non-custodial | no | no geo gate | `bisq.markets/api/offers?market=xmr_btc` | no | | | | | **outage**: bisq.markets DNSSEC delegation broken on every resolver; mempool.space mirror gone. Trading itself live (v1.10.13, 2026-12-09) | bisq.network post-mortem 2026-05-16 (11.59 BTC, 10 users, altcoin trades; cap 0.125 BTC per trade) | **by hand** until a public book answers |
| Bisq 2 | P2P | | | | | | | | | | | | no XMR or ZEC market | bisq.network | **dropped** |
| OpenMonero | LocalMonero-style board, XMR vs fiat | buy, sell | fiat | escrow | account | | HTML only | | | | | | live, exploit banners whose status is unverified | openmonero.co | **by hand** |
| Serai | cross-chain DEX with XMR | | | | | | | | | | | | not on mainnet ("once we're live!"), no release | serai.exchange | **dropped** |
| AthanorLabs ETH-XMR, Farcaster | atomic swaps | | | | | | | | | | | | archived (2023) / dormant (2024-08) | GitHub | **dropped** |
| Zwap | ZEC vs ETH/USDC | | | | | | no API | | | max $100 | | | app timed out | | **dropped** |

## No account: instant exchanges and aggregators

| Route | Type | Dir. | From | Custody | Account | EEA | Endpoint | Key | Rate limit | Min / max | Fees in quote | Announced | Status 2026-12-24 | Source | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BitcoinVN | instant exchange, own desk | buy, sell | BTC, USDT, ETH | custodial during the swap | no (guest) | no EEA restriction found (excluded: US, Iran, Cuba, North Korea) | `POST bitcoinvn.io/api/quotes` (non-binding quote object, 15-min expiry, `accepted:false`, **no deposit address**, "Quotes do not move funds"); `GET /api/addresses/validate` | no | `X-RateLimit-*` headers, numbers unverified | XMR→BTC 0.01327 to 267.35 XMR; BTC→ZEC 0.00010618 to 2.1236 BTC | yes, `settleAmount` net of fees | `predictedSettleWaitTime` returned, **unit unverified**, so not published | live; **separate `zecshielded` method**; accepted the harness's Orchard-only UA | bitcoinvn.io/llms.txt, /api/info, KYC/AML policy, ToS | **probed**, the only no-account route that accepts an Orchard-only address |
| ChangeNOW | instant exchange | buy, sell | BTC, ETH, USDT... | custodial during the swap | no outside the EU; **EU residents: mandatory KYC** (ToS 3.2, updated 2026-09-17) | KYC required | `GET api.changenow.io/v1/exchange-amount/{amt}/{pair}` (legacy, keyless, undocumented as public); `/v1/min-amount`; `/v2/validate/address` | no on v1; v2 and fixed rate need one | unverified | e.g. XMR→BTC min 0.0182 XMR; max `null` | yes (estimate) | `transactionSpeedForecast` "1-15" minutes, upper end published | live; estimates below its own minimum, so the harness enforces the minimum; **rejects Orchard-only and u1 addresses** | changenow.io terms, API terms | **probed**; re-check the legacy endpoint's status before production. Incident 2026-10-15: emails and transaction details exposed, funds not at risk (en.cryptonomist.ch/2026/10/16) |
| Exolix | instant exchange | buy, sell | BTC, USDT... | custodial during the swap | no | no named EU list | `GET exolix.com/api/v2/rate` | no | unverified | e.g. BTC→XMR min 0.00104 BTC, max 10 BTC | yes (`toAmount`) | not announced | XMR live; **ZEC not listed** (422 "Such exchange pair is not available"); below minimum answers 200 with toAmount 0 (a refusal, not a zero) | exolix.com/developers, terms, aml-kyc | **probed**. Incident 2026-05-28: partners' swap history could be dumped (researcher disclosure) |
| Wagyu | swap router + XMR⇄HXMR bridge | buy, sell | BTC, USDT/USDC on EVM, SOL, TRX | custodial during the swap | no | not restricted (excluded: Cuba, Iran, North Korea...) | `POST api.wagyu.xyz/v2/swaps/quote` (does not create an order; `POST /v2/swaps` does) | no (OpenAPI security `[{}]`) | 60 quotes / min | `minDepositUsd` XMR $15, BTC $40; quotes under it are priced, not refused, so the harness enforces it | yes; 2 % platform fee buying XMR, itemised | `delivery.windowsSeconds` is an optional privacy delay, **not an estimate**: nothing published | XMR live; **ZEC closed 2026-11-21, retired 2026-12-12** | api.wagyu.xyz/v2/openapi.json, docs.wagyu.xyz/changelog | **probed** (XMR). Incident 2026-11-20: XMR1 deployer key stolen, ~$13M of XMR1 sold, native XMR unaffected (theblock.co, 2026-11-20); resumed 2026-11-24 (kucoin.com/news/flash) |
| Trocador | aggregator | | | | | **EEA excluded** by its terms | `new_rate` creates a `trade_id` | yes | | | | | ToS bans "any robot, spider..." | noscript.trocador.app/termsofuse | **dropped**. Behind it: ChangeNOW, Exolix, FixedFloat, Godex, StealthEX, SimpleSwap, LetsExchange, BitcoinVN, WizardSwap, so it would double-count them anyway |
| Changelly | instant exchange | | | | | Austria and Germany excluded | API v2 `getExchangeAmount` | **yes** (key + signature), no keyless rate found | | | | | ToS anti-scraper; "untraceable cryptocurrencies" flagged higher risk | changelly.com terms, aml-kyc | **by hand** |
| FixedFloat (ff.io) | instant exchange | | | | | | keyless `ff.io/rates/float.xml` | no for the feed | | BTC→ZEC min 0.00087 BTC | | | XMR inactive, ZEC listed | ff.io/api-terms (no commercial use), ToS (no parsers) | **by hand** |
| Godex | instant exchange | | | | | | `POST api.godex.io/api/v1/info` | no | | ZEC min 0.3 | | | live; below minimum answers 200 with amount "0"; ZEC transparent only | godex.io terms ("robot, spider... trading bots" banned) | **by hand** |
| SideShift | instant exchange | | | | | | `GET /v2/pair` | | | | | | XMR and ZEC **not listed** | sideshift.ai | **dropped** |
| StealthEX, SimpleSwap, LetsExchange | instant exchanges | | | | | **EEA / EU excluded** by their terms | | | | | | | | their terms | **dropped** |
| GhostSwap | instant exchange | | | | | AT, DE, NL excluded | | | | | | | cannot pay u1 or zs | ghostswap.io terms | **dropped** |
| Swapzone, Houdini Swap | aggregators | | | | | | | **yes** | | | | | "personal and non-commercial use" / anti-bot | their terms | **by hand** |
| Intercambio | aggregator | | | | | | `GET intercambio.app/api/get_rate` | no | | | rate only, no amount | | aggregates services already listed | intercambio.app/llms.txt | **by hand**, cross-check only |
| Nanswap, WizardSwap | instant exchanges | | | | | | | | | | | | ChangeNOW underneath / estimate returns `false`, ZEC transparent only | | **dropped** / **by hand** |
| eXch, MajesticBank | instant exchanges | | | | | | | | | | | | **outage**: eXch defunct since 2025-05 (EUR 34M seized); MajesticBank 503 | theblock.co 2025-05-09 | **dropped** |

## No account: cross-chain protocols

| Route | Type | Dir. | From | Custody | Account | EEA | Endpoint | Key | Rate limit | Min / max | Fees in quote | Announced | Status 2026-12-24 | Source | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| THORChain, ZEC | AMM, TSS vaults | buy, sell | USDC on Ethereum (BTC trading halted) | non-custodial protocol | no | permissionless | `GET gateway.liquify.com/chain/thorchain_api/thorchain/quote/swap` (the only public THORNode that answered: ninerealms does not resolve, thorchain.liquify.com times out, thorswap is behind Cloudflare) | no | 50,000 / day / IP | dust threshold | yes: outbound, liquidity, slippage; affiliate 0. Not the user's own inbound tx | `total_swap_seconds` (30 s to 930 s) | ZEC pool Available, ~$224.5k depth; BTC.BTC refused "trading is halted" | thornode `/pools`, `/mimir`, `common/address.go` | **probed**. Pays transparent only: `IsValidZECAddress` accepts t1, t3, tex1; the Orchard-only UA is refused at quote time. Selling uses a TEX deposit (transparent inputs only, ZIP 320). The 50 latest ZEC swaps all paid t1 addresses |
| THORChain, XMR | | | | | | | `/thorchain/mimir`, `/network`, `/vaults/asgard`, `/inbound_addresses`, `/pools` | no | | | | | **not open**. Vault vote passed (`ENABLEMONOVAULTKEYGEN=1`, 68 of 93 active nodes, two thirds crossed 2026-12-18 15:56 UTC). Churn halted (`HALTCHURNING=1`, last churn 2026-12-16). No vault includes XMR, `xmr_active_vault_ready=false`. `HALTXMRCHAIN=1`, `HALTSCANNERXMR=1`. No XMR inbound address. Pool XMR.XMR does not exist | the endpoints | **probed as a status**, six steps, no price until the pool is open |
| Maya Protocol | AMM, TSS | buy, sell | BTC, ADA (others halted) | non-custodial | no | | `GET mayanode.mayachain.info/mayachain/quote/swap` | no | unverified | | as THORChain | | **ZEC trading halted** (`HALTZECTRADING=1`), DASH suspended, no XMR pool. Refusals come as HTTP 200 with an `error` field. Its address code claims unified support, yet it **refused the Orchard-only UA** and accepted the UA carrying a transparent receiver | mayanode `/inbound_addresses`, `/mimir`, gitlab mayanode `common/address.go` | **probed** (measures the halt and the day it lifts) |
| NEAR Intents (1Click) | intents + solvers, Omni ZEC bridge | buy, sell | 235 tokens; tested USDC on Ethereum | custodial during the swap (bridge MPC + solvers) | no for quotes | restricted list (21 countries) | `POST 1click.chaindefuser.com/v0/quote` with `dry:true` (HTTP 201, no `depositAddress`) | no; without a partner key **+0.25 % per quote** (docs; not itemised in the response) | 1,200 / 60 s unauthenticated (headers) | | yes, all-in `amountOut` | `timeEstimate` 160 s buying, 464 s selling | ZEC native listed, **no XMR**. Malformed u1 refused, t1 and tex1 accepted; Orchard-only UA **not tested yet** | docs, ToS (updated 2026-12-09) | **probed**: ToS 4.1(b) restricts benchmarking; OpenChainBench is authorized (confirmed by the maintainer 2026-12-24). `ENABLE_ONECLICK=0` turns it off. **Visibility**: the bridge contract `zcash-connector.bridge.near` hard-codes an all-zero outgoing viewing key, `pub const BRIDGE_OVK: [u8; 32] = [0u8; 32];` (Near-One bridge source; the repository config matches the on-chain `get_config`, the deployed build was not rebuilt to prove byte identity): anyone can decrypt recipient, amount and memo of a shielded payout. Incident 2026-10-01: ~$3.8M Omni exploit, services halted, full compensation pledged (theblock.co, 2026-10-01; reports disagree on recovery) |
| NEAR Intents explorer | swap history | | | | | | `GET explorer.near-intents.org/api/v0/transactions` | **yes** (partner JWT; 400 `MISSING_TOKEN` without) | 1 req / 5 s | | | | | docs | **by hand** until a key exists: delivery rate, refunds, delay and real cost are unverified |
| Chainflip | AMM | | | | | | `cf_supported_assets` | | | | | | 21 assets, **no ZEC, no XMR** (two controls quote) | mainnet RPC | **dropped** |
| SwapKit, THORSwap, LI.FI | front-ends | | | | | | | | | | | | route through THORChain, Maya, Chainflip | | **dropped** (double count) |

## Account: centralised exchanges (order books)

Taker fee at the base tier and the withdrawal fee of the asset, each read from
the page or public API named. A buy is priced all-in: walk the book, add the
taker fee, add the withdrawal fee (the coins have to leave the venue). A sale
ends on a counter-asset balance on the account, the same end state for the
whole cohort. Depth within 1 % of mid is from that day's snapshot.

| Route | Asset | EEA | Book endpoint | Taker (source) | Withdrawal (source) | Shielded ZEC withdrawal | ±1 % depth bid / ask (USD) | Status | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Kraken | XMR | **no**: delisted for EEA clients since 2024-10-31 (support page updated 2026-12-11); also Canada | `Depth?pair=XMRUSD&count=500` | 0.80 % (kraken.com/pro/fees) | 0.0027 XMR (support article, updated 2026-12-02) | | 151k / 291k | live | **probed** |
| Kraken | ZEC | EUR pair listed | `Depth?pair=ZECUSD&count=500` (the "too short" book of 2026-12-21 came from the default count=100) | 0.80 % | 0.001 ZEC | **no** ("zs ou zc: non pris en charge", support 360001474826, 2026-12-15) | 1.25M / 1.16M | live | **probed** |
| Bitfinex | XMR, ZEC | unverified | `/v2/book/t{XMR,ZEC}USD/P0?len=250` | 0 % (bitfinex.com/fees; a real zero) | 0.0001 XMR, 0.003 ZEC (`pub:map:currency:tx:fee`) | unverified | XMR 73k / 109k; ZEC 23k / 12k | live | **probed** |
| WhiteBIT | XMR, ZEC | unverified | `/api/v4/public/orderbook/{XMR,ZEC}_USDT?limit=100` | 0.1 % (markets API) | 0.0014 XMR + 0.1 % flex (added as 0.1 % of the amount withdrawn, the reading of its fee API; basis not confirmed elsewhere), 0.00066 ZEC | unverified | XMR 29k / 90k; ZEC 2.5M / 0.77M | live | **probed** |
| HitBTC | XMR, ZEC | unverified | `/api/3/public/orderbook/{XMR,ZEC}USDT?depth=0` | 0.25 % (`take_rate`) | 0.02652 XMR, 0.01411 ZEC (`payout_fee`) | **no** (address regex `^t[13]`) | XMR 98k / 52k | live, thin volume | **probed** |
| Binance | ZEC | unverified | `/api/v3/depth?symbol=ZECUSDT&limit=5000` | 0.10 % (fee schedule, VIP 0) | 0.0005 ZEC (public bapi) | unverified; **shielded deposits not credited** | 2.8M / 2.2M | live; XMR pairs `BREAK`, network disabled | **probed** (ZEC) |
| Bitget | ZEC | unverified | `/api/v2/spot/market/orderbook?limit=150` | 0.2 % (API) | 0.0005 ZEC (API) | unverified | 2.3M / 1.3M | live; no XMR | **probed** (ZEC) |
| Gemini | ZEC | unverified | `/v1/book/zecusd?limit_bids=0&limit_asks=0` | 1.20 % at $0 tier (api fee schedule) | **unpublished** | **yes**, Orchard / unified; shielded deposits since 2026-11-24 (Gemini blog) | 236k / 158k | live; no XMR | **probed**; buys flagged fees-incomplete, so not ranked |
| HTX | XMR, ZEC | unverified | `/market/depth?type=step0` (150 levels) | 0.20 % by third parties only, official page empty | 0.002 XMR, 0.001 ZEC (API) | unverified | XMR 80k / 217k | live | **by hand** until the taker fee is sourced |
| Poloniex | XMR, ZEC | unverified | `/markets/{XMR,ZEC}_USDT/orderBook` | fees page 404 | 0.0001 XMR; ZEC 0 per API (to check by hand) | unverified | XMR bid side nearly empty | live | **by hand** |
| Coinbase | ZEC | | level2 book | unverified (help page 403) | unverified | **no** (transparent only) | 2.6M / 1.2M | live; no XMR | **by hand** |
| OKX, Gate, MEXC, KuCoin, Bitvavo, Bitstamp | ZEC | Bitvavo and Bitstamp: EEA-licensed venues list ZEC (EUR) | public books | at least one fee unverified each; Bitstamp ZEC has market orders disabled | | unverified (KuCoin: transparent only) | KuCoin barely reaches −1.15 % | live | **by hand** |
| Nonkyc.io | XMR, ZEC | unverified | public book | unverified | 0.0027 XMR, 0.001 ZEC | | under $1.5k per side | live | **by hand**: book too thin |
| KuCoin, MEXC | XMR | | | | | | | **delisted**: KuCoin trading stopped 2026-11-30, withdrawals until 2026-12-31 08:00 UTC; MEXC spot ended 13 to 17 Nov 2026 (sources conflict) | **dropped** |
| Binance, Gemini, Coinbase, OKX, Bybit, Gate, Bitget, Bitstamp, Bitpanda, Bitvavo, Crypto.com | XMR | | | | | | | not listed or suspended | **dropped** |
| CoinEx, TradeOgre, Xeggex | both | | | | | | | **defunct**: CoinEx shut down (withdrawals closed 2026-12-22), TradeOgre seized (RCMP, 2025-09), Xeggex books empty | **dropped** |

No EEA-regulated venue in this sample lists XMR. ZEC is live on EEA venues
(Bitvavo, Bitstamp, Bitpanda, OKX, Kraken EUR pairs); no primary source of a
MiCA-driven ZEC delisting was found.

## Wallets with a built-in swap

Each wraps a route above; none is counted on its own.

| Wallet | Route behind it | Shielded ZEC delivery | Verdict |
|---|---|---|---|
| Zodl (formerly Zashi) | buys through NEAR Intents 1Click, sells through SwapKit / Maya | yes via 1Click | **dropped** (double count) |
| Cake Wallet | Trocador (`minKycrating: c`), ChangeNOW, Chainflip, SwapKit... | per provider | **dropped** |
| Edge | SideShift, others | SideShift `shielded` network documented | **dropped** |
| Exodus (XO Swap) | partner exchanges | no XMR since 2025-08-18; ZEC transparent | **dropped** |
| Unstoppable Wallet (USwap) | aggregator, API key required; keys only found hard-coded in its source | | **dropped** (no permission to use them) |
| YWallet, Zingo | StealthEX / other wrappers | | **dropped** |
| Feather, Monero GUI | no built-in swap | | n/a |

## Wrapped tokens (a separate "bridge" line, never a best route)

Holding a wrapped token is a claim on its issuer, not the privacy asset.
Measured as the gap between the wrapped mid and the native reference.

| Token | Venue | Issuer, custody | Gap 2026-12-24 ~01:00 UTC | Verdict |
|---|---|---|---|---|
| HXMR | Hyperliquid spot | Wagyu, 2-of-3 multisig, unnamed signers; 2 % withdrawal fee | +310 bps (book 386.50 / 388.71) | **probed** (gap) |
| XMR2 | Hyperliquid | Beluga, unverified | +57 bps | **probed** (gap) |
| XMRN | Hyperliquid | noiho.xyz, unverified, thin | −25 bps | **probed** (gap) |
| UZEC | Hyperliquid | Unit (Hyperunit) guardians; **transparent ZEC only** | +6 bps | **probed** (gap) |
| Omni ZEC | Solana | NEAR Omni bridge | −3 bps, $4.1M liquidity | **by hand** |
| wXMR | Solana | wxmr.io | +38 bps | **by hand** |
| cbZEC | Base | Coinbase | +19 bps | **by hand** |
| WXMR | Ethereum | BTSE | −179 bps | **by hand** |
| XMR1, ZEC1, BZEC, zenZEC | | | dead or no liquidity (XMR1: the 2026-11-20 key theft) | **dropped** |

## What "100 % shielded" means here, and why the first version was wrong

A unified address can carry a transparent receiver next to its shielded ones,
so a route that "accepts" a `u1...` may simply pay the transparent part. The
first version of this bench published "accepted" on exactly that.

1. **Destination**: a unified address with **one Orchard receiver and nothing
   else**, generated offline for this bench from a fresh seed (librustzcash
   `zcash_keys` 0.18.1). At startup the harness decodes it fully (bech32m,
   F4Jumble inverted, padding, typecode items; ZIP-316) and stops every Zcash
   delivery probe if it is not exactly that. The decoder is tested against
   the 60 official ZIP-316 vectors.
2. **Ironwood** (NU6.3, ZIP 258, activated 2026-07-28 at height 3,428,143)
   added a new shielded pool but **no new receiver type**: payments to an
   Orchard receiver (typecode 0x03) are delivered into the Ironwood pool
   (ZIP 326), and Orchard is spend-only. So the Orchard-only UA is the right
   destination. Draft ZIP-316 typecodes (0x04, 0xE0/0xE1, `zu`/`tu`) are not
   emitted by wallets yet.
3. **Controls**, from the same seed: a transparent `t1` (the control: a
   shielded refusal only counts when it is accepted in the same pass), a UA
   carrying a transparent receiver, and a Sapling-only `zs1`.
4. **Accepted is not delivered.** The address probe says whether a route
   would pay the address; it does not prove a shielded delivery. Delivery is
   only observable where a public explorer exists, and the one that would
   show it for NEAR Intents needs a partner key.
5. **What stays visible**, as columns: amount readable publicly, refund
   address transparent or not, deposit address transparent on a sale.

Measured 2026-12-24 (first local cycle):

| Route | t1 control | Orchard-only | UA with transparent | Sapling-only |
|---|---|---|---|---|
| BitcoinVN (`zecshielded`) | accepted (via `zec`) | **accepted** | accepted | refused |
| ChangeNOW | accepted | refused | refused | refused |
| THORChain | accepted | refused | accepted | refused |
| Maya | accepted | refused | accepted | refused |
| NEAR 1Click | first run after deployment | | | |
| Gemini (documented, no probe) | | yes (blog) | | |

So on this date: **no route reaches "100 % shielded" on every column.**
BitcoinVN accepts the Orchard-only address, but its sale side and refunds are
unverified and its delivery is not observable. Gemini withdraws to shielded
addresses but needs an account and publishes no ZEC withdrawal fee. NEAR
Intents may deliver to Orchard, and if it does, its bridge's all-zero viewing
key makes the amount and the recipient readable by anyone.

## Update, 2026-12-24 afternoon

- **Authorizations.** The maintainer confirmed that OpenChainBench is
  authorized to benchmark every provider in this study, so a terms-of-service
  clause is no longer a reason to leave a route out. A route without an API we
  can call is still left out, and is not shown on the site.
- **Added routes.** Godex (keyless fixed-rate quotes; its separate
  `withdrawal_fee` may or may not be inside `amount`, so it is published as
  fees-incomplete until confirmed), FixedFloat (public rate feed, indicative,
  ZEC only), NEAR Intents 1Click (on), and seven order books whose public
  book works but one fee is unpublished where we could read it: HTX, MEXC,
  Gate, Coinbase, OKX, KuCoin, Poloniex. They are measured and shown, and not
  ranked until the missing fee is sourced.
- **Still needing a key or an answer from the provider**: Trocador, Changelly,
  StealthEX, SimpleSwap, LetsExchange, GhostSwap, Swapzone, Houdini (keys);
  the NEAR Intents explorer (partner key, for delivery statistics); FixedFloat
  (API key, for amount quotes); the unpublished fees above.
- **Nine benches instead of two**, one question each: 320 buy-monero, 321
  sell-monero, 322 buy-zcash-shielded, 323 sell-zcash, 324
  zcash-shielded-address-support, 325 monero-order-book-depth, 326
  zcash-order-book-depth, 327 wrapped-privacy-coin-premium, 328
  monero-swap-liquidity. The 2026-12-24 morning slugs monero-routes and
  zcash-shielded-routes were never served on production and are replaced.

## Choices made

- **Numbers.** 319 was taken by #3907 (pump.fun), so the benches are
  **320 monero-routes** and **321 zcash-shielded-routes**. 301, 306, 307, 308
  are retired.
- **What a cost contains.** Value lost between what leaves and what arrives,
  both at the reference mid of the same snapshot. The fee of the user's own
  send transaction is excluded on every route alike (it is the same send).
  Fees a quote leaves out are added and published per component.
- **Reference.** Median of Kraken, Coinbase Exchange, Bitfinex and CoinGecko (Coinbase lists no XMR, so XMR is a median of three), read once
  per cycle; a value older than 3 minutes computes nothing (`ref_stale`).
- **Ranges.** An announced range ("1-15 min") is published at its upper end.
- **Tie rule.** "Within 0.10 point" is read as 0.10 percentage point, i.e.
  10 bps: below that gap, the faster route goes first (hub only; see below).
- **Down right now.** A route also needs one quote in the last hour to be ranked, so an outage in progress cannot ride on a 24h median.
- **Cohorts.** "No account" and "account" are ranked separately. ChangeNOW
  stays in "no account" with its EU KYC rule shown as a column.
