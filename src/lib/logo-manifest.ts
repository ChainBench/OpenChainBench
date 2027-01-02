/**
 * Build-time manifest mapping each slug to its public logo path.
 *
 * Lookup is case-insensitive - the perp-fees bench uses uppercase chain
 * values like `ETH` / `BTC` while the L1 bench uses lowercase chain
 * provider slugs like `ethereum` / `bitcoin`. Both resolve to the same
 * file via aliasing.
 *
 * Anything not registered here falls back to the brand-colored chip with
 * initials (see <ProviderLogo>). Drop a new file in `public/logos/` and
 * add an entry here to wire it in.
 */

const RAW: Record<string, string> = {
  // Bubblemaps' mark as an SVG: the icon group of the wordmark in
  // bubblemaps.io's own header, cropped to a square. Replaces the 180 px
  // apple-touch-icon PNG.
  bubblemaps: "/logos/bubblemaps.svg",
  // Benches 320 and 321 (privacy routes), each mark from the icon the
  // service's own site declares (eigenwallet's favicon.svg, the others'
  // apple-touch or app icons), read 2026-12-24. Bitfinex and HitBTC block
  // automated fetches of their sites, so theirs is the avatar of their
  // official GitHub organisation (bitfinexcom, hitbtc-com). Exolix is its
  // apple-touch icon and Godex its favicon.ico (48 px, the largest it
  // serves), both read 2026-12-24. The four wrapped tokens publish no mark
  // and draw initials.
  eigenwallet: "/logos/eigenwallet.svg",
  exolix: "/logos/exolix.png",
  godex: "/logos/godex.png",
  basicswap: "/logos/basicswap.png",
  retoswap: "/logos/retoswap.png",
  bitcoinvn: "/logos/bitcoinvn.png",
  changenow: "/logos/changenow.png",
  wagyu: "/logos/wagyu.png",
  bitfinex: "/logos/bitfinex.png",
  whitebit: "/logos/whitebit.png",
  hitbtc: "/logos/hitbtc.png",
  gemini: "/logos/gemini.png",
  // HTX from its own PWA icon; Poloniex and FixedFloat from the avatar of
  // their official GitHub organisations (their sites refuse automated
  // fetches). Godex has no fetchable official mark and draws initials.
  htx: "/logos/htx.png",
  poloniex: "/logos/poloniex.png",
  fixedfloat: "/logos/fixedfloat.png",
  // Bench 318's launchpads drew initials chips for six of seven rows, and
  // four of those already had a file in this directory that nothing pointed
  // at. The slug on that bench is pumpfun and the entry below it is
  // pump-fun, so one hyphen was the whole bug.
  //
  // LetsBonk and BONK.fun are the same mark: letsbonk.fun serves
  // /logos/bonk_fun.png as its own icon, and the file already here is that
  // dog with the bat, cropped. One brand, one file.
  pumpfun: "/logos/pump-fun.jpg",
  "pons-family": "/logos/pons.webp",
  letsbonk: "/logos/bonk-fun.webp",
  // Their own marks, from the icon each site declares about itself: Argus'
  // 180 px apple-icon and Flap's 32 px icon.svg.
  arguspad: "/logos/arguspad.png",
  flap: "/logos/flap.svg",
  // long-xyz has no entry on purpose. long.xyz answers 403 to every path,
  // page and icons alike, from this machine and its subdomains, so there is
  // no mark to take without going around their own block.
  // Trnch's own 400 px square brand mark, from trnch.fun/brand. It sat on
  // the initials chip until now: the alias for its same-block row existed
  // but nothing pointed at a file, so bench 313 drew "TR".
  trnch: "/logos/trnch.png",
  // Paymaster vendors new with bench 312 (2026-10-30): Pimlico's web clip
  // (its mark on its own purple ground), Etherspot's 192 px site icon, and
  // Candide's favicon.svg.
  pimlico: "/logos/pimlico.png",
  etherspot: "/logos/etherspot.png",
  candide: "/logos/candide.svg",
  // Server and agent wallet vendors new with bench 310 (2026-10-29): Lit's
  // header lettermark in its brand orange, Portal's glyph cut from its header
  // SVG in the blue of its own app icon, Dfns' symbol from its brand page.
  lit: "/logos/lit.svg",
  portal: "/logos/portal.svg",
  dfns: "/logos/dfns.svg",
  // Embedded wallet vendors, bench 309 (2026-10-29). Each is the vendor's
  // own glyph: Circle and ZeroDev their favicon.svg, Magic its brand kit,
  // Dynamic its icon.svg without the white disc, Privy, Turnkey, Openfort,
  // Crossmint and Reown cropped from their header wordmark to the icon. Para
  // and Web3Auth publish no SVG mark, so they take their apple-touch icon at
  // 160 px. Para is `getpara` because `para` is already a Hyperliquid HIP-3
  // deployer on bench 035, a different company.
  privy: "/logos/privy.svg",
  dynamic: "/logos/dynamic.svg",
  turnkey: "/logos/turnkey.svg",
  web3auth: "/logos/web3auth.png",
  magic: "/logos/magic.svg",
  getpara: "/logos/getpara.png",
  openfort: "/logos/openfort.svg",
  circle: "/logos/circle.svg",
  reown: "/logos/reown.svg",
  zerodev: "/logos/zerodev.svg",
  crossmint: "/logos/crossmint.svg",
  // The four bench 282 providers that still rendered as initials chips,
  // added 2026-10-09. BlockPI is the one that mattered: it leads the cost
  // board's default view at $29.50 and the leader was the only row without
  // a mark.
  //
  // Two of the four needed no new file at all. syndica.png and triton.png
  // have been in public/logos since the bench was built and were simply
  // never registered here, which is a reminder that dropping the file is
  // half the job. Both now take the vector instead: triton.svg is a ninth
  // of the bytes and its bare orb sits better in a round chip than the
  // favicon's black squircle, and syndica.png is 192 px, over the 160 px
  // raster cap set in #2938.
  //
  // All four are the provider's own glyph lifted out of a wordmark lockup,
  // and all four carry their own saturated fill, so none needs an opted-in
  // light or dark chip. Syndica's viewBox was clipping the top of the glyph
  // by a hair and is squared around it here.
  blockpi: "/logos/blockpi.svg",
  "coinbase-cdp": "/logos/coinbase-cdp.svg",
  syndica: "/logos/syndica.svg",
  triton: "/logos/triton.svg",
  // Cosmos RPC operators added with the ten-chain sweep 2026-10-07. Every
  // operator already here ships a mark, so these three need one or their row in
  // the endpoint list renders an empty chip. StakeAngle and Cumulo publish no
  // usable SVG: StakeAngle's only one is a template glyph, and Cumulo's is a
  // 194x31 wordmark that disappears in a round chip, so both take their square
  // raster instead.
  numia: "/logos/numia.svg",
  cumulo: "/logos/cumulo.png",
  stakeangle: "/logos/stakeangle.png",
  // Ten chains added 2026-10-07 by the chain-hunt sweep, each the chain's own
  // SVG mark, committed rather than hotlinked like every other logo here.
  // Two are compromises: superseed ships only a monochrome mask and a wordmark
  // too wide for a chip, and Neo X ships no resolvable SVG at all, so it
  // carries Neo's mark as its parent chain. Both are in NEEDS_LIGHT_CHIP.
  "0g": "/logos/0g.svg",
  agoric: "/logos/agoric.svg",
  katana: "/logos/katana.svg",
  neox: "/logos/neox.svg",
  superseed: "/logos/superseed.svg",
  tac: "/logos/tac.svg",
  tempo: "/logos/tempo.svg",
  xpla: "/logos/xpla.svg",
  xrplevm: "/logos/xrplevm.svg",
  zigchain: "/logos/zigchain.svg",

  // Bench 284 (AI trading agents). The four labs whose models the Recall
  // arena runs. Each is that lab's own published mark, committed like every
  // other logo here: OpenAI and Anthropic from Simple Icons (CC0), the Gemini
  // sparkle from Google's own gstatic asset so it keeps its purple-to-blue
  // gradient, and the Grok mark from grok.com's favicon.
  openai: "/logos/openai.svg",
  anthropic: "/logos/anthropic.svg",
  "google-deepmind": "/logos/google-deepmind.svg",
  xai: "/logos/xai.svg",

  // Bench 274 (protocol P/F). 67 of its 80 rows rendered as initials
  // chips because the board is market-wide and most of these
  // protocols had never appeared on an OCB bench before. Marks are
  // each protocol's own, fetched once from DeFiLlama's icon CDN and
  // committed like every other logo here rather than hotlinked.
  "aave": "/logos/aave.webp",
  "aerodrome": "/logos/aerodrome.webp",
  "alphafi": "/logos/alphafi.webp",
  "ansem-io": "/logos/ansem-io.webp",
  "apex-protocol": "/logos/apex-protocol.webp",
  "benqi": "/logos/benqi.webp",
  "blend": "/logos/blend.webp",
  "bonk-fun": "/logos/bonk-fun.webp",
  "cap": "/logos/cap.webp",
  "centrifuge": "/logos/centrifuge.webp",
  "cetus": "/logos/cetus.webp",
  "chainflip": "/logos/chainflip.webp",
  "compound-finance": "/logos/compound-finance.webp",
  "convex-finance": "/logos/convex-finance.webp",
  "cowswap": "/logos/cowswap.webp",
  "curve-finance": "/logos/curve-finance.webp",
  "definitive": "/logos/definitive.webp",
  "dolomite": "/logos/dolomite.webp",
  "ekubo-protocol": "/logos/ekubo-protocol.webp",
  "ether-fi": "/logos/ether-fi.webp",
  "euler": "/logos/euler.webp",
  "fluid": "/logos/fluid.webp",
  "frax-finance": "/logos/frax-finance.webp",
  "gains-network": "/logos/gains-network.webp",
  "graphite-protocol": "/logos/graphite-protocol.webp",
  "humidifi": "/logos/humidifi.webp",
  "hyperlend": "/logos/hyperlend.webp",
  "hyperswap": "/logos/hyperswap.webp",
  "justlend": "/logos/justlend.webp",
  "kamino": "/logos/kamino.webp",
  "kinetiq": "/logos/kinetiq.webp",
  "lido": "/logos/lido.webp",
  "lista-dao": "/logos/lista-dao.webp",
  "maple-finance": "/logos/maple-finance.webp",
  "meteora": "/logos/meteora.webp",
  "meth-protocol": "/logos/meth-protocol.webp",
  "moonwell": "/logos/moonwell.webp",
  "morpho": "/logos/morpho.webp",
  "navi-protocol": "/logos/navi-protocol.webp",
  "nest": "/logos/nest.webp",
  "ondo-finance": "/logos/ondo-finance.webp",
  "orca": "/logos/orca.png",
  "pair": "/logos/pair.webp",
  "pendle": "/logos/pendle.webp",
  "pons": "/logos/pons.webp",
  "pump": "/logos/pump.webp",
  "quickswap": "/logos/quickswap.webp",
  "ramsesx": "/logos/ramsesx.webp",
  "re": "/logos/re.webp",
  "rhea-finance": "/logos/rhea-finance.webp",
  "rocket-pool": "/logos/rocket-pool.webp",
  "sanctum": "/logos/sanctum.webp",
  "saphyre": "/logos/saphyre.webp",
  "securitize": "/logos/securitize.webp",
  "stader": "/logos/stader.webp",
  "stake-link": "/logos/stake-link.webp",
  "stakewise": "/logos/stakewise.webp",
  "stonkfun": "/logos/stonkfun.webp",
  "suilend-protocol": "/logos/suilend-protocol.webp",
  "sun": "/logos/sun.webp",
  "the-vault": "/logos/the-vault.webp",
  "thorchain-dex": "/logos/thorchain-dex.webp",
  "uniswap": "/logos/uniswap.webp",
  "usd-ai": "/logos/usd-ai.webp",
  "velodrome": "/logos/velodrome.webp",
  "velora": "/logos/velora.webp",
  "venus": "/logos/venus.webp",
  "world-liberty-financial": "/logos/world-liberty-financial.webp",

  // ─── Fiat on-ramps (bench 262) ───
  // Official brand assets: MoonPay mark from dev.moonpay.com, Transak widget
  // logo from assets.transak.com, Ramp sign from ramp.network, Mercuryo
  // wordmark from the press brand kit, Onramper mark from onramper.com,
  // Meld mark from docs.meld.io.
  moonpay: "/logos/moonpay.svg",
  transak: "/logos/transak.svg",
  ramp: "/logos/ramp.svg",
  mercuryo: "/logos/mercuryo.svg",
  onramper: "/logos/onramper.svg",
  meld: "/logos/meld.svg",
  // ─── L1 chains ───
  ethereum: "/logos/ethereum.png",
  bitcoin: "/logos/bitcoin.png",
  solana: "/logos/solana.png",
  bnb: "/logos/bnb.png",
  avalanche: "/logos/avalanche.png",
  tron: "/logos/tron.png",
  sui: "/logos/sui.png",
  stellar: "/logos/stellar.png",
  starknet: "/logos/starknet.svg",
  gram: "/logos/ton.svg",
  cardano: "/logos/cardano.png",
  litecoin: "/logos/litecoin.png",
  monero: "/logos/monero.png",
  xrp: "/logos/xrp.jpg",
  algorand: "/logos/algorand.svg",
  nano: "/logos/nano.svg",

  // ─── EVM L2s & sidechains ───
  base: "/logos/base.jpeg",
  arbitrum: "/logos/arbitrum.png",
  polygon: "/logos/polygon.png",
  optimism: "/logos/optimism.png",
  linea: "/logos/linea.png",
  mantle: "/logos/mantle.svg",
  scroll: "/logos/scroll.png",
  zksync: "/logos/zksync.png",
  celo: "/logos/celo.svg",
  opbnb: "/logos/bnb.png",
  aptos: "/logos/aptos.svg",
  sonic: "/logos/sonic.png",
  monad: "/logos/monad.png",
  across: "/logos/across.png",
  liquid8: "/logos/pocket-protector.jpg",
  megaeth: "/logos/megaeth.png",
  robinhood: "/logos/robinhood.png",
  arc: "/logos/arc.svg",
  plasma: "/logos/plasma.webp",
  ondo: "/logos/ondo-perps.svg",
  onfinality: "/logos/onfinality.png",
  dwellir: "/logos/dwellir.png",
  // Blockmachine, bench 282 and 283 from 2026-10-22. The 92 px JPG the team
  // sent: a black cube glyph on white, so the chip carries its own light
  // ground in both themes.
  blockmachine: "/logos/blockmachine.jpg",
  // Bench 282 flat-rate cohort, added 2026-10-16. Shyft and Zeeve are the
  // marks cropped from their own wordmark SVGs (Zeeve on white, its dark
  // dot vanishes on the dark theme); Allnodes is its own app icon.
  allnodes: "/logos/allnodes.png",
  shyft: "/logos/shyft.svg",
  zeeve: "/logos/zeeve.svg",
  berachain: "/logos/berachain.png",


  // Vague-1 chains (2026-07-26, benches 108-111)
  // Sei: the official mark served as sei.io/icon.svg.
  sei: "/logos/sei.svg",
  mode: "/logos/mode.png",
  ronin: "/logos/ronin.png",
  immutable: "/logos/immutable.png",
  stakeme: "/logos/stakeme.jpg",

  // RPC wave-2 chains (2026-08-02, benches 121-129)
  kava: "/logos/kava.png",
  zora: "/logos/zora.webp",
  abstract: "/logos/abstract.webp",
  apechain: "/logos/apechain.webp",
  lisk: "/logos/lisk.webp",
  swellchain: "/logos/swellchain.webp",
  cyber: "/logos/cyber.webp",
  altlayer: "/logos/altlayer.webp",
  sentio: "/logos/sentio.png",

  // RPC wave-3 chains (2026-08-03, benches 130-137)
  rootstock: "/logos/rootstock.jpg",
  metis: "/logos/metis.png",
  manta: "/logos/manta.jpg",
  story: "/logos/story.png",
  morph: "/logos/morph.png",
  moonriver: "/logos/moonriver.jpg",
  hemi: "/logos/hemi.png",
  bob: "/logos/bob.png",
  unitedbloc: "/logos/unitedbloc.jpg",
  // RPC wave-4 chains (2026-08-04, benches 138-143)
  "polygon-zkevm": "/logos/polygon-zkevm.png",
  "arbitrum-nova": "/logos/arbitrum-nova.jpg",
  xlayer: "/logos/xlayer.jpg",
  flare: "/logos/flare.svg",
  core: "/logos/core.png",
  fuse: "/logos/fuse.jpg",
  // RPC wave-5 chains (2026-08-04, benches 145-151)
  filecoin: "/logos/filecoin.svg",
  canto: "/logos/canto.png",
  aurora: "/logos/aurora.svg",
  bitlayer: "/logos/bitlayer.png",
  b2: "/logos/b2.png",
  celestia: "/logos/celestia.svg",
  // dydx already registered in providers section below

  // ─── Providers ───
  mobula: "/logos/mobula.svg",
  serialized: "/logos/serialized.svg",
  metastreams: "/logos/metastreams.svg",
  codex: "/logos/codex.svg",
  polymarket: "/logos/polymarket.png",
  "polymarket-us": "/logos/polymarket.png",
  kalshi: "/logos/kalshi.jpg",
  limitless: "/logos/limitless.png",
  manifold: "/logos/manifold.svg",
  myriad: "/logos/myriad.png",
  predictit: "/logos/predictit.svg",
  smarkets: "/logos/smarkets.jpg",

  // ─── Perp DEX cohort (perps hub /perps) ───
  synfutures: "/logos/synfutures.png",
  kiloex: "/logos/kiloex.png",
  orderly: "/logos/orderly.webp",
  backpack: "/logos/backpack.webp",
  // Perp DEX valuation bench (perp-pf-ratio); marks from each brand's own site SVGs.
  avantis: "/logos/avantis.svg",
  apex: "/logos/apex.svg",
  derive: "/logos/derive.svg",
  // Pre-TGE rows on the same bench; marks from each site, on a white tile.
  nado: "/logos/nado.svg",
  vest: "/logos/vest.svg",
  standx: "/logos/standx.png",
  ours: "/logos/ours.svg",
  decibel: "/logos/decibel.svg",
  drift: "/logos/drift.png",
  vertex: "/logos/vertex.png",
  edgex: "/logos/edgex.jpg",
  extended: "/logos/extended.svg",
  aevo: "/logos/aevo.svg",
  pacifica: "/logos/pacifica.svg",
  variational: "/logos/variational.png",
  ostium: "/logos/ostium.png",
  grvt: "/logos/grvt.jpg",

  // ─── Prediction market categories (polymarket-resolution-delay) ───
  // Bench rows are category buckets, not products, so these stay
  // unregistered in PROVIDER_REGISTRY (no product page link).
  "all-markets": "/logos/all-markets.svg",
  sports: "/logos/sports.svg",
  crypto: "/logos/crypto.svg",
  politics: "/logos/politics.svg",
  other: "/logos/other.svg",
  bebop: "/logos/bebop.svg",
  kyberswap: "/logos/kyberswap.svg",
  nordstern: "/logos/nordstern.svg",
  paraswap: "/logos/paraswap.png",
  relay: "/logos/relay.svg",
  lifi: "/logos/lifi.png",
  // LCX Liberty DEX, bench 033 and 304. Square mark supplied by LCX.
  lcx: "/logos/lcx.svg",
  // Route, added with the Robinhood Chain pair (#3025). The mark Route
  // supplied is a black "r" sitting in a 400px square that is 91% white,
  // so it is cropped to the glyph and the white is dropped to alpha: left
  // as delivered it rendered as a pale tile with a dot in it next to
  // tightly cropped neighbours, and could not sit on a dark page at all.
  // Being monochrome on transparent, the slug is opted into the light chip
  // in <ProviderLogo>.
  route: "/logos/route.png",
  geckoterminal: "/logos/geckoterminal.png",
  gains: "/logos/gains.svg",
  blockscout: "/logos/blockscout.svg",
  gmx: "/logos/gmx.svg",
  hyperliquid: "/logos/hyperliquid.png",
  helius: "/logos/helius.svg",
  dydx: "/logos/dydx.svg",
  // Redrawn 2026-10-16 from the square mark Validation Cloud supplied.
  validationcloud: "/logos/validationcloud.svg",
  moralis: "/logos/moralis.png",
  stellarexpert: "/logos/stellarexpert.png",
  jupiter: "/logos/jupiter.png",
  papertrade: "/logos/papertrade.svg",
  moon: "/logos/moon.png",
  raydium: "/logos/raydium.svg",
  openocean: "/logos/openocean.png",
  cow: "/logos/cow.png",
  enso: "/logos/enso.png",
  lighter: "/logos/lighter.svg",
  debridge: "/logos/debridge.svg",
  "near-intents": "/logos/near-intents.svg",
  squid: "/logos/squid.svg",
  socket: "/logos/socket.webp",
  wormhole: "/logos/wormhole.png",
  hyperlane: "/logos/hyperlane.png",
  layerzero: "/logos/layerzero.png",
  axelar: "/logos/axelar.png",
  // Chainlink CCIP reuses the parent Chainlink brand mark.
  "chainlink-ccip": "/logos/chainlink.svg",

  // ─── Public RPC providers ───
  publicnode: "/logos/publicnode.png",
  // ZAN (Ant Digital Technologies): the icon cut from the wordmark on zan.top,
  // which publishes no standalone square mark (favicon is a 42px PNG).
  zan: "/logos/zan.svg",
  // BlockVectra: the square vector mark they supplied (#3464), paths only.
  blockvectra: "/logos/blockvectra.svg",
  thyme: "/logos/thyme.svg",
  // Willow: the mark from willow.tech/willow-mark.svg, white on its brand
  // green, paths only.
  willow: "/logos/willow.svg",
  blockreq: "/logos/blockreq.svg",
  // FluxRPC (FluxBeam): the mark they supplied, white background cut to
  // transparent so it sits on both themes, 256px square.
  fluxrpc: "/logos/fluxrpc.png",
  holosol: "/logos/holosol.png",
  // ─── Sui providers (bench 211) ───
  fullnode: "/logos/mysten.svg",
  blockvision: "/logos/blockvision.svg",
  suiet: "/logos/suiet.svg",
  // ─── Aptos providers (bench 212) ───
  aptoslabs: "/logos/aptos.svg",
  "aptos-fullnode": "/logos/aptos.svg",
  nodereal: "/logos/nodereal.svg",
  // ─── XRP providers (bench 213) ───
  ripple: "/logos/xrp.jpg",
  "xrpl-labs": "/logos/xrp.jpg",
  // ─── Algorand providers (bench 214) ───
  algonode: "/logos/algorand.svg",
  nodely: "/logos/nodely.png",
  // ─── Gram/TON providers (bench 215) ───
  toncenter: "/logos/ton.svg",
  nownodes: "/logos/nownodes.svg",
  rpcnode: "/logos/rpcnode.svg",
  lukso: "/logos/lukso.svg",
  "lukso-official": "/logos/lukso.svg",
  tatum: "/logos/tatum.svg",
  uniblock: "/logos/uniblock.svg",
  // ─── Wave-2 non-EVM chains (benches 216-221) ───
  near: "/logos/near.jpg",
  flow: "/logos/flow.png",
  ckb: "/logos/ckb.png",
  multiversx: "/logos/multiversx.png",
  neo: "/logos/neo.png",
  // ─── Wave-3 non-EVM chains (benches 222-231) ───
  tezos: "/logos/tezos.png",
  eos: "/logos/eos.png",
  vechain: "/logos/vechain.png",
  waves: "/logos/waves.png",
  wax: "/logos/wax.png",
  neon: "/logos/neon.png",
  merlin: "/logos/merlin.png",
  viction: "/logos/viction.png",
  thundercore: "/logos/thundercore.png",
  oktc: "/logos/oktc.png",
  greymass: "/logos/greymass.png",
  // ─── NEAR providers (bench 216) ───
  "near-org": "/logos/near.jpg",
  fastnear: "/logos/near.jpg",
  // lava already registered; drpc already registered
  // ─── Flow providers (bench 217) ───
  onflow: "/logos/flow.png",
  "flow-access": "/logos/flow.png",
  // ─── Hedera providers (bench 218) ───
  hashio: "/logos/hedera.svg",
  // thirdweb already registered
  // ─── CKB providers (bench 219) ───
  "ckb-dev": "/logos/ckb.png",
  ckbapp: "/logos/ckb.png",
  // ─── MultiversX providers (bench 220) ───
  "mvx-gateway": "/logos/multiversx.png",
  "mvx-api": "/logos/multiversx.png",
  // ─── NEO providers (bench 221) ───
  nspcc: "/logos/neo.png",
  ngd: "/logos/neo.png",
  ngd2: "/logos/neo.png",
  infura: "/logos/infura.png",
  ankr: "/logos/ankr.png",
  blockdaemon: "/logos/blockdaemon.svg",
  // Replaced 2026-10-09 with the square mark Chainstack supplied: white glyph
  // on their blue, so it fills the round chip instead of floating in it.
  chainstack: "/logos/chainstack.jpg",
  getblock: "/logos/getblock.png",
  drpc: "/logos/drpc.png",
  etcnetwork: "/logos/etcnetwork.png",
  thirdweb: "/logos/thirdweb.png",
  gelato: "/logos/gelato.svg",
  "1rpc": "/logos/1rpc.svg",
  cloudflare: "/logos/cloudflare.svg",
  parity: "/logos/parity.png",
  polkadot: "/logos/polkadot.png",
  "base-official": "/logos/base.jpeg",
  binance: "/logos/binance.svg",
  lava: "/logos/lava.png",
  nodies: "/logos/nodies.png",
  tenderly: "/logos/tenderly.svg",
  tonapi: "/logos/tonapi.png",
  meowrpc: "/logos/meowrpc.jpg",

  // ─── MEV / private mempools (gas-estimation, RPC capabilities) ───
  flashbots: "/logos/flashbots.svg",
  merkle: "/logos/merkle.svg",

  // ─── Block explorers / address-label providers ───
  walletexplorer: "/logos/walletexplorer.png",
  xrpscan: "/logos/xrpscan.png",
  oli: "/logos/oli.png",

  // ─── L1 chains (additions) ───
  hedera: "/logos/hedera.svg",

  // ─── Cosmos chains (token-deployment-cost bench) ───
  osmosis: "/logos/osmosis.svg",
  injective: "/logos/injective.svg",
  neutron: "/logos/neutron.svg",

  // ─── HyperEVM RPC providers (bench 092) ───
  stakely: "/logos/stakely.svg",
  hypurrscan: "/logos/hypurrscan.png",
  purroofgroup: "/logos/purroofgroup.png",

  // ─── Cosmos RPC providers (Osmosis + Cosmos Hub + Injective + Neutron benches) ───
  polkachu: "/logos/polkachu.svg",
  lavenderfive: "/logos/lavenderfive.svg",
  imperator: "/logos/imperator.svg",

  // ─── Batch 3 RPC cluster chains (benches 094-100) ───
  "cosmos-hub": "/logos/cosmos-hub.svg",
  "world-chain": "/logos/world-chain.png",
  kaia: "/logos/kaia.png",
  ink: "/logos/ink.svg",

  // ─── Gas oracles ───
  etherscan: "/logos/etherscan.svg",
  owlracle: "/logos/owlracle.png",
  // publicnode-feehistory aliased to publicnode below (same brand)

  // ─── Stablecoins ───
  usdc: "/logos/usdc.png",
  usdt: "/logos/usdt.svg",
  pyusd: "/logos/pyusd.svg",
  usdg: "/logos/usdg.svg",
  usdp: "/logos/usdp.svg",
  dai: "/logos/dai.png",
  fdusd: "/logos/fdusd.png",
  usde: "/logos/usde.png",

  // ─── L2 chains (additions) ───
  taiko: "/logos/taiko.png",

  // ─── Long-tail RPC cluster chains (benches 055-066) ───
  gnosis: "/logos/gnosis.png",
  moonbeam: "/logos/moonbeam.png",
  unichain: "/logos/unichain.png",
  // Cronos: the official square mark served as cronos.org/favicon.svg.
  cronos: "/logos/cronos.svg",
  // Internet Computer: the infinity mark served as internetcomputer.org/favicon.svg.
  icp: "/logos/icp.svg",
  // Somnia: the square brand mark from their site CDN (Mark.png, 256 px);
  // no vector mark is published.
  somnia: "/logos/somnia.png",
  fraxtal: "/logos/fraxtal.png",
  soneium: "/logos/soneium.png",

  // ─── Solana transaction landing services (bench 016) ───
  jito: "/logos/jito.svg",
  nozomi: "/logos/nozomi.svg",
  bloxroute: "/logos/bloxroute.png",
  "0slot": "/logos/0slot.png",
  nextblock: "/logos/nextblock.png",
  astralane: "/logos/astralane.svg",
  solanavibestation: "/logos/solanavibestation.png",
  leorpc: "/logos/leorpc.png",
  // Carbium: the 512 px icon carbium.sh declares as its own (rel="icon"),
  // the mark on its dark tile, unaltered.
  carbium: "/logos/carbium.png",
  aapl: "/logos/aapl.svg",
  nvda: "/logos/nvda.svg",
  googl: "/logos/googl.svg",
  tsla: "/logos/tsla.svg",
  pltr: "/logos/pltr.svg",
  meta: "/logos/meta.svg",
  amd: "/logos/amd.svg",
  msft: "/logos/msft.svg",
  amzn: "/logos/amzn.png",
  spy: "/logos/spy.svg",
  mu: "/logos/mu.png",
  qqq: "/logos/qqq.png",
  "orca-solana": "/logos/orca.png",

  // ─── Buyback audit (bench 018) ───
  sky: "/logos/sky.svg",

  // ─── New RPC chains (benches 246-249) ───
  babylon: "/logos/babylon.svg",
  acala: "/logos/acala.svg",
  interlay: "/logos/interlay.svg",
  litecoinspace: "/logos/litecoinspace.svg",
  chihuahua: "/logos/chihuahua.svg",
  sentinel: "/logos/sentinel.svg",
  fetchhub: "/logos/fetchai.svg",
  union: "/logos/union.svg",
  shentu: "/logos/shentu.svg",
  mantrachain: "/logos/mantrachain.svg",
  "nodes-guru": "/logos/nodes-guru.svg",
  stakeandrelax: "/logos/stakeandrelax.svg",
  highstakes: "/logos/highstakes.svg",
  itrocket: "/logos/itrocket.svg",
  "cosmos-directory": "/logos/cosmos-directory.svg",
  bandchain: "/logos/bandchain.svg",
  cheqd: "/logos/cheqd.svg",
  stakewolle: "/logos/stakewolle.svg",
  // ECO Stake: the atom-and-leaf mark, 192px PNG from ecostake.com (no SVG published).
  ecostake: "/logos/ecostake.png",
  // AU (au.cc), Flare and Songbird FTSO provider: the flame cut from its inline header SVG.
  au: "/logos/au.svg",
  nodestake: "/logos/nodestake.svg",
  icon: "/logos/icon.svg",
  iconblockchain: "/logos/iconblockchain.svg",

  // ─── Oracle deviation (bench 025) — additional brand logos ───
  // (pairs alias to chain/asset logos in the ALIASES block below)
  chainlink: "/logos/chainlink.svg",
  dogecoin: "/logos/dogecoin.png",
  blockcypher: "/logos/blockcypher.svg",
  xmr: "/logos/xmr.png",
  firo: "/logos/firo.png",
  pivx: "/logos/pivx.png",
  wow: "/logos/wow.svg",
  part: "/logos/part.png",
  // Particl's blind mode is the same chain with the privacy mode on, so it
  // shares the mark. A separate logo would invent a project that does not
  // exist; the row name carries the distinction the board compares.
  "part-blind": "/logos/part.png",
  thorchain: "/logos/thorchain.png",
  maya: "/logos/maya.png",
  zec: "/logos/zcash.svg",
  dash: "/logos/dash.png",
  zcash: "/logos/zcash.svg",
  "tatum-zebra": "/logos/tatum.svg",
  // ZecBlock: the 512 px app icon zecblock.com serves (/icon-512.png),
  // the gold block on its dark tile, unaltered.
  zecblock: "/logos/zecblock.png",
  "bitcoin-cash": "/logos/bitcoin-cash.svg",
  bitcore: "/logos/bitcore.svg",
  biggestfan: "/logos/biggestfan.svg",

  // ─── Data / API providers (alternatives + products pages) ───
  alchemy: "/logos/alchemy.svg",
  birdeye: "/logos/birdeye.png",
  bitquery: "/logos/bitquery.png",
  coingecko: "/logos/coingecko.png",
  dune: "/logos/dune.png",
  opensea: "/logos/opensea.svg",
  "pump-portal": "/logos/pump-portal.svg",
  quicknode: "/logos/quicknode.svg",
  "the-graph": "/logos/the-graph.svg",

  // ─── asset-registry-coverage + dex-network-coverage bench providers
  //     (bench № 005 split into 005a/005b) ───
  coinpaprika: "/logos/coinpaprika.svg",
  dexpaprika: "/logos/dexpaprika.svg",
  coinstats: "/logos/coinstats.svg",

  // ─── price-api-accuracy bench providers (bench № 305) ───
  bitculator: "/logos/bitculator.svg",

  // ─── portfolio-chain-coverage bench providers (bench № 067) ───
  zerion: "/logos/zerion.svg",
  "btb-finance": "/logos/btb-finance.png",
  allium: "/logos/allium.png",
  goldrush: "/logos/covalent.svg",

  // ─── explorer-chain-coverage bench providers (bench № 068) ───
  routescan: "/logos/routescan.png",
  blockchair: "/logos/blockchair.png",
  subscan: "/logos/subscan.png",
  oklink: "/logos/oklink.png",

  // ─── Solana memecoin platforms (bench № 200 / 205) ───
  "pump-fun": "/logos/pump-fun.jpg",
  "pump-bridge": "/logos/pump-fun.jpg",
  pumpswap: "/logos/pump-fun.jpg",
  trojan: "/logos/trojan.jpg",
  gmgn: "/logos/gmgn.jpg",
  maestro: "/logos/maestro.jpg",
  bullx: "/logos/bullx.png",
  photon: "/logos/photon.webp",
  "banana-gun": "/logos/banana-gun.png",
  // ─── Trading apps cohort (bench № 267), icons from DeFiLlama / the apps ───
  padre: "/logos/padre.png",          // Terminal (pump.fun's app, formerly Padre)
  bloom: "/logos/bloom.png",
  bonkbot: "/logos/bonkbot.png",
  soltradingbot: "/logos/soltradingbot.png",
  "o1-exchange": "/logos/o1-exchange.png",
  pepeboost: "/logos/pepeboost.png",
  // BasedBot (basedbot.app, "#1 Degen Trading Bot") is not Based App (the
  // Hyperliquid frontend on bench 269, slug `based-app`). They aliased to one
  // file, so BasedBot rendered with another product's orange B. Own logo now.
  basedbot: "/logos/basedbot.jpg",

  // ─── App Store ratings (bench № 202) ───
  moonshot: "/logos/moonshot.svg",
  "binance-us": "/logos/binance-us.svg",
  cryptocom: "/logos/cryptocom.svg",
  // ─── Hyperliquid frontends (bench № 030) ───
  afterbell: "/logos/afterbell.png",
  // MOJO's iOS App Store icon (512 px), scaled to 256 px.
  mojo: "/logos/mojo.png",
  "true-markets": "/logos/true-markets.png",
  // FiatBear's app icon (192 px PNG), supplied by the operator.
  fiatbear: "/logos/fiatbear.png",
  // PerpSlap's site icon (192 px PNG, perpslap.eth.limo/assets/icon-192.png).
  perpslap: "/logos/perpslap.png",
  // Prow's site icon (prowdex.com/icon.svg).
  prow: "/logos/prow.svg",
  // HyperPodium's own mark (hyperpodium.xyz/icons/mark.svg, bench № 030).
  hyperpodium: "/logos/hyperpodium.svg",
  "nova-markets": "/logos/nova-markets.jpeg",
  "phantom-perps": "/logos/phantom-perps.svg",
  // ─── Terminal fill quality (bench № 268): the wallets' in-app swap ───
  phantom: "/logos/phantom.svg",
  axiom: "/logos/axiom.png",
  "pvp-trade": "/logos/pvp-trade.png",
  insilico: "/logos/insilico.svg",
  defiapp: "/logos/defiapp.svg",
  metamask: "/logos/metamask.svg",
  dexari: "/logos/dexari.png",
  okto: "/logos/okto.png",
  // Vectorial Data Terminal's own owl mark (256×256, bench № 030, PR #3720).
  "vectorial-data-terminal": "/logos/vectorial-data-terminal.png",

  // ─── Perp funding venues (bench № 036) ───
  bybit: "/logos/bybit.jpg",
  okx: "/logos/okx.svg",
  paradex: "/logos/paradex.jpg",
  aster: "/logos/aster.svg",

  // ─── Perp funding stability cohort additions (bench № 043) ───
  // Sourced via Mobula CEFI funding-rate aggregator.
  bitget: "/logos/bitget.png",
  coinbase: "/logos/coinbase.png",
  deribit: "/logos/deribit.png",
  gate: "/logos/gate.png",
  kraken: "/logos/kraken.svg",
  kucoin: "/logos/kucoin.png",
  mexc: "/logos/mexc.png",

  // ─── Hyperliquid HIP-3 deployers (bench № 035) ───
  xyz: "/logos/xyz.png",
  vntl: "/logos/vntl.png",
  cash: "/logos/dreamcash.png",
  km: "/logos/km.svg",
  hyna: "/logos/hyna.svg",
  flx: "/logos/flx.png",
  para: "/logos/para.jpg",

  // ─── Hyperliquid frontends registry expansion (8 → 60) ───
  "trust-wallet": "/logos/trust-wallet.png",
  sushi: "/logos/sushi.png",
  dreamcash: "/logos/dreamcash.png",
  "based-app": "/logos/based-app.png",
  perpmate: "/logos/perpmate.png",
  arena: "/logos/arena.png",
  minaraai: "/logos/minaraai.png",
  apexliquid: "/logos/apexliquid.png",
  coin98: "/logos/coin98.png",
  coinpilot: "/logos/coinpilot.png",
  echosync: "/logos/echosync.png",
  fomo: "/logos/fomo.png",
  "fomo-mobula": "/logos/fomo.png",
  slash: "/logos/slash.png",
  topdog: "/logos/topdog.jpg",
  "markets-mobile": "/logos/markets-mobile.svg",
  dextrabot: "/logos/dextrabot.png",
  kinto: "/logos/kinto.jpg",
  hypersignals: "/logos/hypersignals.png",
  ccxt: "/logos/ccxt.png",
  splash: "/logos/splash.png",
  vooi: "/logos/vooi.jpg",
  hyperx: "/logos/hyperx.png",
  miracle: "/logos/miracle.jpg",
  xbit: "/logos/xbit.png",
  // Proliquid (formerly tuleep.trade): the shark mark from proliquid.xyz/brand.
  "tuleep-trade": "/logos/tuleep-trade.png",
  "aura-money": "/logos/aura-money.jpg",
  "cro-trade": "/logos/cro-trade.png",
  owlyfi: "/logos/owlyfi.jpg",
  goodcryptox: "/logos/goodcryptox.jpg",
  "origami-tech": "/logos/origami-tech.jpg",
  cwallet: "/logos/cwallet.jpg",
  onchaincc: "/logos/onchaincc.png",
  "kucoin-web3": "/logos/kucoin-web3.jpg",
  vergex: "/logos/vergex.jpg",
  nansen: "/logos/nansen.jpg",
  gemwallet: "/logos/gemwallet.jpeg",
  "gtr-trade": "/logos/gtr-trade.png",
  hyprearn: "/logos/hyprearn.png",
  "legend-trade": "/logos/legend-trade.png",
  katoshi: "/logos/katoshi.svg",
  metascalp: "/logos/metascalp.svg",
  moontrader: "/logos/moontrader.svg",
  onekey: "/logos/onekey.png",
  pear: "/logos/pear.svg",
  rabby: "/logos/rabby.png",
  "ranger-finance": "/logos/ranger-finance.svg",
  senpi: "/logos/senpi.png",
  vibeliquid: "/logos/vibeliquid.svg",
  superx: "/logos/superx.png",
  supurr: "/logos/supurr.svg",
  unigox: "/logos/unigox.svg",
  uxuy: "/logos/uxuy.svg",
  wunder: "/logos/wunder.png",
  grider: "/logos/grider.jpg",
  tradoor: "/logos/tradoor.png",
  bullpenfi: "/logos/bullpen.svg",
  "dexly-trade": "/logos/dexly-trade.svg",
  hyperdash: "/logos/hyperdash.jpg",
  infinex: "/logos/infinex.jpg",
  liminal: "/logos/liminal.jpg",
  "liquid-perps": "/logos/liquid-perps.jpg",
  "lit-trade": "/logos/lit-trade.png",
  lootbase: "/logos/lootbase.png",
  "mass-dot-money": "/logos/mass-dot-money.svg",
  moonbot: "/logos/moonbot.png",
  rainbow: "/logos/rainbow.png",
  supercexy: "/logos/supercexy.svg",
  superstack: "/logos/superstack.jpg",
  "wallet-v": "/logos/wallet-v.png",
  "xtrade-protocol": "/logos/xtrade-protocol.jpg",
  "taco-trade": "/logos/taco-trade.jpg",
  silhouette: "/logos/silhouette.jpg",
  "tread-fi": "/logos/tread-fi.jpg",
  flowbot: "/logos/flowbot.jpg",
  "nautilus-trader": "/logos/nautilus-trader.png",
  blink: "/logos/blink.png",
  blinklabs: "/logos/blinklabs.svg",
  blocksec: "/logos/blocksec.jpg",
  "48club": "/logos/48club.png",
  pancakeswap: "/logos/pancakeswap.png",
  mevblocker: "/logos/mevblocker.svg",

  // ─── Ethereum block builders (bench № 085) ───
  // `other` (aggregate long-tail row) reuses /logos/other.svg above.
  titan: "/logos/titan.png",
  quasar: "/logos/quasar.png",
  eureka: "/logos/eureka.png",
  buildernet: "/logos/buildernet.png",
  beaverbuild: "/logos/beaverbuild.jpg",
  btcs: "/logos/btcs.png",
  bobthebuilder: "/logos/bobthebuilder.jpg",
  vanilla: "/logos/vanilla.svg",

  // ─── Oracles (bench № 082 oracle-freshness) ───
  pyth: "/logos/pyth.jpg",
  redstone: "/logos/redstone.png",

  // ─── Hyperliquid frontends registry expansion (60 → 66, 2026-06-28) ───
  // Identified via on-chain HL referral codes + brand cross-reference
  // (DFS, UNITYWALLET, INVO, MARSGO, BITGETWALLET). See builders.json
  // notes on the HL node for the provenance trail per address.
  "defi-saver": "/logos/defi-saver.jpg",
  unitywallet: "/logos/unitywallet.png",
  invo: "/logos/invo.png",
  marsgo: "/logos/marsgo.jpg",
  "bitget-wallet": "/logos/bitget-wallet.png",

  // ─── RWA yield tokens (bench 089 rwa-yield-accuracy) ───
  usdy: "/logos/usdy.png",
  ousg: "/logos/ousg.png",
  ustb: "/logos/ustb.svg",
  paxg: "/logos/paxg.png",
  buidl: "/logos/buidl.png",
  "syrup-usdc": "/logos/syrup-usdc.png",

  // ─── Wave-6 EVM RPC cluster chains (benches 152-166, 2026-08-04) ───
  boba: "/logos/boba.png",
  xdc: "/logos/xdc.png",
  astar: "/logos/astar.png",
  "oasis-sapphire": "/logos/oasis-sapphire.png",
  "oasis-emerald": "/logos/oasis-emerald.png",
  conflux: "/logos/conflux.png",
  iotex: "/logos/iotex.png",
  harmony: "/logos/harmony.png",
  zircuit: "/logos/zircuit.png",
  plume: "/logos/plume.png",
  corn: "/logos/corn.png",
  vana: "/logos/vana.png",
  gravity: "/logos/gravity.svg",
  "gravity-official": "/logos/gravity.svg",
  "oasis-official": "/logos/oasis-emerald.png",
  "reya-official": "/logos/reya.svg",
  "vana-official": "/logos/vana.png",
  reya: "/logos/reya.svg",
  sanko: "/logos/sanko.png",

  // ─── Wave-6 Cosmos SDK RPC cluster chains (benches 167-183, 2026-08-04) ───
  akash: "/logos/akash.png",
  stargaze: "/logos/stargaze.png",
  stride: "/logos/stride.png",
  juno: "/logos/juno.png",
  kujira: "/logos/kujira.png",
  evmos: "/logos/evmos.png",
  dymension: "/logos/dymension.png",
  persistence: "/logos/persistence.png",
  coreum: "/logos/coreum.png",
  nolus: "/logos/nolus.png",
  archway: "/logos/archway.png",
  nibiru: "/logos/nibiru.png",
  quicksilver: "/logos/quicksilver.png",
  terra: "/logos/terra.png",
  regen: "/logos/regen.png",
  comdex: "/logos/comdex.png",

  // ─── Wave-7 RPC cluster chains (benches 184-199, 2026-08-05) ───
  fantom: "/logos/fantom.png",
  kusama: "/logos/kusama.png",
  hydration: "/logos/hydration.png",
  zetachain: "/logos/zetachain.png",
  haqq: "/logos/haqq.svg",
  etherlink: "/logos/etherlink.png",
  chiliz: "/logos/chiliz.png",
  wemix: "/logos/wemix.png",
  songbird: "/logos/songbird.png",
  "cronos-zkevm": "/logos/cronos-zkevm.png",
  "ethereum-classic": "/logos/ethereum-classic.png",
  telos: "/logos/telos.png",
  pulsechain: "/logos/pulsechain.png",
  warden: "/logos/warden.svg",
  oraichain: "/logos/oraichain.svg",
  peaq: "/logos/peaq.png",

  // ─── Wave-6 Cosmos RPC providers ───
  stavr: "/logos/stavr.png",

  // ─── Stellar Soroban RPC providers (bench № 210) ───
  gateway: "/logos/gateway.svg",
  sorobanrpc: "/logos/sorobanrpc.svg",
  lightsail: "/logos/lightsail.svg",

  // ─── Prediction market venues (bench 277 open interest) ───
  // Eleven of the thirteen rows rendered as initials chips: the cohort
  // went from six venues to seventeen and none of the new ones had
  // appeared on an OCB bench before. Each mark is the protocol's own,
  // fetched once from DeFiLlama's icon CDN and committed rather than
  // hotlinked, like the bench 274 batch above. All eleven are opaque
  // square marks, so none needs a light or dark chip.
  rain: "/logos/rain.webp",
  "predict-fun": "/logos/predict-fun.webp",
  opinion: "/logos/opinion.webp",
  "sport-fun": "/logos/sport-fun.webp",
  augur: "/logos/augur.webp",
  "levr-bet": "/logos/levr-bet.webp",
  predictstreet: "/logos/predictstreet.webp",
  pascal: "/logos/pascal.webp",
  overtime: "/logos/overtime.webp",
  trueo: "/logos/trueo.webp",
  azuro: "/logos/azuro.webp",
};

// Asset-symbol aliases used by perp-fees as chain dimension values.
// Also: provider-slug aliases when two providers share branding (e.g.
// the publicnode-feehistory gas oracle is the same brand as the
// publicnode RPC service).
const ALIASES: Record<string, string> = {
  eth: "ethereum",
  btc: "bitcoin",
  sol: "solana",
  bsc: "bnb",
  // Asset tabs on bench 305 (price-api-accuracy) key the coin by ticker.
  ada: "cardano",
  doge: "dogecoin",
  avax: "avalanche",
  link: "chainlink",
  hypercore: "hyperliquid", // HyperCore is the Hyperliquid trading engine, same brand
  hyperevm: "hyperliquid", // HyperEVM is Hyperliquid's EVM execution layer, same brand
  "hyperliquid-hip3": "hyperliquid", // bench 266 row for builder-deployed HIP-3 dexs
  // The perp cohort keys this venue `gmx-v2` while the brand, the logo file
  // and the product page are all `gmx`; PERP_PRODUCT_SLUGS carries the same
  // mapping for the link. Without this alias logoPath returns null and the
  // row renders with no mark, which is how it shipped.
  "gmx-v2": "gmx",
  "publicnode-feehistory": "publicnode",
  "binance-wallet": "binance", // bench 268 per-chain rows (binance-wallet-bnb…); the spec row is `binance`
  // Same brand split across two HL builder addresses; one logo is enough.
  "metamask-alt": "metamask",

  // Oracle-deviation bench exposes one provider per trading pair (e.g.
  // `btc-usd`). The page describes the underlying asset, so alias each
  // pair slug to the existing chain/asset logo rather than ship a new
  // file. `matic-usd` points at polygon — the chain renamed MATIC to
  // POL in Sep 2024 but the slug + chain logo cover the asset.
  "btc-usd": "bitcoin",
  "eth-usd": "ethereum",
  "sol-usd": "solana",
  "bnb-usd": "bnb",
  "xrp-usd": "xrp",
  "ada-usd": "cardano",
  "doge-usd": "dogecoin",
  "avax-usd": "avalanche",
  "link-usd": "chainlink",
  "matic-usd": "polygon",
  // helius-sender shares brand with the Helius RPC entry
  "helius-sender": "helius",

  // Official-RPC providers reuse the chain's brand mark (RPC capabilities
  // bench distinguishes the chain's own endpoint from third-party RPCs).
  "arbitrum-official": "arbitrum",
  "avalanche-official": "avalanche",
  "optimism-official": "optimism",
  // Long-tail RPC cluster (055-066).
  "sonic-official": "sonic",
  "astar-official": "astar",
  "monad-official": "monad",
  "solana-official": "solana",
  "solana-labs": "solana",
  "polkadot-official": "parity",
  "osmosis-official": "osmosis",
  "hyperliquid-official": "hyperliquid",
  trongrid: "tron",
  "injective-official": "injective",
  "worldchain-official": "world-chain",
  "kaia-official": "kaia",
  "ink-official": "gelato",
  "arc-quicknode": "quicknode",
  "ink-quicknode": "quicknode",
  "morph-quicknode": "quicknode",
  "opbnb-official": "opbnb",
  // Vague-1 chains (2026-07-26, benches 108-111) — paths in RAW above, only aliases here
  "sei-official": "sei",
  "mode-official": "mode",
  "ronin-official": "ronin",
  "immutable-official": "immutable",
  hood: "robinhood",
  coin: "coinbase",
  "megaeth-official": "megaeth",
  "robinhood-official": "robinhood",
  "lighter-rh": "lighter",
  "trade-xyz": "xyz",
  "jupiter-solana": "jupiter",
  "coinbase-international": "coinbase",
  "arc-official": "arc",
  "celo-official": "celo",
  "taiko-official": "taiko",
  "berachain-official": "berachain",
  "zksync-official": "zksync",
  "gnosis-official": "gnosis",
  "moonbeam-official": "moonbeam",
  "unichain-official": "unichain",
  "cronos-official": "cronos",
  "fraxtal-official": "fraxtal",
  "soneium-official": "soneium",
  // RPC wave-2 chains (2026-08-02, benches 121-129)
  "kava-official": "kava",
  "zora-official": "zora",
  "abstract-official": "abstract",
  "apechain-official": "apechain",
  "lisk-official": "lisk",
  "cyber-official": "cyber",
  // RPC wave-3 chains (2026-08-03, benches 130-137)
  "rootstock-official": "rootstock",
  "metis-official": "metis",
  "manta-official": "manta",
  "story-official": "story",
  "morph-official": "morph",
  "moonriver-official": "moonriver",
  "hemi-official": "hemi",
  "bob-official": "bob",
  // RPC wave-4 chains (2026-08-04, benches 138-143)
  "polygon-zkevm-official": "polygon-zkevm",
  "xlayer-official": "xlayer",
  "flare-official": "flare",
  "core-official": "core",
  "fuse-official": "fuse",
  "canto-official": "canto",
  "aurora-official": "aurora",
  "bitlayer-official": "bitlayer",
  "b2-official": "b2",
  glif: "filecoin",

  // Wave-6 RPC cluster official-endpoint aliases (2026-08-04, benches 152-183)
  "stargaze-official": "stargaze",
  "archway-official": "archway",
  "coreum-official": "coreum",
  "conflux-official": "conflux",
  "conflux-global": "conflux",
  unifra: "conflux",
  // Wave-6 extra provider aliases (2026-08-04)
  "boba-replica": "boba",
  "boba-official": "boba",
  "zircuit-official": "zircuit",
  "xdc-erpc": "xdc",
  "xdc-org": "xdc",
  "iotex-mirror": "iotex",
  "iotex-official": "iotex",
  "harmony-s0": "harmony",

  // Wave-7 RPC official-endpoint aliases (2026-08-05, benches 184-199)
  "fantom-official": "fantom",
  "hydration-official": "hydration",
  "haqq-official": "haqq",
  "etherlink-official": "etherlink",
  "chiliz-official": "chiliz",
  "wemix-official": "wemix",
  "cronos-zkevm-official": "cronos-zkevm",
  "telos-official": "telos",
  "pulsechain-official": "pulsechain",
  "warden-official": "warden",
  "orai-official": "oraichain",
  "peaq-official": "peaq",

  // Interlay official node alias → interlay chain logo
  "interlay-official": "interlay",

  // Acala official node aliases → acala chain logo
  "acala-rpc0": "acala",
  "acala-rpc2": "acala",

  // Chihuahua + Fetch.ai official node aliases → chain logo
  "chihuahua-official": "chihuahua",
  "fetchai-official": "fetchhub",
  "shentu-official": "shentu",
  "mantrachain-official": "mantrachain",
  "band-official": "bandchain",
  "cheqd-official": "cheqd",
  "icon-solidwallet": "icon",
  "icon-community": "icon",
  // Nano public node operators (bench 335) → nano chain logo
  natrium: "nano",
  rainstorm: "nano",
  nanoslo: "nano",
  bitrequest: "nano",

  // Non-EVM wave-3 (benches 222-231) — provider-official aliases to chain slug
  "ecadinfra": "tezos",
  "tzbeta": "tezos",
  "tzkt": "tezos",
  // greymass is on both EOS and WAX — no alias so it shows brand chip on both
  "eosnation": "eos",
  "alohaeos": "eos",
  "vechain-foundation": "vechain",
  "vethor-node": "vechain",
  "vechain-energy": "vechain",
  "wavesnodes": "waves",
  "wx-network": "waves",
  "waves-exchange": "waves",
  "eosusa": "wax",
  "waxsweden": "wax",
  "neon-p2p": "neon",
  tcinfra: "tezos",
  "merlin-official": "merlin",
  "viction-official": "viction",
  "viction-rpc2": "viction",
  "thundercore-official": "thundercore",
  thundertoken: "thundercore",
  "oktc-official": "oktc",

  // Bench 284 (AI trading agents). Each row is one lab's model inside Recall's
  // harness, and the arena runs most models twice (fed numbers, fed an image),
  // so eight rows resolve to four marks. Aliasing rather than eight copies is
  // the point: the two rows ARE the same model, and the shared mark says so at
  // a glance. Without this every row rendered as an initials chip, which for
  // "grok 4 chart" and "grok 4 vision" both read "G4".
  "gpt-52-chart": "openai",
  "gpt-52-vision": "openai",
  "opus-45-chart": "anthropic",
  "sonnet-45-vision": "anthropic",
  "gemini-3-pro-chart": "google-deepmind",
  "gemini-3-pro-vision": "google-deepmind",
  "grok-4-chart": "xai",
  "grok-4-vision": "xai",
  // Ten-chain sweep 2026-10-07. Without these the chain's own endpoint
  // renders a blank chip while the third-party rows on the same page are
  // fine, because this table is explicit: nothing strips "-official".
  "katana-official": "katana",
  "superseed-official": "superseed",
  "tempo-official": "tempo",
  "0g-official": "0g",
  "neox-official-1": "neox",
  "neox-official-2": "neox",
  "tac-official": "tac",
  "zigchain-official": "zigchain",
  "agoric-official": "agoric",
  "xpla-official": "xpla",
  "xrplevm-official": "xrplevm",
  // Cold-start cohort on the nine keyed RPC pages (2026-10-08). The same
  // providers and endpoints as the keyed tier, measured on a connection that
  // is never reused, so they need a `-cold` slug to stay distinct from the
  // pooled rows. Without these aliases the rows render initials instead of
  // marks: nothing strips a suffix, this table is explicit. Same mistake as
  // the "-official" slugs earlier today. The twin list lives in
  // providers.ts ALIASES, which also needs a line per cold vendor.
  "getblock-cold": "getblock",
  "quicknode-cold": "quicknode",
  // Bench 313 measures every aggregator at two sell timings, and the
  // schema makes tier a partition of providers, so the second timing is
  // a second row per vendor. Without these each `-same-block` slug
  // builds its own /products page carrying the vendor's title, which is
  // what the cold tier did before its aliases landed.
  "kyberswap-same-block": "kyberswap",
  "paraswap-same-block": "paraswap",
  "lifi-same-block": "lifi",
  "trnch-same-block": "trnch",
  "alchemy-cold": "alchemy",
  "blockmachine-cold": "blockmachine",
  "holosol-cold": "holosol",
  willowkeyed: "willow",
  "willowkeyed-cold": "willow",
  "alchemy-heavy": "alchemy",
  "chainstack-heavy": "chainstack",
  "getblock-heavy": "getblock",
  "quicknode-heavy": "quicknode",
  "dwellir-heavy": "dwellir",
  "blockmachine-heavy": "blockmachine",
  "holosol-heavy": "holosol",
  "willowkeyed-heavy": "willow",
  "chainstack-cold": "chainstack",
  "dwellir-cold": "dwellir",
  "helius-cold": "helius",
  "fluxrpc-cold": "fluxrpc",
  "validationcloud-cold": "validationcloud",
  "validation-cloud": "validationcloud",
  "kraken-por": "kraken",
  "dwellir-unlimited": "dwellir",
  "getblock-dedicated": "getblock",
  "chainstack-dedicated": "chainstack",
  "quicknode-flat-rate": "quicknode",
  "helius-dedicated": "helius",
};

/** The slug whose logo file a given slug actually renders.
 *
 *  Callers that style a mark (the chip sets in provider-logo) must key on
 *  this, not on the raw slug: an alias inherits the FILE, so it has to
 *  inherit the treatment that file needs. "lighter-rh" shipped lighter.svg,
 *  a near-black mark on transparent, with no chip behind it and therefore
 *  invisible on a dark page. */
/** The alias map, exposed for the guard in provider-logo.test.ts that
 *  asserts every alias inherits its target's chip treatment. Not for
 *  callers: use resolveLogoSlug. */
export const LOGO_ALIASES_FOR_TEST: Readonly<Record<string, string>> = ALIASES;

export function resolveLogoSlug(slug: string): string {
  const key = slug.toLowerCase();
  return ALIASES[key] ?? key;
}

export function logoPath(slug: string): string | null {
  return RAW[resolveLogoSlug(slug)] ?? null;
}

/** True when a logo file is registered. Cheap check used by the chip
 * fallback to decide whether to try the `<img>` at all. */
export function hasLogo(slug: string): boolean {
  return logoPath(slug) !== null;
}
