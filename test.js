// Run with:  node test.js
// Loads the same scripts as index.html and tests every example of every language.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]).filter(f => f !== "app.js" && f !== "leaderboard.js"); // the page only
if (!scripts.includes("transfer.js")) scripts.push("transfer.js"); // export/import: tested even while disabled
const storage = new Map(); // stands in for the browser's localStorage
const localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) };
const ctx = vm.createContext({ console, localStorage, URLSearchParams });
for (const f of scripts) vm.runInContext(fs.readFileSync(path.join(__dirname, f), "utf8"), ctx, { filename: f });
const { LANGUAGES, LangError, StepLimitError, runWhile, formatNumber, estimateWombat, lnFormat, lnFromBig, checkProgram, splitDirectives,
        encodePermalinkProgram, decodePermalinkProgram, permalinkIdFrom, parseLink, exampleLink, exampleName,
        loadPrograms, savePrograms, recordEdit, addProgram, deleteProgram, dropEmptyPrograms, programLabel, STORAGE_VERSION,
        exportPrograms, planImport, applyImport } =
  vm.runInContext(`({ LANGUAGES, LangError, StepLimitError, runWhile, formatNumber, estimateWombat, lnFormat, lnFromBig, checkProgram, splitDirectives,
    encodePermalinkProgram, decodePermalinkProgram, permalinkIdFrom, parseLink, exampleLink, exampleName,
    loadPrograms, savePrograms, recordEdit, addProgram, deleteProgram, dropEmptyPrograms, programLabel, STORAGE_VERSION,
    exportPrograms, planImport, applyImport })`, ctx);

let failures = 0;
function test(name, fn) {
  try { fn(); console.log("ok    " + name); }
  catch (e) { failures++; console.log("FAIL  " + name + ": " + e.message); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const byId = id => LANGUAGES.find(l => l.id === id);
function run(langId, code, inputs, maxSteps = 1e6) {
  const lang = byId(langId);
  return lang.run(lang.parse(splitDirectives(code).code), inputs.map(BigInt), { steps: 0, maxSteps, trace: null });
}
function parseError(langId, code) {
  try { byId(langId).parse(code); } catch (e) { if (e instanceof LangError) return e; throw e; }
  throw new Error("expected a parse error");
}

// What each example computes (the examples themselves carry no ENSURES line).
const SPECS = {
  "loop/Addition": "z == x + y",
  "loop/Predecessor": "pred == IF n == 0 THEN 0 ELSE n - 1",
  "loop/Subtraction": "d == IF x >= y THEN x - y ELSE 0",
  "while/Addition": "z == x + y",
  "while/Subtraction": "diff == (IF x >= y THEN x - y ELSE 0)",
  "while/Multiplication": "p == x * y",
  "while/Fibonacci": "", // not expressible in ENSURES; see the test below
  "while/Ackermann": "", // see the test below
  "whileloop/Sum": "2 * s == n * (n + 1)",
  "whileloop/Fibonacci": "", // see the test below
  "whileloop/Division": "q == x / y",
  "wombat/Doubling": "x0 == 4",
  "primrec/Addition": "x0 == x1 + x2",
  "primrec/Predecessor": "x0 == IF x1 == 0 THEN 0 ELSE x1 - 1",
  "primfun/Addition": "add == x + y",
  "primfun/Predecessor": "pred == IF y == 0 THEN 0 ELSE y - 1",
  "primfun/Factorial": "", // see the test below
  "murec/CountUp": "x0 == x1",
  "murec/SquareRoot": "x0 * x0 <= x1 AND x1 < (x0 + 1) * (x0 + 1)",
  "murec/Collatz": "", // see the test below
};

// Every example parses and runs, and satisfies its specification.
for (const lang of LANGUAGES) {
  for (const ex of lang.examples) {
    test(`${lang.name} / ${exampleName(ex)}`, () => {
      const warnings = lang.parse(splitDirectives(ex.code).code).warnings ?? [];
      assert(warnings.length === 0, "warnings: " + warnings.map(w => `line ${w.line}: ${w.message}`).join("; "));
      if (["InfiniteLoop", "Undefined"].includes(exampleName(ex))) return; // do not terminate
      const inputs = (ex.inputs ?? "").split(/[\s,]+/).filter(Boolean);
      run(lang.id, ex.code, inputs);
      const spec = SPECS[`${lang.id}/${exampleName(ex)}`];
      assert(spec !== undefined, "no entry in SPECS");
      if (spec) {
        const r = checkProgram(lang, ex.code + "\nENSURES " + spec, 4, 1e6);
        assert(r.ok, `check failed for inputs ${r.inputs}`);
      }
    });
  }
}

// Every example declares its name (shown in the menu, used in links), unique in its language.
test("examples: names from PROGRAM lines, unique per language", () => {
  for (const lang of LANGUAGES) {
    const names = lang.examples.map(ex => exampleName(ex));
    names.forEach((n, i) => assert(n !== null, `${lang.name}: example ${i + 1} has no PROGRAM line`));
    const lower = names.map(n => n.toLowerCase());
    const dup = lower.find((n, i) => lower.indexOf(n) !== i);
    assert(dup === undefined, `${lang.name}: two examples are called '${dup}'`);
  }
});

test("links: #lang=…&ex=… and ?lang=…&ex=…", () => {
  assert(parseLink("", LANGUAGES) === null && parseLink("?", LANGUAGES) === null && parseLink("#top", LANGUAGES) === null, "no link");
  let old = parseLink("#lang=whileloop&ex=Sum", LANGUAGES);
  assert(old.lang.id === "whileloop" && old.example !== undefined, "#");
  old = parseLink("#ex=1700000000-42", LANGUAGES);
  assert(old.permalink === "1700000000-42", "#ex=<id>");
  let l = parseLink("?lang=whileloop&ex=Sum", LANGUAGES);
  assert(l.lang.id === "whileloop" && exampleName(l.lang.examples[l.example]) === "Sum" && !l.error, "example");
  l = parseLink("?lang=WHILE%20%2B%20LOOP&ex=fibonacci", LANGUAGES);
  assert(l.lang.id === "whileloop" && exampleName(l.lang.examples[l.example]) === "Fibonacci", "language name, any case");
  l = parseLink("?ex=Fibonacci", LANGUAGES);
  assert(l.lang.id === "while", "without lang: the first language with this example");
  l = parseLink("?ex=Ackermann", LANGUAGES);
  assert(l.lang.id === "while" && l.example !== undefined, "found in a later language");
  l = parseLink("?lang=primrec", LANGUAGES);
  assert(l.lang.id === "primrec" && l.example === undefined && l.permalink === undefined && !l.error, "language only");
  l = parseLink("?ex=a7Kx3q", LANGUAGES);
  assert(l.permalink === "a7Kx3q" && l.lang === null && l.example === undefined, "permalink");
  l = parseLink("?lang=while&ex=Sum", LANGUAGES); // Sum is in WHILE + LOOP only
  assert(l.permalink === "Sum" && l.lang.id === "while", "not an example of this language: a permalink id");
  l = parseLink("?lang=cobol&ex=Addition", LANGUAGES);
  assert(/unknown language/.test(l.error) && l.lang.id === "loop" && l.example === 0, "unknown language");
  l = parseLink("?lang=loop&ex=no%20such", LANGUAGES);
  assert(/no example 'no such' in LOOP/.test(l.error) && l.permalink === undefined, "not an id");
  for (const lang of LANGUAGES)
    lang.examples.forEach((ex, i) => {
      const r = parseLink("#" + exampleLink(lang, ex), LANGUAGES);
      assert(r.lang === lang && r.example === i, `round trip ${lang.id}/${exampleName(ex)}`);
    });
});

test("formatNumber: in full up to 30 digits, else shortened", () => {
  assert(formatNumber(123n) === "123" && formatNumber(10n ** 29n) === "1" + "0".repeat(29), "short numbers in full");
  assert(formatNumber(10n ** 30n + 123456789n) === "1.000000E30 (31 digits)", formatNumber(10n ** 30n + 123456789n));
  assert(formatNumber(1006928n * 10n ** 8114n + 5n) === "1.006928E8120 (8121 digits)", "E8120");
  assert(formatNumber(-(2n ** 200n)) === "-1.606938E60 (61 digits)", formatNumber(-(2n ** 200n)));
});

// Two WOMBAT programs for the tests (examples of earlier versions).
const WOMBAT_TOWER = `OUTPUT x
x = x + 1
x = x + 1
LOOP (x) { LOOP (x) { LOOP (x) { x = x + 1 } } }`;  // size 6: 2 → 8 → 8·2^8 = 2048
const WOMBAT_SLOW = `OUTPUT y
x = x + 1; x = x + 1; x = x + 1; x = x + 1
LOOP (x) { LOOP (x) { x = x + 1 } }
LOOP (x) { LOOP (x) { LOOP (x) { LOOP (x) { y = y + 1 } } } }`; // size 12: x = 64, y = 64^4, 34 million steps

test("WOMBAT: size, natural numbers, no inputs, no procedures, all variables start at 0", () => {
  const w = byId("wombat");
  const size = code => w.size(w.parse(splitDirectives(code).code));
  assert(size("") === 0 && size("x = x + 1") === 1, "size of straight-line code");
  assert(size("x = x + 1; LOOP (x) { WHILE (y != 0) { y = y - 1 } x = x + 1 }") === 5, "loops count 1 plus their body");
  assert(size(w.examples[0].code) === 6, "example Doubling");
  assert(size(WOMBAT_TOWER) === 6 && size(WOMBAT_SLOW) === 12, "Tower, Slow");
  assert(w.parse("LOOP (y) { x = x + 1 }").warnings.length === 0, "unassigned variables are 0, no warning");
  assert(run("wombat", "OUTPUT x\nx = x - 1", []) === 0n, "natural numbers: 0 - 1 = 0");
  assert(run("wombat", "OUTPUT x\nx = x - 1; x = x + 1", []) === 1n, "0 - 1 + 1 = 1");
  // INPUT, DEF, FUN, RETURN, REQUIRES, ENSURES are not part of WOMBAT: names like any other
  assert(/expected '=' after 'INPUT'/.test(parseError("wombat", "INPUT n\nx0 = 0").message), "INPUT n");
  assert(/expected '=' after 'DEF'/.test(parseError("wombat", "DEF f(a) { RETURN a }").message), "DEF");
  assert(/expected '=' after 'ENSURES'/.test(parseError("wombat", "x0 = x0 + 1\nENSURES x0 = 1").message), "ENSURES");
  assert(run("wombat", "OUTPUT INPUT\nINPUT = INPUT + 1; DEF = DEF + 1; FUN = 0; RETURN = RETURN + 1", []) === 1n, "names");
  assert(/only/.test(parseError("wombat", "x = f(y)").message), "call");
  // and so are the operators of contracts and other languages
  assert(/unexpected character '≠'/.test(parseError("wombat", "x = x + 1\nWHILE (x ≠ 0) { x = x - 1 }").message), "≠");
  for (const op of ["==>", "==", "<=", "*", "&&", "[", ","])
    assert(/unexpected character|expected|only/.test(parseError("wombat", `x0 = x0 ${op} 1`).message), op);
  assert(/unexpected character '\*'/.test(parseError("wombat", "x0 = x0 * 1").message), "*");
  assert(byId("whileloop").parse("DEF f(a) { RETURN a }\nx = f(y)") !== null, "WHILE + LOOP keeps its procedures");
});

test("time limit (ctx.deadline) stops infinite loops", () => {
  const lang = byId("whileloop");
  const ctx = { steps: 0, maxSteps: Infinity, trace: null, timeLimit: 50, deadline: Date.now() + 50 };
  try { lang.run(lang.parse("x1 = x1 + 1\nWHILE (x1 != 0) { x1 = x1 + 1 }"), [0n], ctx); }
  catch (e) { assert(/time limit/.test(e.message), e.message); return; }
  throw new Error("did not stop");
});
test("WOMBAT: no step limit, a time limit of 5 s", () => {
  const w = byId("wombat"), ctx = { steps: 0, maxSteps: 10, trace: null };
  assert(w.run(w.parse(WOMBAT_TOWER), [], ctx) === 2048n, "Tower needs more than 10 steps");
  assert(ctx.maxSteps === Infinity && ctx.timeLimit === 5000 && ctx.deadline > Date.now(), "limits set by run");
});

// The accelerated WOMBAT interpreter must give the same results and steps as step by step (runWhile).
function wombatBoth(code, maxSteps = 1e6) {
  const w = byId("wombat"), program = w.parse(splitDirectives(code).code);
  const plainCtx = { steps: 0, maxSteps, trace: null };
  let plain;
  try { plain = runWhile(program, [], plainCtx); } catch (e) { if (!(e instanceof StepLimitError)) throw e; plain = null; }
  const ctx = { steps: 0, trace: null, timeLimit: 10 };
  let fast, error = null;
  try { fast = w.run(program, [], ctx); } catch (e) { if (!(e instanceof LangError)) throw e; error = e; }
  return { plain, plainCtx, fast, ctx, error };
}
function sameRun(code, r) {
  assert(r.error === null, `${code}\n  accelerated: ${r.error?.message}`);
  assert(r.fast === r.plain, `${code}\n  result ${r.fast}, step by step ${r.plain}`);
  assert(BigInt(r.ctx.steps) === BigInt(r.plainCtx.steps), `${code}\n  steps ${r.ctx.steps}, step by step ${r.plainCtx.steps}`);
  for (const [v, x] of r.plainCtx.vars) assert(r.ctx.vars.get(v) === x, `${code}\n  ${v} = ${r.ctx.vars.get(v)}, step by step ${x}`);
}

test("WOMBAT acceleration: examples and typical loops, exact", () => {
  const w = byId("wombat");
  for (const ex of w.examples) sameRun(exampleName(ex), wombatBoth(ex.code, 1e8));
  sameRun("Tower", wombatBoth(WOMBAT_TOWER, 1e6));
  // Slow step by step: 34 million steps, too slow here; its result and steps, measured step by step
  const ctx = { steps: 0, trace: null };
  assert(w.run(w.parse(WOMBAT_SLOW), [], ctx) === 16777216n && ctx.steps === 33820864n, `Slow: ${ctx.steps} steps`);
  const cases = [
    "OUTPUT y\nx = x + 1; x = x + 1; x = x + 1\nWHILE (x != 0) { y = y + 1; y = y + 1; x = x - 1 }",            // transfer
    "OUTPUT y\nx = x + 1; x = x + 1\nLOOP (x) { LOOP (x) { y = y + 1 } x = x + 1 }",                              // quadratic
    "OUTPUT b\nn = n + 1; n = n + 1; n = n + 1; n = n + 1; n = n + 1; n = n + 1; n = n + 1\nb = b + 1\n" +      // Fibonacci by transfers
      "WHILE (n != 0) { WHILE (a != 0) { h = h + 1; a = a - 1 } WHILE (b != 0) { a = a + 1; h = h + 1; b = b - 1 } WHILE (h != 0) { b = b + 1; h = h - 1 } n = n - 1 }",
    "OUTPUT y\nx = x + 1; x = x + 1\nLOOP (x) { y = y - 1; y = y + 1; y = y + 1 }",                                // decrement at 0
    "OUTPUT y\nx = x + 1; x = x + 1; x = x + 1\nLOOP (x) { y = 0; y = y + 1; y = y - 1; y = y + 1 }",             // reset
    "OUTPUT x\nx = x + 1; x = x + 1; x = x + 1\nWHILE (x != 0) { x = x - 1; x = x - 1; y = y + 1 }",            // not by 1: step by step
    "OUTPUT y\nx = x + 1; x = x + 1\nLOOP (x) { LOOP (x) { LOOP (x) { x = x + 1 } } }\nLOOP (x) { y = y + 1; y = y + 1 }",
  ];
  for (const code of cases) sameRun(code, wombatBoth(code, 1e8));
});

test("WOMBAT acceleration: fast where it should be, non-termination", () => {
  const w = byId("wombat");
  const big = w.parse("OUTPUT y\nx = x + 1; x = x + 1; x = x + 1; x = x + 1; x = x + 1; x = x + 1; x = x + 1; x = x + 1\n" +
                      "LOOP (x) { LOOP (x) { x = x + 1 } }\nLOOP (x) { LOOP (x) { LOOP (x) { LOOP (x) { LOOP (x) { y = y + 1 } } } } }");
  const ctx = { steps: 0, trace: null };
  assert(w.run(big, [], ctx) === 2048n ** 5n, "x = 8·2^8 = 2048, y = x^5"); // about 3.6·10^16 steps
  assert(ctx.steps > 10n ** 16n, "steps counted exactly: " + ctx.steps);
  const forever = w.parse("x = x + 1\nWHILE (x != 0) { x = x + 1 }");
  try { w.run(forever, [], { steps: 0, trace: null }); }
  catch (e) { assert(/does not terminate/.test(e.message) && e.line === 2, e.message); return; }
  throw new Error("non-termination not detected");
});

test("WOMBAT estimate: notation", () => {
  assert(lnFormat(lnFromBig(10n ** 8120n * 1006928n / 1000000n)) === "1.007E8120", lnFormat(lnFromBig(10n ** 8120n * 1006928n / 1000000n)));
  assert(lnFormat({ h: 2, x: 2059 }) === "10^1.992E619", lnFormat({ h: 2, x: 2059 }));        // 2^2^2059
  assert(lnFormat({ h: 3, x: 2059 }) === "10^10^1.992E619", lnFormat({ h: 3, x: 2059 }));
  assert(/^10\^10\^…\^10\^1\.992E619 \(1001 times 10\^\)$/.test(lnFormat({ h: 1002, x: 2059 })), lnFormat({ h: 1002, x: 2059 }));
});

const tower = (incs, loops, out = "x") => `OUTPUT ${out}\n` + "x = x + 1\n".repeat(incs) + "LOOP (x) { ".repeat(loops) + "x = x + 1" + " }".repeat(loops);

test("WOMBAT estimate: agrees with the exact values", () => {
  const w = byId("wombat");
  const cases = [tower(2, 3), tower(9, 2), WOMBAT_SLOW,
    "OUTPUT x\n" + "x = x + 1\n".repeat(12) + "LOOP (x) { LOOP (x) { x = x + 1 } }\nLOOP (x) { LOOP (x) { x = x + 1 } }", // 49152·2^49152
    "OUTPUT y\n" + "x = x + 1\n".repeat(9) + "LOOP (x) { LOOP (x) { x = x + 1 } }\nLOOP (x) { y = y + 1; LOOP (x) { y = y + 1 } }",
    "OUTPUT b\nn = n + 1; n = n + 1; n = n + 1; n = n + 1\nLOOP (n) { LOOP (n) { n = n + 1 } }\nb = b + 1\n" + // Fibonacci by transfers, n = 64
      "WHILE (n != 0) { WHILE (a != 0) { h = h + 1; a = a - 1 } WHILE (b != 0) { a = a + 1; h = h + 1; b = b - 1 } WHILE (h != 0) { b = b + 1; h = h - 1 } n = n - 1 }",
    "OUTPUT x\n" + "x = x + 1\n".repeat(7) + "LOOP (x) { LOOP (x) { x = x + 1 } }\nLOOP (x) { LOOP (x) { x = x + 1 } }"];
  for (const code of cases) {
    const p = w.parse(code), ctx = { steps: 0, trace: null }, exact = w.run(p, [], ctx);
    const est = estimateWombat(p).get(p.output);
    if (!est.approximate) assert(est.value === exact, `${code}\n  estimate ${est.text}, exactly ${exact}`);
    else {
      const a = lnFromBig(exact), b = est.value.h === undefined ? lnFromBig(est.value) : est.value;
      assert(a.h === b.h && Math.abs(a.x - b.x) <= 1e-6 * a.x, `${code}\n  estimate ${est.text}, exactly ${formatNumber(exact)}`);
    }
  }
});

test("WOMBAT estimate: beyond the exact limit", () => {
  const w = byId("wombat");
  const estimate = code => {
    const p = w.parse(code), ctx = { steps: 0, trace: null };
    try { w.run(p, [], ctx); } catch (e) { assert(e.tooLarge, e.message); }
    return ctx.estimate;
  };
  // 3 → 24 → 24·2^24 = 402653184 → 402653184·2^402653184: log10 = 121210694.8385…
  assert(estimate(tower(3, 3)).get("x").text === "6.895E121210694", estimate(tower(3, 3)).get("x").text);
  assert(estimate(tower(4, 3)).get("x").text === "10^10^3.554E20", estimate(tower(4, 3)).get("x").text);
  // 2 → 2048 → (x ↦ x·2^x) 2048 times: a tower of about 2049 levels
  assert(/^10\^10\^…\^10\^1\.992E619 \(2047 times 10\^\)$/.test(estimate(tower(2, 4)).get("x").text), estimate(tower(2, 4)).get("x").text);
  assert(estimate(tower(3, 4)).failed === "too large even for an estimate", JSON.stringify(estimate(tower(3, 4))));
});

test("WOMBAT leaderboard: division, tables, ranking", () => {
  const w = byId("wombat");
  const { wombatDivision, wombatScore, compareScores, scoreText, wombatNormalized, WOMBAT_TABLES } =
    vm.runInContext("({ wombatDivision, wombatScore, compareScores, scoreText, wombatNormalized, WOMBAT_TABLES })", ctx);
  assert(wombatDivision(w.parse("x = x + 1; WHILE (x != 0) { x = x - 1 }")) === "WHILE", "WHILE");
  assert(wombatDivision(w.parse("x = x + 1; WHILE (x != 0) { LOOP (x) { y = y + 1 } x = x - 1 }")) === "LOOP", "nested LOOP");
  const tables = (division, size) => WOMBAT_TABLES.filter(t => t.division === division && t.test(size)).map(t => t.id).join(",");
  assert(tables("WHILE", 10) === "while10,while20" && tables("WHILE", 11) === "while20" && tables("WHILE", 21) === "", "WHILE tables");
  assert(tables("LOOP", 6) === "loop6" && tables("LOOP", 7) === "loopMore", "LOOP tables");
  const exact = wombatScore(w.examples[0].code), big = wombatScore(tower(3, 3)), higher = wombatScore(tower(2, 4)), beyond = wombatScore(tower(3, 4));
  assert(exact.value === 4n && !exact.approximate && exact.size === 6 && exact.division === "WHILE", JSON.stringify(scoreText(exact)));
  assert(big.approximate && scoreText(big) === "≈ 6.895E121210694", scoreText(big));
  assert(beyond.beyond && scoreText(beyond) === "too large even for an estimate", "beyond");
  const order = [exact, big, higher, beyond].sort(compareScores).map(scoreText);
  assert(order[0] === scoreText(beyond) && order[1] === scoreText(higher) && order[3] === "4", order.join(" | "));
  assert(wombatScore("x = x + 1\nWHILE (x != 0) { x = x + 1 }").error, "non-terminating: no score");
  assert(wombatNormalized("PROGRAM A\n// c\nx = x + 1 // d\n") === wombatNormalized("PROGRAM B\nx=x+1"), "duplicates");
});

test("wombat.php agrees with lang-wombat.js (if php is installed)", () => {
  const { execFileSync } = require("child_process"), os = require("os");
  try { execFileSync("php", ["-v"], { stdio: "ignore" }); } catch { console.log("      (php not found: skipped)"); return; }
  const { wombatScore, lnOf, lnCmp } = vm.runInContext("({ wombatScore, lnOf, lnCmp })", ctx);
  let seed = 4711;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const block = depth => Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => stmt(depth)).join("; ");
  function stmt(depth) {
    const r = rnd(), x = pick(["a", "b", "c"]);
    if (depth < 3 && r < 0.25) return `LOOP (${x}) { ${block(depth + 1)} }`;
    if (depth < 3 && r < 0.4) return `WHILE (${x} != 0) { ${block(depth + 1)} }`;
    if (r < 0.48) return `${x} = 0`;
    if (r < 0.62) return `${x} = ${x} - 1`;
    return `${x} = ${x} + 1`;
  }
  const programs = [tower(2, 3), tower(3, 3), tower(4, 3), tower(2, 4), tower(3, 4), tower(12, 2), WOMBAT_SLOW,
    "PROGRAM P\n// comment\nOUTPUT x\nx := x + 1; x = x + 1\nwhile (x <> 0) { x = x - 1; y = y + 1 }",
    "x = x + 1\nWHILE (x != 0) { x = x + 1 }", "INPUT n\nx0 = 0", "x0 = x0 + 1\nENSURES x0 == 1", "x = 2", "x = y + 1", "LOOP (x) {",
    "OUTPUT INPUT\nINPUT = INPUT + 1; DEF = DEF + 1; FUN = 0; RETURN = RETURN + 1", "DEF f(a) { RETURN a }", "x0 = x0 * 1",
    "x0 = x0 + 1\nWHILE (x0 == 0) { }", "x0 = x0 + 1\nWHILE (x0 ≠ 0) { x0 = x0 - 1 }", "x0 = x0 + 1 // a comment with ==> and *", "x0 = x0 + 01; x0 = x0 + 1",
    ...Array.from({ length: 150 }, () => "OUTPUT a\n" + block(0))];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wombat-php-"));
  const files = programs.map((code, i) => { const f = path.join(dir, `${i}.wombat`); fs.writeFileSync(f, code); return f; });
  // wombat.php is a library: score each file, and check that the score survives its database key
  const php = `require $argv[1];
    foreach (array_slice($argv, 3) as $f) {
      $s = wombatScore(file_get_contents($f), (float)$argv[2]);
      if (isset($s["error"])) { echo json_encode(["error" => $s["error"]]), "\\n"; continue; }
      $back = scoreFromKey(scoreKey($s));
      echo json_encode(["size" => $s["size"], "division" => $s["division"], "result" => scoreText($s),
        "approximate" => !empty($s["approximate"]), "beyond" => !empty($s["beyond"]),
        "value" => isset($s["value"]) ? (is_int($s["value"]) ? (string)$s["value"] : $s["value"]) : null,
        "key" => scoreKey($s), "keyOk" => compareScores($s, $back) === 0], JSON_UNESCAPED_UNICODE), "\\n";
    }`;
  const out = execFileSync("php", ["-r", php, "--", path.join(__dirname, "wombat.php"), "0.1", ...files], { encoding: "utf8", maxBuffer: 1 << 26 })
    .trim().split("\n").map(line => JSON.parse(line));
  fs.rmSync(dir, { recursive: true });
  let compared = 0, estimated = 0;
  programs.forEach((code, i) => {
    const js = wombatScore(code, 100), php = out[i];
    const timeout = e => /time|no result/.test(e ?? "");
    if (timeout(js.error) || timeout(php.error)) return;                      // too slow on one side: not comparable
    if (js.error || php.error) {
      assert(!!js.error === !!php.error, `${code}\n  lang-wombat.js: ${js.error ?? "ok"}, wombat.php: ${php.error ?? "ok"}`);
      return;
    }
    assert(js.size === php.size && js.division === php.division, `${code}\n  size/division differ`);
    assert(php.keyOk, `${code}\n  key ${php.key} does not give the same score`);
    if (js.beyond || php.beyond) {
      assert(js.beyond && php.beyond, `${code}\n  beyond: ${!!js.beyond} vs ${!!php.beyond}`);
      return;
    }
    const exactJs = !js.approximate && typeof js.value === "bigint";
    if (exactJs && js.value < 2n ** 63n) {
      assert(!php.approximate && php.value === String(js.value), `${code}\n  ${js.value} vs ${php.result}`);
      compared++;
      return;
    }
    // above 2^63, or estimated in both: the same magnitude
    const a = lnOf(js.value), b = php.value;
    const close = a.h === b.h && Math.abs(a.x - b.x) <= (exactJs ? 1e-6 : 1e-3) * Math.max(a.x, 1);
    assert(close, `${code}\n  lang-wombat.js ${JSON.stringify(a)}, wombat.php ${JSON.stringify(b)}`);
    estimated++;
  });
  assert(compared > 60 && estimated >= 3, `too few comparisons: ${compared} exact, ${estimated} estimated`);
});

test("WOMBAT acceleration: random programs agree with step by step", () => {
  let seed = 12345; // deterministic pseudo-random numbers (mulberry32)
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const vars = ["a", "b", "c"];
  const block = depth => Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => stmt(depth)).join("; ");
  function stmt(depth) {
    const r = rnd(), x = pick(vars);
    if (depth < 3 && r < 0.2) return `LOOP (${x}) { ${block(depth + 1)} }`;
    if (depth < 3 && r < 0.35) return `WHILE (${x} != 0) { ${block(depth + 1)} }`;
    if (r < 0.45) return `${x} = 0`;
    if (r < 0.65) return `${x} = ${x} - 1`;
    return `${x} = ${x} + 1`;
  }
  let terminated = 0, detected = 0;
  for (let i = 0; i < 400; i++) {
    const code = "OUTPUT a\n" + block(0);
    const r = wombatBoth(code, 20000);
    if (r.plain !== null) { terminated++; sameRun(code, r); continue; }
    // step by step did not finish within 20000 steps
    if (r.error && /does not terminate/.test(r.error.message)) {
      detected++;
      const longer = wombatBoth(code, 100000);
      assert(longer.plain === null, `${code}\n  reported as non-terminating, but terminates`);
    } else if (!r.error) {
      assert(BigInt(r.ctx.steps) > 20000n, `${code}\n  finished after ${r.ctx.steps} steps, step by step not`);
      if (BigInt(r.ctx.steps) <= 2000000n) sameRun(code, wombatBoth(code, 2000000));
    }
  }
  assert(terminated > 200 && detected > 5, `too few interesting cases: ${terminated} terminated, ${detected} detected`);
});

// A few targeted tests.
test("LOOP reads the counter only once", () =>
  assert(run("loop", "LOOP (x1) { x1 = x1 + 1  x0 = x0 + 1 }", [3]) === 3n, "wrong result"));
test("LOOP reset", () =>
  assert(run("loop", "x0 = 0\nx0 = x0 + 1\nx0 = x0 + 1\nLOOP (x1) { x0 = 0  x0 = x0 + 1 }", [3]) === 1n, "wrong result"));
test("unbalanced braces are rejected", () => parseError("loop", "LOOP (x1) { x0 := x0 + 1"));
test("parentheses are required", () => parseError("loop", "LOOP x1 { x0 := x0 + 1 }"));
test("semicolons are optional", () => {
  assert(run("loop", "x1 = x1 + 1; x0 = x0 + 1; x0 = x0 + 1;; LOOP (x1) { x0 = x0 + 1; };", []) === 3n, "LOOP");
  assert(run("while", "FUN f(a) { a = a + 1; RETURN a; }\nx1 = 0; x0 = f(x1); WHILE (x0 != 0) { x0 = x0 - 1; };", []) === 0n, "WHILE");
});
test("':=' is still accepted", () => assert(run("while", "x0 := 0\nx0 := x0 + 1", []) === 1n, "wrong result"));
test("LOOP has only reset and increment", () => {
  for (const code of ["x = y", "x = y + 1", "x = x", "x = x + y", "x = x - 1", "x = 5", "x = x + 2"])
    assert(/only has/.test(parseError("loop", code).message), code);
});
test("semicolon inside an assignment is an error", () => parseError("loop", "x0 = ; 1"));
test("WHILE is rejected in LOOP", () => parseError("loop", "WHILE (x1 != 0) { x1 = x1 - 1 }"));
test("LOOP is rejected in WHILE", () => parseError("while", "LOOP (x1) { x0 := x0 + 1 }"));
test("WHILE and WHILE + LOOP: subtraction stops at 0", () => {
  for (const id of ["while", "whileloop"])
    assert(run(id, "INPUT a\nOUTPUT a\na = a - 1\na = a - 1\na = a - 1", [2]) === 0n, id);
});
test("WHILE and WHILE + LOOP reject negative inputs", () => {
  for (const id of ["while", "whileloop"]) {
    try { run(id, "INPUT a\nOUTPUT a\na = a + 1", [-4]); } catch (e) { assert(e instanceof LangError, e.message); continue; }
    throw new Error(id + ": no error");
  }
});
test("WHILE and WHILE + LOOP: the earlier semantics over the integers (ctx.integers)", () => {
  for (const id of ["while", "whileloop"]) {
    const lang = byId(id), code = "INPUT a\nOUTPUT a\na = a - 1\na = a - 1\na = a - 1";
    assert(lang.run(lang.parse(code), [2n], { steps: 0, maxSteps: 100, trace: null, integers: true }) === -1n, id + ": 2 - 3");
    assert(lang.run(lang.parse(code), [-4n], { steps: 0, maxSteps: 100, trace: null, integers: true }) === -7n, id + ": negative input");
    assert(lang.integersOption && lang.integersBefore === Date.parse("2026-11-17T00:00:00+01:00"), id + ": cutoff");
  }
  const spec = "INPUT x\nOUTPUT y\nREQUIRES x >= 0\nENSURES y + 1 == x\ny = 0\nWHILE (x != 0) { x = x - 1; y = y + 1 }\ny = y - 1";
  assert(!checkProgram(byId("while"), spec, 3, 100).ok, "naturals: 0 - 1 = 0 is a counterexample");
  const r = checkProgram(byId("while"), spec, 3, 100, true);
  assert(r.ok && r.tested === 4 && r.skipped === 3, "integers: inputs from -3 to 3, tested " + r.tested);
});
test("the integers flag is kept for shared programs and their edited copies", () => {
  const list = [];
  const id = addProgram(list, "x0 = x0 - 1", "", "abc", true);
  assert(list[0].integers === true, "addProgram");
  const copy = recordEdit(byId("while"), list, id, "x0 = x0 - 1\n", "");
  assert(copy !== id && list.find(p => p.id === copy).integers === true, "edited copy");
  addProgram(list, "x0 = 0", "", "def");
  assert(!list.find(p => p.permalink === "def").integers, "default off");
});
test("LOOP rejects negative inputs", () => {
  try { run("loop", "x0 = x0 + 1", [-1]); } catch (e) { assert(e instanceof LangError, e.message); return; }
  throw new Error("no error");
});
test("WHILE check covers inputs from 0", () => {
  const r = checkProgram(byId("while"), "INPUT x\nOUTPUT y\nENSURES y >= x\ny = id(x)\nFUN id(a) { RETURN a }", 3, 100);
  assert(r.ok && r.tested === 4, "tested " + r.tested);
  const bad = checkProgram(byId("while"), "INPUT x\nOUTPUT y\nENSURES y + 1 == x\ny = 0\nWHILE (x != 0) { x = x - 1; y = y + 1 }\ny = y - 1", 3, 100);
  assert(!bad.ok && bad.inputs[0] === 0n, "the only counterexample is 0: 0 - 1 = 0");
});
test("step limit stops infinite loops", () => {
  try { run("while", "x1 := 0  x1 := x1 + 1  WHILE (x1 != 0) { x1 := x1 + 1 }", [], 1000); }
  catch (e) { assert(/step limit/.test(e.message), e.message); return; }
  throw new Error("did not stop");
});
test("WHILE and WHILE + LOOP: Fibonacci", () => {
  for (const id of ["while", "whileloop"]) {
    const ex = byId(id).examples.find(e => exampleName(e) === "Fibonacci");
    const fib = [0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55];
    fib.forEach((v, n) => assert(run(id, ex.code, [n]) === BigInt(v), `${id}: fib(${n})`));
  }
});
test("WHILE + LOOP: procedures with DEF", () => {
  const code = "INPUT x, y\nOUTPUT z\nDEF add(a, b) {\n  LOOP (b) { a = a + 1 }\n  RETURN a\n}\nz = add(x, y)\nz = add(z, y)";
  assert(run("whileloop", code, [3, 4]) === 11n, "wrong result");
  assert(run("whileloop", "DEF id(a) { RETURN a }\nx = 0\nx = x + 1\ny = id(x)\nx = x + 1\nx0 = id(y)", []) === 1n, "copies by value");
  parseError("whileloop", "WHILE (x1 != 0) { DEF f(a) { RETURN a } }");
});
test("WHILE has no DEF", () =>
  assert(/WHILE \+ LOOP/.test(parseError("while", "DEF f(a) { RETURN a }").message), "hint"));
test("WHILE: Ackermann", () => {
  const ex = byId("while").examples.find(e => exampleName(e) === "Ackermann");
  const A = (m, n) => m === 0 ? n + 1 : n === 0 ? A(m - 1, 1) : A(m - 1, A(m, n - 1));
  for (const [m, n] of [[0, 0], [0, 3], [1, 0], [1, 2], [2, 0], [2, 1], [2, 2], [3, 0]])
    assert(run("while", ex.code, [m, n], 1e7) === BigInt(A(m, n)), `A(${m}, ${n})`);
});
test("WHILE + LOOP: LOOP reads the count once; count 0 means no iterations", () => {
  assert(run("whileloop", "LOOP (x1) { x1 = x1 + 1  x0 = x0 + 1 }", [3]) === 3n, "count read once");
  assert(run("whileloop", "x0 = 0\nx0 = x0 + 1\nLOOP (x1) { x0 = x0 + 1 }", [0]) === 1n, "count 0");
  assert(run("whileloop", "x0 = 0\nLOOP (x1) { WHILE (x1 != 0) { x1 = x1 - 1  x0 = x0 + 1 } }", [2]) === 2n, "LOOP and WHILE");
});
test("WHILE + LOOP: LOOP over a variable without a value is an error", () => {
  const e = parseError("whileloop", "INPUT n\nLOOP (k) { n = n + 1 }");
  assert(e.line === 2 && /no value/.test(e.message), e.message);
});
test("WHILE has no LOOP, but points to WHILE + LOOP", () =>
  assert(/WHILE \+ LOOP/.test(parseError("while", "LOOP (x1) { x0 = x0 + 1 }").message), "hint"));
test("WHILE: function variables are local", () =>
  assert(run("while", "FUN f(a) { x := 0  x := x + 1  x := x + 1  RETURN a }\nx := 0\nx := x + 1\ny := f(x)\nx0 := f(x)", []) === 1n, "x changed"));
test("WHILE: unknown function", () => parseError("while", "x := g(1)"));
test("WHILE: wrong number of arguments", () => parseError("while", "FUN f(a) { RETURN a }\nx := f(1, 2)"));
test("WHILE: RETURN required at the end", () => parseError("while", "FUN f(a) { a := 1 }"));
test("WHILE: no nested FUN", () => parseError("while", "WHILE (x != 0) { FUN f(a) { RETURN a } }"));
test("WHILE: recursion depth limit", () => {
  try { run("while", "FUN f(a) { a := f(a)  RETURN a }\nx := 0\nx := f(x)", []); }
  catch (e) { assert(e instanceof LangError && /nested/.test(e.message), e.message); return; }
  throw new Error("no error");
});
test("WHILE has only reset, increment, decrement and calls", () => {
  for (const code of ["x = y", "x = y + 1", "x = y - 1", "x = x", "x = x + y", "x = 5", "x = x + 2", "x = x - 3"])
    assert(/only/.test(parseError("while", code).message), code);
  assert(run("while", "x0 = 0\nx0 = x0 + 1\nx0 = x0 + 1\nx0 = x0 - 1", []) === 1n, "reset, increment, decrement");
  parseError("whileloop", "DEF f(a) { RETURN a }\nx = f(5)"); // no constants as arguments either
});
test("WHILE: no IF", () => {
  for (const code of ["IF (x1 != 0) { x0 = 1 }", "IF (x1 != 0) THEN { x0 = 1 } ELSE { x0 = 2 }", "ELSE { x0 = 1 }"])
    assert(/IF is not part/.test(parseError("while", code).message), code);
});
test("WHILE: conditions are single tests x != 0", () => {
  for (const code of ["WHILE (x != 0 AND y != 0) { x = 0 }", "WHILE (x != 0 OR y != 0) { x = 0 }",
                      "WHILE (NOT x != 0) { x = 0 }", "WHILE ((x != 0)) { x = 0 }", "WHILE (x != 0 && y != 0) { x = 0 }"])
    parseError("while", code);
});
test("WHILE: only != 0 tests", () => parseError("while", "WHILE (x != 1) { x := 0 }"));
test("PR arity error is reported with line", () => {
  const e = parseError("primrec", "\nadd = REC(pi[1,1], pi[2,1])");
  assert(e.line === 2 && /arity/.test(e.message), e.message);
});
test("PR: zero[n] and succ", () =>
  assert(run("primrec", "three = COMP(succ, COMP(succ, COMP(succ, zero[2])))", [7, 8]) === 3n, "wrong result"));
test("PR: numbers are not functions", () => parseError("primrec", "f = COMP(succ, 0)"));
test("PR: built-in names cannot be redefined", () => parseError("primrec", "succ = pi[1,1]"));
test("PRIMFUN: Factorial", () => {
  const ex = byId("primfun").examples.find(e => exampleName(e) === "Factorial");
  [1, 1, 2, 6, 24, 120].forEach((v, n) => assert(run("primfun", ex.code, [n]) === BigInt(v), `fac(${n})`));
});
test("PRIMFUN: definitions without recursion, numbers, nested calls", () => {
  const code = "FUN add(x, 0) = x\nFUN add(x, y + 1) = succ(add(x, y))\nFUN f(a, b) = add(add(a, b), 10)";
  assert(run("primfun", code, [2, 3]) === 15n, "wrong result");
});
test("PRIMFUN: only primitive recursion is accepted", () => {
  for (const code of [
    "FUN f(x, 0) = f(x, 0)\nFUN f(x, y + 1) = x",            // recursion in the case for 0
    "FUN f(x, 0) = x\nFUN f(x, y + 1) = f(y, x)",            // wrong recursive call
    "FUN f(x, 0) = x\nFUN f(x, y + 1) = f(x, succ(y))",      // wrong recursive call
    "FUN f(x) = f(x)",                                        // recursion without the two equations
    "FUN f(x, 0) = x",                                        // the equation for y + 1 is missing
    "FUN f(x, y + 1) = x",                                    // the equation for 0 is missing
    "FUN f(0, x) = x",                                        // not on the last argument
    "FUN f(x) = y",                                           // unknown variable
    "FUN f(x) = g(x)",                                        // unknown function
    "FUN g(x) = x\nFUN f(x) = g(x, x)",                       // wrong number of arguments
    "FUN f(x, x) = x",                                        // variable twice
  ]) parseError("primfun", code);
});
test("PRIMFUN: check uses the parameter names and the function name", () => {
  const r = checkProgram(byId("primfun"), "ENSURES add == x + y + 1\nFUN add(x, 0) = x\nFUN add(x, y + 1) = succ(add(x, y))", 3, 1000);
  assert(!r.ok && r.names.join() === "x,y" && r.output === "add", JSON.stringify(r, (k, v) => typeof v === "bigint" ? String(v) : v));
});
test("MUREC: mu finds the least y", () => {
  // mu of f(x, y) = x - y (at least 0): the least y with x - y = 0 is x
  const code = "pred = REC(zero, pi[2,1])\nsub = REC(pi[1,1], COMP(pred, pi[3,3]))\nid = mu(sub)";
  assert(run("murec", code, [5]) === 5n && run("murec", code, [0]) === 0n, "wrong result");
});
test("MUREC: Collatz", () => {
  const ex = byId("murec").examples.find(e => exampleName(e) === "Collatz");
  const steps = n => { let k = 0; while (n > 1) { n = n % 2 ? 3 * n + 1 : n / 2; k++; } return k; };
  for (const n of [1, 2, 3, 4, 5, 6, 12]) assert(run("murec", ex.code, [n], 1e7) === BigInt(steps(n)), `steps(${n})`);
});
test("MUREC: no y stops at the step limit", () => {
  try { run("murec", "f = COMP(succ, pi[2,2])\ng = mu(f)", [3], 1000); }
  catch (e) { assert(/step limit/.test(e.message), e.message); return; }
  throw new Error("did not stop");
});
test("MUREC: mu needs an argument to search", () => parseError("murec", "c = mu(zero)"));
test("PRIMREC has no mu, but points to MUREC", () =>
  assert(/MUREC/.test(parseError("primrec", "f = mu(pi[1,1])").message), "hint"));
test("PR: no recursion by name", () => parseError("primrec", "f = REC(zero, COMP(f, pi[2,1]))"));
test("named inputs and output", () =>
  assert(run("while", "INPUT a, b\nOUTPUT a\nWHILE (b != 0) { a := a + 1  b := b - 1 }", [2, 5]) === 7n, "wrong result"));
test("wrong number of inputs is an error", () => {
  try { run("loop", "INPUT a, b\nOUTPUT a", [1]); } catch (e) { assert(e instanceof LangError, e.message); return; }
  throw new Error("no error");
});
test("all variables are reported in order", () => {
  const lang = byId("loop"), ctx = { steps: 0, maxSteps: 100, trace: null };
  lang.run(lang.parse("INPUT n\nOUTPUT r\ntmp = tmp + 1\nr = r + 1"), [4n], ctx);
  assert([...ctx.vars].map(([x, v]) => x + "=" + v).join(" ") === "n=4 r=1 tmp=1", "got " + [...ctx.vars]);
});
test("check uses named variables", () => {
  const r = checkProgram(byId("loop"), "ENSURES r == n + 2\nINPUT n\nOUTPUT r\nLOOP (n) { r = r + 1 }\nr = r + 1", 3, 100);
  assert(!r.ok && r.names[0] === "n" && r.output === "r", JSON.stringify(r, (k, v) => typeof v === "bigint" ? String(v) : v));
});
test("check finds counterexample", () => {
  const r = checkProgram(byId("loop"), "ENSURES x0 == x1 + x2\nLOOP (x1) { x0 = x0 + 1 }", 3, 1000);
  assert(!r.ok && r.line === 1, "no counterexample");
});

// The assertion language.
const evalSpec = (text, env = {}) => vm.runInContext("(t, env) => evalExpr(parseExpr(t, 1), env)", ctx)(text, env);
test("spec: AND, OR, NOT", () => {
  assert(evalSpec("1 < 2 AND NOT 2 < 1 or 1 > 2") === 1n, "AND/NOT/or");
  assert(evalSpec("NOT (1 < 2 OR 2 < 1)") === 0n, "NOT ( … )");
  assert(evalSpec("NOT x < 1 AND NOT NOT x == 2", { x: 2n }) === 1n, "NOT applies to the whole comparison");
});
test("spec: ==> and <==>", () => {
  const T = "1 < 2", F = "2 < 1";
  const cases = [[`${F} ==> ${F}`, 1n], [`${F} ==> ${T}`, 1n], [`${T} ==> ${F}`, 0n], [`${T} ==> ${T}`, 1n],
                 [`${T} <==> ${T}`, 1n], [`${F} <==> ${F}`, 1n], [`${T} <==> ${F}`, 0n],
                 [`${T} ==> ${T} ==> ${F}`, 0n], [`${F} ==> ${T} ==> ${F}`, 1n], // right-associative
                 ["x > 0 ==> x / x == 1", 1n]];                                  // no division by zero for x = 0
  for (const [t, v] of cases) assert(evalSpec(t, { x: 0n }) === v, t);
});
test("spec: IF THEN ELSE", () => {
  assert(evalSpec("(IF x > 0 THEN x ELSE -x) == 3", { x: -3n }) === 1n, "abs");
  assert(evalSpec("(IF x == 0 THEN 0 ELSE 10 / x) == 0", { x: 0n }) === 1n, "only one branch is evaluated");
  assert(evalSpec("6 == 1 + IF 1 > 2 THEN 1 ELSE 2 + 3") === 1n, "ELSE extends to the right");
  assert(evalSpec("IF 1 < 2 THEN x > 0 ELSE x < 0", { x: 1n }) === 1n, "branches can be conditions");
});
test("spec: conditions must be conditions", () => {
  for (const t of ["x", "IF x THEN 1 ELSE 2", "x AND x > 0", "NOT x", "x ==> x > 0", "(x > 0) + 1",
                   "(x > 0) == (x > 1)", "IF x > 0 THEN 1 ELSE x > 0", "x + 1"]) {
    let msg = null;
    try { evalSpec(t, { x: 1n }); } catch (e) { msg = e.message; }
    assert(msg !== null, "accepted: " + t);
  }
});
test("spec: number compared with a condition: helpful message", () => {
  try { evalSpec("r == (x == 1 OR y == 1)", { r: 1n, x: 1n, y: 0n }); }
  catch (e) { assert(/IF b THEN 1 ELSE 0/.test(e.message), e.message); return; }
  throw new Error("accepted");
});
test("spec: 1/0 results via IF", () =>
  assert(evalSpec("r == IF x == 1 OR y == 1 THEN 1 ELSE 0", { r: 1n, x: 0n, y: 1n }) === 1n, "wrong"));
test("spec: && is rejected with a hint", () => {
  try { evalSpec("1 < 2 && 1 < 2"); } catch (e) { assert(/AND/.test(e.message), e.message); return; }
  throw new Error("no error");
});

// Export and import of the user's programs.
test("programs: no limit on the number of programs", () => {
  storage.clear();
  const lang = byId("loop"), list = [];
  for (let i = 0; i < 100; i++) addProgram(list, `x = ${i}`, "");
  savePrograms(lang, list);
  assert(loadPrograms(lang).length === 100, "programs were dropped");
});
test("import: what is skipped, what clashes", () => {
  storage.clear();
  const lang = byId("while"), mine = [];
  addProgram(mine, "PROGRAM A\nx = 1", "");
  addProgram(mine, "PROGRAM B\nx = 1", "");
  addProgram(mine, "x = 7", "");
  mine.forEach((p, i) => { p.edited = 1000 + i; });
  savePrograms(lang, mine);
  const file = { format: "tcs-workbench-programs", version: 1, programs: { while: [
    { code: "PROGRAM A\nx = 1", inputs: "", edited: 5 },      // same name, same code: skipped
    { code: "PROGRAM B\nx = 2", inputs: "", edited: 1001 },   // same name, same date: skipped
    { code: "PROGRAM B\nx = 3", inputs: "", edited: 9 },      // same name, different: clash
    { code: "x = 7", inputs: "", edited: 2 },                  // no name: always offered
    { code: "PROGRAM C\nx = 4", inputs: "", edited: 3 },      // new
  ], cobol: [{ code: "x", inputs: "" }] } };
  const plan = planImport(file, LANGUAGES);
  assert(plan.same === 2 && plan.unknown === 1 && plan.items.length === 3, JSON.stringify({ same: plan.same, unknown: plan.unknown, n: plan.items.length }));
  assert(plan.items[0].existing.length === 1 && plan.items[1].existing.length === 0 && plan.items[2].existing.length === 0, "clashes");
  let threw = false;
  try { planImport({ hello: 1 }, LANGUAGES); } catch { threw = true; }
  assert(threw, "a foreign file must be rejected");
});
test("import: skip, add next to, replace", () => {
  storage.clear();
  const lang = byId("loop"), mine = [];
  addProgram(mine, "PROGRAM A\nx = 1", "");
  addProgram(mine, "PROGRAM B\nx = 1", "");
  savePrograms(lang, mine);
  const file = { format: "tcs-workbench-programs", version: 1, programs: { loop: [
    { code: "PROGRAM A\nx = 2", inputs: "", edited: 1 }, { code: "PROGRAM B\nx = 2", inputs: "", edited: 1 },
    { code: "PROGRAM C\nx = 2", inputs: "", edited: 1 } ] } };
  const r = applyImport(planImport(file, LANGUAGES), ["replace", "add", "skip"]);
  const names = loadPrograms(lang).map(p => p.code.replace("\n", " ")).sort().join(" | ");
  assert(r.added === 1 && r.replaced === 1 && r.skipped === 1 && r.ok, JSON.stringify(r));
  assert(names === "PROGRAM A x = 2 | PROGRAM B x = 1 | PROGRAM B x = 2", names);
});
test("export: all languages, round trip", () => {
  storage.clear();
  savePrograms(byId("primrec"), [{ id: "a", code: "PROGRAM P\nf = succ", inputs: "1", edited: 7, permalink: "1-2" }]);
  const data = JSON.parse(JSON.stringify(exportPrograms(LANGUAGES)));
  assert(Object.keys(data.programs).join() === "primrec" && data.programs.primrec[0].permalink === "1-2", JSON.stringify(data));
  assert(planImport(data, LANGUAGES).same === 1, "re-importing the export finds everything already there");
});

// Permalinks: answers as returned by the permalink service (shortened).
test("permalink: LANGUAGE line round trip", () => {
  const code = "INPUT x\nOUTPUT y\ny = x + 1\n";
  const d = decodePermalinkProgram(encodePermalinkProgram("WHILE", code));
  assert(d.language === "WHILE" && d.code === code, JSON.stringify(d));
  const d2 = decodePermalinkProgram(encodePermalinkProgram("WHILE + LOOP", code));
  assert(d2.language === "WHILE + LOOP" && d2.code === code, JSON.stringify(d2));
  let rejected = false;
  try { decodePermalinkProgram("x0 = 0;\n"); } catch { rejected = true; }
  assert(rejected, "a program without LANGUAGE line must be rejected");
});
test("permalink: id from save-perma.php", () => {
  const html = `<p>\nPermalink:\n<a href="https://example.org/service/?ex=1700000000-1234567890">https://example.org/service/?ex=1700000000-1234567890</a></p>`;
  assert(permalinkIdFrom(html) === "1700000000-1234567890", "wrong id");
  const now = `<p>Permalink: <a href="https://example.org/workbench/#ex=1700000000-42">…</a></p>`;
  assert(permalinkIdFrom(now) === "1700000000-42", "wrong id (#ex=)");
});

// The user's programs (programs.js).
test("programs: unchanged examples are not stored", () => {
  const lang = byId("loop"), list = [];
  assert(recordEdit(lang, list, null, lang.examples[0].code, "1, 2") === null && list.length === 0, "stored");
});
test("programs: editing an example creates one program, further edits update it", () => {
  const lang = byId("loop"), list = [];
  const id = recordEdit(lang, list, null, "x = 1", "");
  assert(id && list.length === 1, "not created");
  assert(recordEdit(lang, list, id, "x = 2", "5") === id && list.length === 1 && list[0].code === "x = 2" && list[0].inputs === "5", "not updated");
});
test("programs: shared programs are never changed", () => {
  const lang = byId("while"), list = [];
  const id = addProgram(list, "x = 1", "", "123-456");
  assert(addProgram(list, "x = 1", "", "123-456") === id && list.length === 1, "duplicate for the same permalink");
  assert(recordEdit(lang, list, id, "x = 1", "7") === id, "changing the inputs keeps the program");
  const copy = recordEdit(lang, list, id, "x = 2", "7");
  assert(copy !== id && list.length === 2 && list.find(p => p.id === id).code === "x = 1", "shared program was changed");
});
test("programs: stored, sorted, deleted", () => {
  const lang = byId("primrec"), list = [];
  recordEdit(lang, list, null, "a = zero", "");
  list[0].edited = 1;
  const b = recordEdit(lang, list, null, "b = succ", "");
  savePrograms(lang, list);
  const back = loadPrograms(lang);
  assert(back.length === 2 && back[0].id === b, "wrong order");
  assert(deleteProgram(back, b).code === "b = succ" && back.length === 1, "not deleted");
});
test("programs: the single saved program of earlier versions is taken over", () => {
  const lang = byId("while");
  storage.set(`v${STORAGE_VERSION}:code:while`, "x = 42");
  storage.set(`v${STORAGE_VERSION}:inputs:while`, "3");
  const list = loadPrograms(lang);
  assert(list.length === 1 && list[0].code === "x = 42" && list[0].inputs === "3", JSON.stringify(list));
});
test("programs: empty programs are dropped, except the current one", () => {
  const list = [];
  const a = addProgram(list, "", ""), b = addProgram(list, "  \n", ""), c = addProgram(list, "x = 1", "");
  assert(dropEmptyPrograms(list, a) && list.length === 2 && list.some(p => p.id === a) && !list.some(p => p.id === b), "wrong programs dropped");
});
// Static checks: variables without a value.
const warningsOf = (langId, code) => byId(langId).parse(code).warnings.map(w => w.x + "@" + w.line).join(" ");
test("LOOP over a variable without a value is an error", () => {
  const e = parseError("loop", "INPUT n\nOUTPUT r\nLOOP (k) { r = r + 1 }");
  assert(e.line === 3 && /no value/.test(e.message), e.message);
  parseError("loop", "INPUT n\nLOOP (n) { k = 0 }\nLOOP (k) { n = n + 1 }"); // assigned only inside a loop
  byId("loop").parse("INPUT n\nk = 0\nLOOP (n) { LOOP (k) { k = k + 1 } }");  // fine
  byId("loop").parse("LOOP (x1) { x0 = 0 }");                                    // x1: default input
});
test("LOOP: reading a variable without a value is a warning", () => {
  assert(warningsOf("loop", "INPUT n\nOUTPUT r\nr = r + 1\nr = r + 1") === "r@3", warningsOf("loop", "INPUT n\nOUTPUT r\nr = r + 1\nr = r + 1"));
  assert(warningsOf("loop", "INPUT n\nLOOP (n) { r = 0 }\nr = r + 1") === "r@3", "assigned only in a loop");
});
test("WHILE: reading a variable without a value is a warning", () => {
  const w = c => warningsOf("while", c);
  assert(w("INPUT x\nz = z + 1\nWHILE (q != 0) { x = x - 1 }") === "z@2 q@3", w("INPUT x\nz = z + 1\nWHILE (q != 0) { x = x - 1 }"));
  assert(w("INPUT x\ny = 0\nWHILE (x != 0) { x = x - 1 }\ny = y + 1") === "", "assigned before the loop");
  assert(w("INPUT x\nWHILE (x != 0) { y = 0  x = 0 }\ny = y + 1") === "y@3", "assigned only in the loop");
  assert(w("FUN f(a) { c = c + 1\nRETURN r }\nx0 = 0\nx0 = f(x0)") === "c@1 r@2", "in a function");
  assert(w("x0 = f(u)\nFUN f(a) { RETURN a }") === "u@1", "call arguments");
});

test("PROGRAM: optional name before everything else", () => {
  assert(splitDirectives("// comment\nPROGRAM Add  // the name\nINPUT x\n").name === "Add", "name");
  assert(splitDirectives("INPUT x\n").name === null, "no name");
  for (const code of ["INPUT x\nPROGRAM Add", "PROGRAM Add\nPROGRAM Sub", "PROGRAM my program", "PROGRAM", "ENSURES x0 == 0\nPROGRAM A"])
    try { splitDirectives(code); throw new Error("accepted: " + code); } catch (e) { assert(e instanceof LangError, e.message); }
  assert(run("loop", "PROGRAM Inc\nINPUT x\nOUTPUT y\nLOOP (x) { y = y + 1 }\ny = y + 1", [2]) === 3n, "run with PROGRAM");
  assert(run("primrec", "PROGRAM S\nf = succ", [4]) === 5n, "PRIMREC with PROGRAM");
  assert(run("loop", "program = program + 1\nx0 = x0 + 1", []) === 1n, "a variable called program");
});
test("programs: menu label", () => {
  const now = new Date(2026, 10, 3, 17, 0);
  const label = programLabel({ code: "x = 1\n\ny = 2\n", edited: new Date(2026, 10, 3, 16, 42).getTime(), permalink: "1-2" }, now);
  assert(label === "16:42 · 2 lines · shared", label);
  const named = programLabel({ code: "PROGRAM Fib\nx = 1\n", edited: new Date(2026, 10, 3, 16, 42).getTime() }, now);
  assert(named === "Fib · 16:42", named);
});

console.log(failures ? `\n${failures} test(s) failed` : "\nall tests passed");
process.exit(failures ? 1 : 0);
