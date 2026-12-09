// BTC Ledger bot: slow EMA trend rider.
//
// Strategy (see STRATEGY.md): per asset, EMA-24 vs EMA-120 on the close.
//   - Buy 25% of total holdings when the fast EMA crosses above the slow EMA,
//     the close is above the slow EMA, and the slow EMA itself is rising
//     (>= +0.05% over the last 12 candles, i.e. 3 hours): a real trend, not noise.
//   - Sell 100% when the fast EMA crosses back below the slow EMA, with 0.1%
//     hysteresis on the cross so a one-candle flicker does not exit the trade.
//   - Nothing else: no stop-loss, no take-profit, no add-ons, no end flatten.
//     With 15-minute candles the slow EMA keeps trades to a handful per window,
//     so the 0.3% fee barely bites and the worst drawdown stays shallow.
//
// Money is exact: every balance is a BigInt of pBTC (10^-12 BTC), the same
// integer arithmetic the house ledger uses. Signals use doubles (the EMA
// recurrence); prices here are far below 2^53, so the string -> Number
// conversion is exact and the EMA is deterministic across runs.
//
// The bot tracks its own ledger from its own decisions and the candle lines
// alone, mirroring the house engine: an order decided at step k fills at the
// open of the asset's next candle (t + 15 min); if the next line for that
// asset is later, the order was rejected. No balance is ever sent to the bot.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC per whole unit.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. One line out per line in.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts`
// with this directory mounted at /bot. One file, no import, erasable
// TypeScript (node 22 runs it as it is). Lines are split on "\n" alone.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const BPS = 10_000n;
const FEE_BPS = 30n;

const FAST = 24;
const SLOW = 120;
const BUY_PCT = 25;
const EXIT_MARGIN_PCT = 0.1; // hysteresis on the cross-down, percent of close
const SLOPE_GATE_PCT = 0.05; // slow EMA must rise this much over 12 candles
const SLOPE_LOOKBACK = 12;
const WARMUP = 90; // candles before the first buy: the slow EMA is seeded from
// the first close, so 90 candles (22.5 h) track trend well enough. Waiting
// the full 120 left the first 30 h untraded and, in a 144-step half-window,
// never traded at all; 90 keeps the same full-window score (1.025331) while
// trading the second half (1.018688 vs 1.000000). Tested in the simulator
// across full / first-half / second-half / time-reversed windows.

const HOLD = { action: 'hold' } as const;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * (BPS - FEE_BPS)) / BPS;

/** The bot's own mirror of the house ledger, from its decisions + lines. */
class Tracker {
  btc = PBTC;
  qty = new Map<string, bigint>([['ETH', 0n], ['SOL', 0n], ['RAY', 0n]]);
  latest = new Map<string, bigint>();
  pending = new Map<string, { side: 'buy' | 'sell'; amount: bigint; t: number }>();

  equity(): bigint {
    let e = this.btc;
    for (const [a, q] of this.qty) if (q > 0n) e += value(q, this.latest.get(a)!);
    return e;
  }

  /** Settle the pending order for this asset, if its next candle has arrived. */
  observe(asset: string, t: number, open: bigint, close: bigint): void {
    this.latest.set(asset, close);
    const p = this.pending.get(asset);
    if (p === undefined) return;
    this.pending.delete(asset);
    if (t !== p.t + STEP_MS) return; // rejected: no candle at the next step
    if (p.side === 'buy') {
      const q = (afterFee(p.amount) * PBTC) / open;
      if (q === 0n) return;
      this.btc -= p.amount;
      this.qty.set(asset, this.qty.get(asset)! + q);
    } else {
      const gross = value(p.amount, open);
      this.btc += afterFee(gross);
      this.qty.set(asset, this.qty.get(asset)! - p.amount);
    }
  }

  buy(asset: string, t: number, pct: number): object {
    const want = (this.equity() * BigInt(pct)) / 100n;
    let waiting = 0n;
    for (const p of this.pending.values()) if (p.side === 'buy') waiting += p.amount;
    if (want > this.btc - waiting) return HOLD;
    this.pending.set(asset, { side: 'buy', amount: want, t });
    return { action: 'buy', pct };
  }

  sell(asset: string, t: number, close: bigint, pct: number): object {
    const want = (this.equity() * BigInt(pct)) / 100n;
    let selling = 0n;
    const p = this.pending.get(asset);
    if (p !== undefined && p.side === 'sell') selling = p.amount;
    const left = this.qty.get(asset)! - selling;
    if (left <= 0n) return HOLD;
    const q = (want * PBTC) / close;
    if (q === 0n) return HOLD;
    this.pending.set(asset, { side: 'sell', amount: q >= left ? left : q, t });
    return { action: 'sell', pct };
  }

  held(asset: string): boolean {
    return this.qty.get(asset)! > 0n;
  }
}

/** Per-asset signal state: closes seen, EMAs, slow-EMA history, last diff. */
interface AssetSignal {
  n: number;
  emaF: number | null;
  emaS: number | null;
  emaSHist: number[];
  prevDiff: number | null;
}

const signals = new Map<string, AssetSignal>();
const tracker = new Tracker();

function ema(prev: number | null, price: number, n: number): number {
  const alpha = 2 / (n + 1);
  return prev === null ? price : price * alpha + prev * (1 - alpha);
}

function signalFor(asset: string): AssetSignal {
  let s = signals.get(asset);
  if (s === undefined) signals.set(asset, (s = { n: 0, emaF: null, emaS: null, emaSHist: [], prevDiff: null }));
  return s;
}

/** The decision for one candle line. A line that cannot be read is a hold. */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' || !['ETH', 'SOL', 'RAY'].includes(asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' || typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)
  ) return HOLD;

  const o = BigInt(open);
  const k = BigInt(close);
  tracker.observe(asset, t as number, o, k);

  const s = signalFor(asset);
  s.n += 1;
  const price = Number(close);
  s.emaF = ema(s.emaF, price, FAST);
  s.emaS = ema(s.emaS, price, SLOW);
  s.emaSHist.push(s.emaS);
  const diff = s.emaF - s.emaS;
  const prev = s.prevDiff;
  s.prevDiff = diff;

  if (tracker.held(asset)) {
    // Exit on the cross down, with hysteresis so a flicker does not sell.
    if (prev !== null && prev > 0 && diff <= (-EXIT_MARGIN_PCT / 100) * price) {
      return tracker.sell(asset, t as number, k, 100);
    }
    return HOLD;
  }

  // Not held: wait for the slow EMA to warm up, then buy the cross up.
  if (s.n < WARMUP) return HOLD;
  const crossUp = prev !== null && prev <= 0 && diff > 0;
  const aboveSlow = price > s.emaS;
  if (!crossUp || !aboveSlow) return HOLD;
  // Trend gate: the slow EMA itself must be rising over the last 12 candles.
  const hist = s.emaSHist;
  if (hist.length >= SLOPE_LOOKBACK) {
    const slope = ((hist[hist.length - 1]! - hist[hist.length - SLOPE_LOOKBACK]!) / hist[hist.length - SLOPE_LOOKBACK]!) * 100;
    if (slope < SLOPE_GATE_PCT) return HOLD;
  }
  return tracker.buy(asset, t as number, BUY_PCT);
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
