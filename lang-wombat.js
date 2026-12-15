"use strict";
// WOMBAT: the language of the Working Wombat Challenge (a busy beaver for WHILE + LOOP programs):
// a program without inputs that terminates with the largest possible value of its OUTPUT variable,
// for a given size (number of statements).
// It is WHILE + LOOP (lang-while.js) without procedures and without inputs, over the natural
// numbers (x - 1 stops at 0); all variables start at 0. Its interpreter computes many loops at once
// (acceleration, below), with the same result and the same number of steps as step by step.

// The symbols of WOMBAT programs (no operators of contracts or other languages).
const WOMBAT_SYMBOLS = [":=", "!=", "<>", "+", "-", "(", ")", "{", "}", ";", "="];
const WOMBAT_OPTIONS = { noProcedures: true, noInputs: true, allZero: true, symbols: WOMBAT_SYMBOLS };
const WOMBAT_TIME_LIMIT = 5000; // ms: no step limit, but every run stops after 5 s

/** The size of a program: the number of statements, with loop bodies (a loop counts 1, plus its body). */
function wombatSize(stmts) {
  return stmts.reduce((n, s) => n + 1 + (s.body ? wombatSize(s.body) : 0), 0);
}

// ---------------------------------------------------------------- acceleration
//
// When a loop is reached, the interpreter tries to summarize one iteration as an affine map: every
// variable afterwards is c + a1·v1 + … + ak·vk (natural coefficients a, any integer c) of the values
// v before it. The step counter is a variable of the map, too (STEPS), so steps stay exact. Then
//   LOOP (x) with n = x iterations  applies the n-th power of the map (by repeated squaring), and
//   WHILE (x != 0)                  the same with n = x, if one iteration decreases x by exactly 1.
// What makes summaries possible:
//   - Variables that the loop body never assigns keep their value meanwhile: they are constants.
//   - Inner loops are summarized, too: with a constant count by a power of their map; with another
//     count n (an affine expression) if their iteration only adds constants: then it adds n times them.
//   - x - 1 stops at 0, which is not affine: it is only summarized where x >= 1 is certain, i.e.
//     where the constant c of x is >= 1 (all a and all values are >= 0), or where x is exactly 0.
//     In WHILE (x != 0) { … } the body starts with x >= 1: there x is written as x^ + 1 (x^ >= 0).
// If a loop cannot be summarized, it runs iteration by iteration, and its inner loops are tried
// again each time. A WHILE whose x can never become 0 again is reported at once.

const STEPS = "#steps";           // the step counter, as a variable of the summaries
// Larger numbers stop the program (about 315 000 decimal digits). Firefox allows at most 2^20 bits
// per BigInt, so this stays below that, and products are checked before they are computed (aMul).
const WOMBAT_MAX_BITS = (1 << 20) - 256;

/** A loop cannot be summarized (only used inside the summarizer). */
class NoSummary extends Error {}

// Affine expressions { c: BigInt, t: Map(variable → coefficient, never 0) }.
const aConst = c => ({ c, t: new Map() });
const aVar = v => ({ c: 0n, t: new Map([[v, 1n]]) });
const aPlus = (e, k) => ({ c: e.c + k, t: e.t });
const aIsConst = e => e.t.size === 0;
const aIsVar = (e, v) => e.c === 0n && e.t.size === 1 && e.t.get(v) === 1n;

/** e + k·f */
function aAdd(e, f, k = 1n) {
  const t = new Map(e.t);
  for (const [v, a] of f.t) {
    const b = (t.get(v) ?? 0n) + aMul(k, a);
    if (b === 0n) t.delete(v); else t.set(v, b);
  }
  return { c: e.c + aMul(k, f.c), t };
}

/** e with every variable u replaced by the expression s(u). */
function aSubst(e, s) {
  let r = aConst(e.c);
  for (const [u, a] of e.t) r = aAdd(r, s(u), a);
  return r;
}

function aEval(e, env) {
  let r = e.c;
  for (const [u, a] of e.t) r += aMul(a, env.get(u) ?? 0n);
  return r;
}

/** An upper bound of the number of bits (exact for numbers below 2^53, else up to 3 more). */
const bits = n => {
  if (n < 0n) n = -n;
  return n < 9007199254740992n ? Math.ceil(Math.log2(Number(n) + 1)) : n.toString(16).length * 4;
};

const tooLarge = () => Object.assign(
  new LangError(`the numbers become too large to compute exactly (more than ${Math.floor(WOMBAT_MAX_BITS * Math.log10(2))} digits)`),
  { tooLarge: true });

/** Stop when numbers get too large (they could take very long, or use up the memory). */
function checkSize(n) {
  if (bits(n) > WOMBAT_MAX_BITS) throw tooLarge();
  return n;
}

/** a·b, but stop before the product could get too large (it has at most bits(a) + bits(b) bits). */
function aMul(a, b) {
  if (a === 0n || b === 0n) return 0n;
  if (bits(a) + bits(b) > WOMBAT_MAX_BITS) throw tooLarge();
  return a * b;
}

let wombatCtx = null; // the run in progress, for the time limit during long computations

function checkTime() {
  if (wombatCtx && Date.now() > wombatCtx.deadline)
    throw new StepLimitError(`no result after ${wombatCtx.timeLimit / 1000} s (time limit reached)`);
}

// Summaries: Map(variable → affine expression over the values before); other variables unchanged.

/** First F, then G. */
function sThen(F, G) {
  checkTime();
  const before = u => F.get(u) ?? aVar(u);
  const R = new Map(F);
  for (const [v, e] of G) {
    const r = aSubst(e, before);
    checkSize(r.c);
    for (const a of r.t.values()) checkSize(a);
    R.set(v, r);
  }
  return R;
}

/** F applied n times (n >= 0). */
function sPower(F, n) {
  let R = new Map(), B = F;
  for (;;) {
    if (n & 1n) R = sThen(R, B);
    n >>= 1n;
    if (n === 0n) return R;
    B = sThen(B, B);
  }
}

/** If F only adds constants (v ↦ v + a), the map v → a; else null. */
function sTranslation(F) {
  const T = new Map();
  for (const [v, e] of F) {
    if (e.t.size !== 1 || e.t.get(v) !== 1n) return null;
    T.set(v, e.c);
  }
  return T;
}

/** The variable of a loop: LOOP (x), WHILE (x != 0). */
const counter = s => s.type === "loop" ? s.x : s.x.var;

/** The variables assigned in the statements (also in loop bodies). */
function assignedIn(stmts, set = new Set()) {
  for (const s of stmts) {
    if (s.type === "assign") set.add(s.x);
    else assignedIn(s.body, set);
  }
  return set;
}

/**
 * Execute statements symbolically: S maps variables to their value as an expression over the
 * values at the start of the summarized loop iteration. `sym` = { env, assigned }: variables not in
 * `assigned` keep their current value env throughout. Returns the new S; throws NoSummary.
 */
function symExec(stmts, S, sym) {
  const get = v => S.get(v) ?? (sym.assigned.has(v) ? aVar(v) : aConst(sym.env.get(v) ?? 0n));
  const tick = () => S.set(STEPS, aPlus(get(STEPS), 1n));
  for (const s of stmts) {
    if (s.type === "assign") {
      tick();
      const e = get(s.x);
      if (s.y === null) S.set(s.x, aConst(0n));
      else if (s.op === "+") S.set(s.x, aPlus(e, 1n));
      else if (e.c >= 1n) S.set(s.x, aPlus(e, -1n));   // certainly >= 1: exact
      else if (!(aIsConst(e) && e.c === 0n)) throw new NoSummary(); // 0 - 1 = 0 is fine, else unknown
    } else {
      const n = get(counter(s)); // LOOP: the number of iterations; WHILE: as well, if x counts down by 1
      if (aIsConst(n) && n.c === 0n) { // certainly no iteration
        if (s.type === "while") tick();
        continue;
      }
      const G =s.type === "loop" ? loopIteration(s.body, sym) : whileIteration(s, sym);
      if (!G) throw new NoSummary();
      if (aIsConst(n)) S = sThen(S, sPower(G, n.c));
      else {
        const T = sTranslation(G);
        if (!T) throw new NoSummary();
        for (const [v, a] of T) S.set(v, aAdd(get(v), n, a)); // n iterations add n·a
      }
      if (s.type === "while") tick(); // the last test, x = 0
    }
  }
  return S;
}

/** One iteration of LOOP: a step, then the body. */
function loopIteration(body, sym) {
  return symExec(body, new Map([[STEPS, aPlus(aVar(STEPS), 1n)]]), sym);
}

let hatCount = 0;

/**
 * One iteration of WHILE (x != 0), if it decreases x by exactly 1: the test (a step), then the body,
 * starting with x >= 1. Returns null if x is decreased otherwise, or { nonTerminating: true } if x
 * is certainly >= 1 after every iteration.
 */
function whileIteration(s, sym, top = false) {
  const c = counter(s);
  const hat = `^${c}${++hatCount}`; // c = c^ + 1 at the start of the body
  const start = new Map([[STEPS, aPlus(aVar(STEPS), 1n)], [c, aPlus(aVar(hat), 1n)]]);
  const S = symExec(s.body, start, { ...sym, assigned: new Set([...sym.assigned, c]) });
  const x = S.get(c);
  if (!aIsVar(x, hat)) {
    if (top && x.c >= 1n) return { nonTerminating: true };
    return null;
  }
  const back = u => u === hat ? aPlus(aVar(c), -1n) : aVar(u); // c^ = c - 1
  return new Map([...S].map(([v, e]) => [v, aSubst(e, back)]));
}

/** Try to summarize; null if not possible. */
function trySummary(f) {
  try { return f(); } catch (e) { if (e instanceof NoSummary) return null; throw e; }
}

/** Apply a summary to the variables (all new values from the old ones). */
function applySummary(F, env) {
  const values = [...F].map(([v, e]) => [v, checkSize(aEval(e, env))]);
  for (const [v, x] of values) env.set(v, x);
}

/** Execute statements, with accelerated loops where possible. env includes STEPS. */
function execWombat(stmts, env, ctx) {
  for (const s of stmts) {
    if (s.type === "assign") {
      tick(ctx);
      const v = env.get(s.x);
      env.set(s.x, s.y === null ? 0n : s.op === "+" ? v + 1n : v > 0n ? v - 1n : 0n); // x = 0, x + 1, x - 1
      continue;
    }
    const sym = { env, assigned: new Set([...assignedIn(s.body), STEPS]) };
    if (s.type === "loop") {
      const n = env.get(s.x); // fixed at the start
      if (n === 0n) continue;
      const G = trySummary(() => loopIteration(s.body, sym));
      if (G) { applySummary(sPower(G, n), env); continue; }
      for (let i = 0n; i < n; i++) {
        tick(ctx);
        execWombat(s.body, env, ctx);
      }
    } else { // while
      const c = counter(s);
      if (env.get(c) !== 0n) {
        const G = trySummary(() => whileIteration(s, sym, true));
        if (G?.nonTerminating)
          throw new LangError(`the program does not terminate: in WHILE (${c} != 0), ${c} is never 0 again`, s.line);
        if (G) {
          applySummary(sPower(G, env.get(c)), env);
          env.set(STEPS, env.get(STEPS) + 1n); // the last test
          continue;
        }
      }
      for (;;) {
        tick(ctx);
        if (env.get(c) === 0n) break;
        execWombat(s.body, env, ctx);
      }
    }
  }
}

// ---------------------------------------------------------------- estimate
//
// Next to the exact evaluation, an estimate: it computes exactly as long as the numbers stay below
// the limit, and beyond it with approximate numbers LN = { h, x }, standing for 2^2^…^2^x (h times
// 2^) with a floating-point x (canonical: h = 0 and 0 <= x < 2^1023, or h >= 1 and 1023 <= x < 2^1023;
// h is a floating-point number, too, so towers can be very high).
// A loop whose summary would become too large runs a few iterations, recognizes how each variable
// grows, and extrapolates to all iterations: by +d each time (also quadratically), by +d each time
// at a logarithmic level (e.g. doubling: log2 grows by 1), or by one level of the tower each time.
// The result is an estimate, not a bound: it can be wrong where a loop changes its behaviour after
// the iterations that were looked at.

const LN_TOP = 2 ** 1023, LN_LOW = 1023, LOG10_2 = Math.log10(2);
const EST_DIRECT = 64;          // loops with at most this many iterations run without extrapolation
const EST_MAX_ITER = 40;        // iterations to look at before giving up
const EST_MAX_WHILE = 100000;   // WHILE loops without a known count: at most this many iterations
const EST_TIME = 1000;          // ms (after the exact evaluation)

/** No estimate possible (only used inside the estimate). */
class NoEstimate extends Error {}

function lnNorm(h, x) {
  if (!(x >= 0)) x = 0;
  if (!Number.isFinite(h) || x === Infinity) throw new NoEstimate("beyond");
  while (x >= LN_TOP) { x = Math.log2(x); h++; }
  while (h >= 1 && x < LN_LOW) { x = 2 ** x; h--; }
  return { h, x };
}

/** An exact number (BigInt) as LN. */
function lnFromBig(n) {
  const hex = n.toString(16), b = (hex.length - 1) * 4 + Math.floor(Math.log2(parseInt(hex[0], 16))) + 1;
  if (b <= 1000) return { h: 0, x: Number(n) };
  return lnNorm(1, (b - 53) + Math.log2(Number(n >> BigInt(b - 53))));
}

const isBig = v => typeof v === "bigint";
const lnOf = v => isBig(v) ? lnFromBig(v) : v;
const lnCmp = (a, b) => a.h !== b.h ? a.h - b.h : a.x - b.x;
const lnZero = { h: 0, x: 0 };

function lnLog2(a) {
  return a.h >= 1 ? lnNorm(a.h - 1, a.x) : { h: 0, x: Math.log2(a.x) }; // may be negative for h = 0
}

function lnExp2(a) {
  if (a.h >= 1) return lnNorm(a.h + 1, a.x);
  return a.x >= LN_LOW ? lnNorm(1, a.x) : lnNorm(0, 2 ** a.x);
}

function lnAdd(a, b) {
  if (lnCmp(a, b) < 0) [a, b] = [b, a];
  if (b.h === 0 && b.x === 0) return a;
  if (a.h === 0) return lnNorm(0, a.x + b.x);
  if (a.h === 1) {
    const diff = (b.h === 0 ? Math.log2(b.x) : b.x) - a.x;
    return diff < -60 ? a : lnNorm(1, a.x + Math.log2(1 + 2 ** diff));
  }
  return a; // the smaller one does not matter
}

function lnMul(a, b) {
  if ((a.h === 0 && a.x === 0) || (b.h === 0 && b.x === 0)) return lnZero;
  if (a.h === 0 && b.h === 0 && a.x * b.x < LN_TOP) return { h: 0, x: a.x * b.x };
  const la = lnLog2(a), lb = lnLog2(b); // log2 of the product: la + lb
  let sum;
  if (la.h === 0 && lb.h === 0) sum = { h: 0, x: la.x + lb.x };
  else if (la.h === 0 && la.x < 0) sum = lb; // a < 1: hardly changes b
  else if (lb.h === 0 && lb.x < 0) sum = la;
  else sum = lnAdd(la, lb);
  return lnExp2(sum);
}

// Numbers of the estimate: exact (BigInt, below the limit) or approximate (LN, above it).
function hyAdd(a, b) {
  if (isBig(a) && isBig(b)) { const s = a + b; return bits(s) > WOMBAT_MAX_BITS ? lnFromBig(s) : s; }
  return lnAdd(lnOf(a), lnOf(b));
}

function hyMul(a, b) {
  if (isBig(a) && isBig(b)) {
    if (a === 0n || b === 0n) return 0n;
    if (bits(a) + bits(b) <= WOMBAT_MAX_BITS) return a * b;
  }
  return lnMul(lnOf(a), lnOf(b));
}

const hyIsZero = v => isBig(v) && v === 0n;
const hyEqual = (a, b) => isBig(a) && isBig(b) ? a === b : !isBig(a) && !isBig(b) && lnCmp(a, b) === 0;

/** log2 applied `level` times, as a floating-point number, or NaN. */
function levelValue(v, level) {
  let l = lnOf(v);
  for (let i = 0; i < level; i++) {
    if (l.h === 0 && l.x <= 0) return NaN;
    l = lnLog2(l);
  }
  return l.h === 0 ? l.x : NaN;
}

const nearlyEqual = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b)) + 1e-12;

/** How a variable grows, from its values after successive iterations (oldest first); or null. */
function growth(vals) {
  const last = vals[vals.length - 1];
  if (vals.every(v => hyEqual(v, last))) return { kind: "same" };
  if (vals.every(isBig)) {
    const d = vals.slice(1).map((v, i) => v - vals[i]);
    if (d.every(x => x === d[0])) return { kind: "linear", d: d[0] };
    const dd = d.slice(1).map((x, i) => x - d[i]);
    if (dd.length >= 3 && dd.every(x => x === dd[0])) return { kind: "quadratic", d: d[d.length - 1], dd: dd[0] };
  }
  for (let level = 1; level <= 3; level++) {
    const L = vals.map(v => levelValue(v, level));
    if (!L.every(Number.isFinite)) continue;
    const e = L.slice(1).map((x, i) => x - L[i]);
    if (e.every(x => x > 0 && nearlyEqual(x, e[e.length - 1]))) return { kind: "level", level, L: L[L.length - 1], e: e[e.length - 1] };
  }
  if (vals.every(v => !isBig(v))) {
    const dh = vals.slice(1).map((v, i) => v.h - vals[i].h);
    if (dh[0] >= 1 && dh.every(x => x === dh[0]) && vals.every(v => nearlyEqual(v.x, last.x))) return { kind: "tower", dh: dh[0] };
  }
  return null;
}

/** The value after R more iterations of growth g, from v. */
function extrapolate(g, v, R) {
  const Rn = isBig(R) ? R : null;
  switch (g.kind) {
    case "same": return v;
    case "linear":
    case "quadratic": {
      const dd = g.kind === "quadratic" ? g.dd : 0n;
      if (g.d < 0n || dd < 0n) { // decreasing: stops at 0 (x - 1 = 0 for x = 0), estimated
        if (Rn === null) return 0n;
        const r = v + Rn * g.d + dd * Rn * (Rn + 1n) / 2n;
        return r > 0n ? r : 0n;
      }
      // v + R·d + dd·R(R+1)/2
      let r = hyAdd(v, hyMul(R, g.d));
      if (dd > 0n) r = hyAdd(r, hyMul(dd, isBig(R) ? R * (R + 1n) / 2n : lnMul(R, R)));
      return r;
    }
    case "level": { // the level-th logarithm grows by e per iteration
      let l = lnAdd({ h: 0, x: Math.max(g.L, 0) }, lnMul(lnOf(R), { h: 0, x: g.e }));
      for (let i = 0; i < g.level; i++) l = lnExp2(l);
      return l;
    }
    case "tower": { // one more level (or dh more) per iteration
      const r = isBig(R) ? Number(R) : R.h === 0 ? R.x : Infinity;
      return lnNorm(v.h + r * g.dh, v.x);
    }
  }
}

function estTime(st) {
  if (Date.now() > st.deadline) throw new NoEstimate("time");
}

/** log2 of a positive exact number, as a floating-point number. */
const log2Big = n => lnFromBig(n).h === 0 ? Math.log2(Number(n)) : lnFromBig(n).x;

/**
 * Apply the n-th power of the affine summary G to env, approximately (`skip`: a variable not to
 * set). The powers G^(2^k) are computed exactly as long as they stay below the limit; for a larger n,
 * each coefficient is extrapolated from how it grows with k: exponentially (2^(r·m) for m = 2^k
 * iterations) or polynomially (m^d). False if it grows otherwise.
 */
function estimatePower(G, n, env, skip = null) {
  G = new Map(G);
  G.delete(STEPS);
  if (skip !== null) G.delete(skip);
  const powers = [G]; // powers[k] = G^(2^k)
  try {
    while (powers.length < 64 && !(isBig(n) && 1n << BigInt(powers.length - 1) > n))
      powers.push(sThen(powers[powers.length - 1], powers[powers.length - 1]));
  } catch (e) { if (!e.tooLarge) throw e; }
  const K = powers.length - 1;
  let P = null; // the power itself, if n is small enough for it
  if (isBig(n) && n < 1n << BigInt(K + 1)) {
    P = new Map();
    for (let k = 0; k <= K; k++) if ((n >> BigInt(k)) & 1n) P = sThen(P, powers[k]);
  } else if (K < 3) return false;
  const coefficient = (Q, v, u) => { const e = Q.get(v); return u === null ? e.c : e.t.get(u) ?? 0n; };
  /** The coefficient (u: variable, or null for the constant) of G^n, exactly or estimated. */
  const estimate = (v, u) => {
    if (P) return coefficient(P, v, u);
    const a = [K - 2, K - 1, K].map(k => coefficient(powers[k], v, u));
    if (a.every(x => x === a[2])) return a[2];
    if (a.some(x => x <= 0n)) return 0n; // negative constants (from x - 1): left out, estimated
    const l = a.map(log2Big), m = 2 ** K;
    if (nearlyEqualTo(l[2], 2 * l[1], 1e-2) && nearlyEqualTo(l[1], 2 * l[0], 1e-2)) // exponential: 2^(r·n)
      return lnExp2(lnMul(lnOf(n), { h: 0, x: l[2] / m }));
    const d = l[2] - l[1];
    if (nearlyEqualTo(d, l[1] - l[0], 1e-2)) { // polynomial: a_K · (n / m)^d
      const logN = lnLog2(lnOf(n));
      const lg = lnAdd(lnMul(logN, { h: 0, x: d }), { h: 0, x: Math.max(0, l[2] - d * K) });
      return lnExp2(lg);
    }
    throw new NoEstimate("unknown growth");
  };
  const values = [...G.keys()].map(v => {
    let r = estimate(v, null);
    if (isBig(r) && r < 0n) r = 0n;
    for (const u of new Set([...G.get(v).t.keys(), ...(P ?? powers[K]).get(v).t.keys()]))
      r = hyAdd(r, hyMul(estimate(v, u), env.get(u) ?? 0n));
    return [v, r];
  });
  for (const [v, x] of values) env.set(v, x);
  return true;
}

const nearlyEqualTo = (a, b, rel) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b));

/** All variables as unknowns: summaries that do not depend on the current values. */
const genericSym = env => ({ env: new Map(), assigned: new Set([...env.keys()]) });

/** Run `body` n times (n exact or approximate), extrapolating if there are many iterations. */
function estimateLoop(n, body, env, st) {
  if (isBig(n) && n <= BigInt(EST_DIRECT)) {
    for (let i = 0n; i < n; i++) { estTime(st); execEstimate(body, env, st); }
    return;
  }
  // an affine summary: its n-th power
  const G = trySummary(() => loopIteration(body, genericSym(env)));
  if (G && estimatePower(G, n, env)) { st.approximate = true; return; }
  // else: look at some iterations and extrapolate
  const vars = [...assignedIn(body)];
  const history = [];
  for (let i = 0n; ; i++) {
    if (isBig(n) && i >= n) return;
    history.push(vars.map(v => env.get(v)));
    if (history.length > 6) history.shift();
    if (history.length >= 4) {
      const plan = vars.map((v, k) => growth(history.map(h => h[k])));
      if (plan.every(g => g)) {
        const R = isBig(n) ? n - i : n;
        vars.forEach((v, k) => env.set(v, extrapolate(plan[k], env.get(v), R)));
        st.approximate = true;
        return;
      }
    }
    if (i >= EST_MAX_ITER) throw new NoEstimate("no pattern");
    estTime(st);
    execEstimate(body, env, st);
  }
}

/** Apply an exact summary, if the numbers stay below the limit; false if not. */
function tryExact(f) {
  try { f(); return true; } catch (e) { if (e.tooLarge) return false; throw e; }
}

/** Execute statements for the estimate (env: exact or approximate numbers, and STEPS). */
function execEstimate(stmts, env, st) {
  for (const s of stmts) {
    if (s.type === "assign") {
      const v = env.get(s.x);
      env.set(s.x, s.y === null ? 0n : s.op === "+" ? hyAdd(v, 1n) : !isBig(v) ? v : v > 0n ? v - 1n : 0n);
      continue;
    }
    const c = counter(s);
    const exact = [...env.values()].every(isBig);
    const sym = { env, assigned: new Set([...assignedIn(s.body), STEPS]) };
    if (s.type === "loop") {
      const n = env.get(c);
      if (hyIsZero(n)) continue;
      if (exact) {
        const G = trySummary(() => loopIteration(s.body, sym));
        if (G && tryExact(() => applySummary(sPower(G, n), env))) continue;
      }
      estimateLoop(n, s.body, env, st);
    } else {
      if (hyIsZero(env.get(c))) continue;
      if (exact) {
        const G = trySummary(() => whileIteration(s, sym, true));
        if (G?.nonTerminating) throw new NoEstimate("does not terminate");
        if (G && tryExact(() => applySummary(sPower(G, env.get(c)), env))) continue;
      }
      // a count-down loop (whatever the values): it runs as often as c says
      const G = trySummary(() => whileIteration(s, genericSym(env), true));
      if (G && !G.nonTerminating) {
        if (estimatePower(G, env.get(c), env, c)) st.approximate = true;
        else estimateLoop(env.get(c), s.body, env, st);
        env.set(c, 0n);
        continue;
      }
      for (let i = 0; !hyIsZero(env.get(c)); i++) {
        if (i >= EST_MAX_WHILE) throw new NoEstimate("unknown number of iterations");
        estTime(st);
        execEstimate(s.body, env, st);
      }
    }
  }
}

const NO_ESTIMATE = {
  "beyond": "too large even for an estimate",
  "time": "the estimate takes too long",
  "does not terminate": "the program does not terminate",
};

/**
 * The estimate of all variables: Map(variable → { value, text, approximate }), or { failed: reason }
 * (no pattern found, too high a tower, or no time left).
 */
function estimateWombat(program, time = EST_TIME) {
  const env = new Map([[program.output, 0n], ...program.vars.map(v => [v, 0n]), [STEPS, 0n]]);
  const st = { deadline: Date.now() + time, approximate: false };
  const saved = wombatCtx;
  wombatCtx = { deadline: st.deadline, timeLimit: time }; // for checkTime in summaries
  try {
    execEstimate(program.body, env, st);
  } catch (e) {
    if (e instanceof StepLimitError) return { failed: NO_ESTIMATE.time };
    if (e instanceof NoEstimate || e.tooLarge) return { failed: NO_ESTIMATE[e.message] ?? "no pattern found to extrapolate the loops" };
    throw e;
  } finally {
    wombatCtx = saved;
  }
  env.delete(STEPS);
  return new Map([...env].map(([v, x]) => [v, {
    value: x, text: isBig(x) ? formatNumber(x) : lnFormat(x), approximate: !isBig(x) || st.approximate }]));
}

/** An approximate number for the output: 1.234E5678, 10^1.234E5678, 10^10^…^10^1.234E5678 (k times 10^). */
function lnFormat(l) {
  let k = 0, cur = l;
  while (!(cur.h === 0 && cur.x < 1e15)) { // take log10 until it is an ordinary number
    if (cur.h > 6) { k += cur.h - 6; cur = { h: 6, x: cur.x }; continue; } // high up, log10 ≈ one level less
    cur = lnMul(lnLog2(cur), { h: 0, x: LOG10_2 });
    k++;
  }
  if (k === 0) return formatNumber(BigInt(Math.round(cur.x)));
  // the number is 10^10^…^10^y (k times 10^), y = cur.x; the top 10^y as m E e
  let e = Math.floor(cur.x), m = 10 ** (cur.x - e);
  if (m >= 9.9995) { m = 1; e++; }
  const top = `${m.toFixed(3)}E${e}`;
  if (k <= 4) return "10^".repeat(k - 1) + top;
  const times = k - 1 < 1e15 ? String(Math.round(k - 1)) : (k - 1).toPrecision(4).replace("e+", "E");
  return `10^10^…^10^${top} (${times} times 10^)`;
}

/**
 * Run a WOMBAT program: no inputs, a time limit instead of a step limit, accelerated loops.
 * ctx.timeLimit may be given (ms; for tests), else WOMBAT_TIME_LIMIT.
 */
function runWombat(program, inputs, ctx) {
  const timeLimit = ctx.timeLimit ?? WOMBAT_TIME_LIMIT;
  Object.assign(ctx, { integers: false, maxSteps: Infinity, timeLimit, deadline: Date.now() + timeLimit });
  const env = initVars(program, inputs, ctx);
  env.set(STEPS, 0n); // the steps of accelerated loops; ctx.steps counts the others
  wombatCtx = ctx;
  let result;
  try {
    execWombat(program.body, env, ctx);
    result = env.get(program.output);
  } catch (e) {
    const error = e instanceof RangeError && /BigInt/i.test(e.message) ? tooLarge() : e; // RangeError: should not happen (aMul)
    // too large, or too long: perhaps it can be estimated (ctx.estimate, shown instead of the variables)
    if (error.tooLarge || error instanceof StepLimitError) {
      wombatCtx = null;
      ctx.estimate = estimateWombat(program, Math.min(EST_TIME, timeLimit));
    }
    throw error;
  } finally {
    wombatCtx = null;
    ctx.steps = BigInt(ctx.steps) + env.get(STEPS);
    env.delete(STEPS);
    ctx.vars = env;
  }
  // large numbers: the estimate side by side, for comparison
  if ([...env.values()].some(v => bits(v) > 100)) ctx.estimate = estimateWombat(program, Math.min(EST_TIME, timeLimit));
  return result;
}

// ---------------------------------------------------------------- leaderboard (wombat.php, leaderboard.js)

/** The division of a program: "LOOP" if it contains a LOOP statement, else "WHILE". */
function wombatDivision(program) {
  const hasLoop = stmts => stmts.some(s => s.type === "loop" || (s.body && hasLoop(s.body)));
  return hasLoop(program.body) ? "LOOP" : "WHILE";
}

/** The tables of the leaderboard; a program is in every table whose test it passes. */
const WOMBAT_TABLES = [
  { id: "while10", division: "WHILE", title: "up to 10 statements", test: size => size <= 10 },
  { id: "while20", division: "WHILE", title: "up to 20 statements", test: size => size <= 20 },
  { id: "loop6", division: "LOOP", title: "up to 6 statements", test: size => size <= 6 },
  { id: "loopMore", division: "LOOP", title: "more than 6 statements", note: "for information", test: size => size > 6 },
];

/**
 * The score of a shared WOMBAT program (its text, without the LANGUAGE line):
 * { size, division, value (exact BigInt or estimate), approximate } or { size, division, beyond: true }
 * (too large even for an estimate), or { error } (no result: does not parse, does not terminate, …).
 */
function wombatScore(code, timeLimit = 1000) {
  let program;
  try { program = parseWhile(splitDirectives(code, false).code, true, WOMBAT_OPTIONS); }
  catch (e) { return { error: e.message }; }
  const size = wombatSize(program.body), division = wombatDivision(program);
  const ctx = { steps: 0, trace: null, timeLimit };
  try {
    return { size, division, value: runWombat(program, [], ctx), approximate: false };
  } catch (e) {
    if (ctx.estimate instanceof Map) {
      const est = ctx.estimate.get(program.output);
      return { size, division, value: est.value, approximate: est.approximate };
    }
    if (ctx.estimate?.failed === NO_ESTIMATE.beyond) return { size, division, beyond: true };
    return { error: e.message };
  }
}

/** Larger scores first: too large to estimate, then by value (estimates where needed). */
function compareScores(a, b) {
  if (a.beyond || b.beyond) return (b.beyond ? 1 : 0) - (a.beyond ? 1 : 0);
  if (!a.approximate && !b.approximate && isBig(a.value) && isBig(b.value))
    return a.value < b.value ? 1 : a.value > b.value ? -1 : 0;
  return -Math.sign(lnCmp(lnOf(a.value), lnOf(b.value)));
}

/** A score as text: 16, 8.277288E14800 (14801 digits), ≈ 10^10^…, too large even for an estimate. */
function scoreText(score) {
  if (score.beyond) return NO_ESTIMATE.beyond;
  const text = isBig(score.value) ? formatNumber(score.value) : lnFormat(score.value);
  return score.approximate ? "≈ " + text : text;
}

/** For finding programs that were shared more than once: the code without comments and spaces. */
const wombatNormalized = code =>
  code.split("\n").filter(line => !PROGRAM_LINE.test(line)).join("\n").replace(/\/\/[^\n]*/g, "").replace(/\s+/g, "");

// ---------------------------------------------------------------- language

const WOMBAT_HELP = `WOMBAT programs: the Working Wombat Challenge.
Write a program without inputs that terminates with a result (OUTPUT) as large as possible.
Its size is the number of statements; each size has its own records.

Header (optional):
  PROGRAM name          the name of the program
  OUTPUT c              the result                  (default: x0)

Values are natural numbers 0, 1, 2, … All variables start at 0.
There are no inputs.

Statements (keywords in any case; one per line, or separated by optional semicolons):
  x = 0                 reset x to 0
  x = x + 1             increment x by 1
  x = x - 1             decrement x by 1, but not below 0   (0 - 1 = 0)
  P; P                  execute the two programs in sequence   (the ; may be a line break)
  LOOP (x) { P }        repeat P exactly n times, n = value of x at the start
                        (n = 0: not at all)
  WHILE (x != 0) { P }  repeat P as long as x is not 0
                        (the condition is always a single test  x != 0)

Size: every statement counts 1, a loop 1 plus the statements in its body.
Header, PROGRAM line, comments and braces do not count.
There are no other statements: no procedures (DEF), IF, or x = y.
Comments: // until the end of the line`;

LANGUAGES.push({
  id: "wombat",
  name: "WOMBAT",
  help: WOMBAT_HELP,
  parse: code => parseWhile(code, true, WOMBAT_OPTIONS),
  run: runWombat,
  keywords: ["WHILE", "LOOP", "OUTPUT"],
  keywordsAnyCase: true,
  signature: program => ({ inputs: [], output: program.output }),
  // for the page (app.js): no inputs, no Verification, no Trace, a time limit instead of the step
  // limit, the size is shown, a name for sharing
  noInputs: true,
  noTrace: true,
  noContracts: true, // REQUIRES and ENSURES are not part of the language (see splitDirectives in common.js)
  noSteps: true, // not shown: with acceleration, the steps say little about the effort
  timeLimit: WOMBAT_TIME_LIMIT,
  noVerification: true,
  size: program => wombatSize(program.body),
  shareName: true,
  link: { href: "#leaderboard", text: "Leaderboard →", title: "The best Wombat programs so far" },
  examples: [
    {
      inputs: "", code:
`PROGRAM Doubling

// size 6, result x0 = 4
x1 = x1 + 1; x1 = x1 + 1;
WHILE (x1 != 0) { x1 = x1 - 1; x0 = x0 + 1; x0 = x0 + 1 }
` },
  ],
});
