"use strict";
// WOMBAT: the language of the Wombat challenge (a busy beaver for WHILE + LOOP programs):
// a program without inputs that terminates with the largest possible value of its OUTPUT variable,
// for a given size (number of statements).
// It is WHILE + LOOP (lang-while.js) without procedures and without inputs, over the natural
// numbers (x - 1 stops at 0); all variables start at 0. Its interpreter computes many loops at once
// (acceleration, below), with the same result and the same number of steps as step by step.

const WOMBAT_OPTIONS = { noProcedures: "WOMBAT", noInputs: "WOMBAT", allZero: true };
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

const tooLarge = () =>
  new LangError(`the numbers become too large (more than ${Math.floor(WOMBAT_MAX_BITS * Math.log10(2))} digits)`);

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
  try {
    execWombat(program.body, env, ctx);
    return env.get(program.output);
  } catch (e) {
    if (e instanceof RangeError && /BigInt/i.test(e.message)) throw tooLarge(); // should not happen (aMul)
    throw e;
  } finally {
    wombatCtx = null;
    ctx.steps = BigInt(ctx.steps) + env.get(STEPS);
    env.delete(STEPS);
    ctx.vars = env;
  }
}

// ---------------------------------------------------------------- language

const WOMBAT_HELP = `WOMBAT programs: the Wombat challenge.
Write a program without inputs that terminates with a result (OUTPUT) as large as possible.
Its size is the number of statements; each size has its own records.

Header (optional):
  PROGRAM name          the name of the program
  OUTPUT c              the result                  (default: x0)

Values are natural numbers 0, 1, 2, … All variables start at 0.
There are no inputs (no INPUT line).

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
  timeLimit: WOMBAT_TIME_LIMIT,
  noVerification: true,
  size: program => wombatSize(program.body),
  shareName: true,
  examples: [
    {
      inputs: "", code:
`PROGRAM Doubling
OUTPUT x

// size 5, result 8
x = x + 1
x = x + 1
LOOP (x) {        // 2 times (the value of x at the start)
  LOOP (x) {      // doubles x
    x = x + 1
  }
}
` },
  ],
});
