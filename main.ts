// Pump scalp: fresh coins, broad distinct-buyer flow, creator still holding,
// low sell pressure. Fast TP/SL/time exits, trailing runner, one try per mint.
import { createInterface } from 'node:readline';

type Ev = any;
const LAM = 1e9;
interface Coin {
  mint: string; creator: string; bornTs: number; bornSlot: number;
  buyers: Set<string>; sellers: Set<string>;
  buyVol: number; sellVol: number; recent: { ts: number; buy: boolean; sol: number }[];
  creatorSold: boolean; price: number; firstPrice: number; realSol: number;
  trades: number; lastTs: number; complete: boolean;
}
interface Pos { mint: string; entryPrice: number; entryTs: number; peak: number; tokens: bigint; cost: number; }

const coins = new Map<string, Coin>();
const tried = new Set<string>();
const pendingBuy = new Set<string>();
const pendingSell = new Set<string>();
const positions = new Map<string, Pos>();
let seq = 0, orderN = 0, cash = 10 * LAM, nowTs = 0;
const MAX_POS = 5;

function priceOf(vq: string, vt: string): number {
  const q = Number(vq), t = Number(vt);
  return t > 0 ? q / t : 0;
}
function recentFlow(c: Coin, secs: number): { buy: number; sell: number } {
  let buy = 0, sell = 0;
  for (const r of c.recent) if (nowTs - r.ts <= secs) { if (r.buy) buy += r.sol; else sell += r.sol; }
  return { buy, sell };
}

function onEvent(e: Ev): void {
  const ts = Number(e.timestamp ?? 0);
  if (ts > 0) nowTs = Math.max(nowTs, ts);
  if (e.event === 'CreateEvent') {
    if (!coins.has(e.mint)) {
      const p = priceOf(e.virtual_quote_reserves, e.virtual_token_reserves);
      coins.set(e.mint, {
        mint: e.mint, creator: e.creator, bornTs: ts, bornSlot: e.slot,
        buyers: new Set(), sellers: new Set(), buyVol: 0, sellVol: 0, recent: [],
        creatorSold: false, price: p, firstPrice: p, realSol: 0, trades: 0,
        lastTs: ts, complete: false,
      });
    }
    return;
  }
  if (e.event === 'CompleteEvent') {
    const c = coins.get(e.mint); if (c) c.complete = true;
    return;
  }
  if (e.event !== 'TradeEvent') return;
  let c = coins.get(e.mint);
  if (!c) {
    const p = priceOf(e.virtual_quote_reserves, e.virtual_token_reserves);
    c = {
      mint: e.mint, creator: e.creator, bornTs: ts, bornSlot: e.slot,
      buyers: new Set(), sellers: new Set(), buyVol: 0, sellVol: 0, recent: [],
      creatorSold: false, price: p, firstPrice: p, realSol: 0, trades: 0,
      lastTs: ts, complete: false,
    };
    coins.set(e.mint, c);
  }
  const sol = Number(e.quote_amount ?? e.sol_amount ?? 0) / LAM;
  c.trades++; c.lastTs = ts;
  c.price = priceOf(e.virtual_quote_reserves, e.virtual_token_reserves) || c.price;
  c.realSol = Number(e.real_quote_reserves ?? e.real_sol_reserves ?? 0) / LAM;
  if (e.is_buy) { c.buyers.add(e.user); c.buyVol += sol; }
  else {
    c.sellers.add(e.user); c.sellVol += sol;
    if (e.user === c.creator || e.user === e.creator) c.creatorSold = true;
  }
  c.recent.push({ ts, buy: !!e.is_buy, sol });
  if (c.recent.length > 400) c.recent.splice(0, c.recent.length - 400);
}

function entryScore(c: Coin): number {
  const age = nowTs - c.bornTs;
  if (age < 5 || age > 120) return -1;                // very young only
  if (c.complete || c.creatorSold) return -1;          // creator must not have sold
  if (c.realSol < 1.3) return -1;                      // 1% order cap must clear 0.01 SOL
  if (c.buyers.size < 12) return -1;                   // broad distinct-wallet flow
  if (c.trades < 15) return -1;
  const f = recentFlow(c, 30);
  if (f.buy < 0.5) return -1;                         // real money arriving
  if (f.sell > 0.20 * f.buy) return -1;                // low sell pressure
  if (c.sellVol > 0.30 * c.buyVol) return -1;
  const run = c.firstPrice > 0 ? c.price / c.firstPrice : 1;
  if (run < 1.08 || run > 2.2) return -1;              // moving, not already parabolic
  // breadth + flow dominance, penalise age and sell share
  return c.buyers.size * 1.6 + f.buy * 4 - f.sell * 6 - age * 0.05
    + Math.min(run - 1, 0.8) * 6;
}

function decide(batch: Ev): any[] {
  const orders: any[] = [];
  // sync account / fills
  cash = Number(batch.account?.cash_lamports ?? cash);
  for (const f of batch.fills ?? []) {
    if (f.side === 'buy') {
      pendingBuy.delete(f.mint);
      if (f.status === 'filled' && BigInt(f.token_amount) > 0n) {
        const cost = Number(f.quote_lamports);
        positions.set(f.mint, {
          mint: f.mint, entryPrice: cost / Number(f.token_amount),
          entryTs: nowTs, peak: cost / Number(f.token_amount),
          tokens: BigInt(f.token_amount), cost,
        });
      }
    } else {
      pendingSell.delete(f.mint);
      if (f.status === 'filled') positions.delete(f.mint);
    }
  }
  for (const m of batch.marks ?? []) {
    const c = coins.get(m.mint);
    if (c) { c.price = priceOf(m.virtual_quote_reserves, m.virtual_token_reserves) || c.price; c.realSol = Number(m.real_quote_reserves) / LAM; }
  }
  const held = new Set<string>((batch.account?.positions ?? []).map((p: any) => p.mint));
  for (const mint of [...positions.keys()]) if (!held.has(mint) && !pendingBuy.has(mint)) positions.delete(mint);

  // ---- exits first
  for (const p of batch.account?.positions ?? []) {
    if (pendingSell.has(p.mint)) continue;
    const pos = positions.get(p.mint);
    const c = coins.get(p.mint);
    if (!pos || !c || c.price <= 0) continue;
    pos.tokens = BigInt(p.token_amount);
    const ret = c.price / pos.entryPrice - 1;
    if (c.price > pos.peak) pos.peak = c.price;
    const peakRet = pos.peak / pos.entryPrice - 1;
    const heldSecs = nowTs - pos.entryTs;
    const f = recentFlow(c, 15);
    let exit = false;
    if (ret >= 0.09) exit = true;                                   // take profit, net of ~2.5% round-trip fees
    else if (ret <= -0.055) exit = true;                             // stop loss
    else if (peakRet >= 0.11 && c.price <= pos.peak * 0.955) exit = true; // trailing runner
    else if (c.creatorSold) exit = true;                             // creator dumping
    else if (heldSecs >= 20 && f.sell > f.buy * 1.6 && f.sell > 0.15) exit = true; // flow flip
    else if (heldSecs >= 45) exit = true;                            // time stop
    if (exit && pos.tokens > 0n) {
      orders.push({ side: 'sell', client_id: `s${++orderN}`, mint: p.mint, token_amount: pos.tokens.toString(), max_slippage_bps: 1500 });
      pendingSell.add(p.mint);
    }
  }

  // ---- entries
  const openCount = held.size + pendingBuy.size;
  if (openCount < MAX_POS && orders.length < 14) {
    const cands: { c: Coin; s: number }[] = [];
    for (const c of coins.values()) {
      if (tried.has(c.mint) || held.has(c.mint) || pendingBuy.has(c.mint)) continue;
      const s = entryScore(c);
      if (s > 0) cands.push({ c, s });
    }
    cands.sort((a, b) => b.s - a.s || (a.c.mint < b.c.mint ? -1 : 1));
    let slots = MAX_POS - openCount;
    for (const { c } of cands) {
      if (slots <= 0 || orders.length >= 15) break;
      // size: 0.85% of real reserve (under 1% cap), capped, must clear 0.01 SOL round-trip bar
      let spend = Math.min(0.05 * LAM, 0.0085 * c.realSol * LAM, cash * 0.25);
      if (spend < 0.012 * LAM) continue;
      spend = Math.floor(spend);
      orders.push({ side: 'buy', client_id: `b${++orderN}`, mint: c.mint, quote_lamports: String(spend), max_slippage_bps: 1200 });
      tried.add(c.mint); pendingBuy.add(c.mint); slots--; cash -= spend;
    }
  }
  // prune stale coins to bound memory
  if (coins.size > 6000) {
    for (const [mint, c] of coins) {
      if (nowTs - c.lastTs > 600 && !held.has(mint)) coins.delete(mint);
      if (coins.size <= 4000) break;
    }
  }
  return orders;
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line: string) => {
  const t = line.trim(); if (!t) return;
  let msg: Ev; try { msg = JSON.parse(t); } catch { return; }
  if (msg.type === 'hello') { cash = Number(msg.capital?.lamports ?? cash); return; }
  if (msg.type === 'done') { rl.close(); return; }
  if (msg.type === 'batch') {
    seq = msg.seq;
    for (const e of msg.events ?? []) onEvent(e);
    const orders = decide(msg);
    process.stdout.write(JSON.stringify({ type: 'reply', seq, orders }) + '\n');
  }
});
