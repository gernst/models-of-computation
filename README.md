# Computability Workbench

A web page where you write and run LOOP and WHILE programs and primitive recursive functions, and test them against a specification.
It is plain HTML and JavaScript: no build step, no dependencies, no server.

## Use

Open `index.html` in a browser (double-click works).

- **Run** (Ctrl+Enter, or Enter in the inputs field) executes the program on the given inputs and lists all variables, one per line.
- The **step limit** stops non-terminating programs.
- **Trace** shows the variable values after each step (or each function call, for primitive recursion).
- **Check** runs the program on all inputs from 0 to N and tests the specification:
  ```
  INPUT x, y
  OUTPUT quotient
  REQUIRES y > 0
  ENSURES  quotient == x / y
  ```
  This is testing, not a proof.
- Every program the user writes or edits is kept in the browser (`localStorage`, no limit) and listed under "Your programs" in the Example menu; unchanged examples are not stored. Loading an example never deletes anything, and Delete can be undone. Shared programs are never changed: editing one creates a copy. On page load (and when switching languages), the example or program that was open last is shown again; if there is none, the most recently edited program, else the first example. Export and import of programs (`transfer.js`) is implemented but disabled: `index.html` does not load it, so it is not part of the page or the bundle. Increasing `STORAGE_VERSION` in `programs.js` deletes all saved programs, so only do that if the stored format changes; changed examples need no new version.
- **Links:** `index.html#lang=whileloop&ex=Sum` opens the example `Sum` of WHILE + LOOP. `lang` is a language id or name; `ex` is the name an example declares in its `PROGRAM` line (case does not matter), looked up in that language or, without `lang`, in the first language in menu order that has it. If no example has that name, `ex` is the id of a shared program (permalink, `#ex=<id>`). `#lang=primrec` only switches the language. Links with `?` instead of `#` work too (the old tool's permalinks were `?ex=<id>`); the address bar then shows them with `#`. While an unchanged example is open, the address bar shows its link; editing it removes the link.

## Files

| File | Contents |
|---|---|
| `index.html`, `style.css` | the page |
| `impressum.html` | legal notice and privacy note (fill in the server privacy-policy link before publishing) |
| `app.js` | UI glue; it knows nothing about specific languages |
| `common.js` | tokenizer, `Parser` helper, step counting, INPUT/OUTPUT header and variables, `ENSURES`/`REQUIRES` checker |
| `lang-loop.js` | LOOP over the natural numbers |
| `lang-while.js` | WHILE and WHILE + LOOP |
| `lang-wombat.js` | WOMBAT, for the Working Wombat Challenge: WHILE + LOOP without inputs and procedures |
| `lang-primrec.js` | PRIMREC, primitive recursion: `zero`, `succ`, `pi[n,i]`, `COMP(…)`, `REC(g,h)` |
| `lang-primfun.js` | PRIMFUN: primitive recursion as equations, `FUN f(x, y + 1) = …` |
| `programs.js` | the user's programs in the browser (history, Delete) |
| `transfer.js` | export and import of programs as a file; **disabled** (not loaded by `index.html`) |
| `permalink.js` | links `#lang=…&ex=…` (or `?…`) (`parseLink`); permalinks: stored with `save-perma.php`, loaded from `experiments/perma/<id>.prog`; `PERMALINK_SERVER = "./"`: next to the page (off when opened as a file) |
| `wombat.php` | the WOMBAT interpreter on the server, a library (no page of its own): a PHP port of `lang-wombat.js` with 64-bit integers (results above about 9.2·10^18 are estimated); `test.js` compares the two |
| `wombat-board.php` | `GET wombat-board.php`: the leaderboard as JSON, the best 10 entries of each table, from the database `experiments/wombat.csv` (only names, results, sizes, times) |
| `save-perma.php` | stores a shared program as `experiments/perma/<id>.prog` (POST `prog1`, optional `name1`); a WOMBAT program is scored with `wombat.php` and, if it has a result, entered into the database `experiments/wombat.csv` (format: see the script) |
| `leaderboard.js` | the leaderboard of the Working Wombat Challenge: the view `index.html#leaderboard` instead of the editor; loads the tables from `wombat.php` and reloads them every minute; example data without the web server |
| `test.js` | `node test.js` runs every example and some unit tests |

## Adding a language

1. Create `lang-foo.js` that pushes one object:

   ```js
   LANGUAGES.push({
     id: "foo",                     // used for saving code in the browser
     name: "FOO",                   // shown in the dropdown
     help: "syntax summary …",      // shown under "Syntax help"
     examples: [{ inputs: "3, 4", code: "PROGRAM Addition\n…" }], // the name comes from the PROGRAM line
     parse(code) { … return program; },          // throw new LangError(msg, line) on errors
     run(program, inputs, ctx) { … return result; }, // inputs: BigInt[]; call tick(ctx) once per step;
                                                     // optionally set ctx.vars = Map(name → value) to list variables
     keywords: ["FOO", "BAR"],      // highlighted in the editor (add keywordsAnyCase: true if case does not matter)
     signature: program => ({ inputs: ["x", "y"], output: "sum" }), // optional; default x1, x2, … and x0
     // optional, for the page: integers: true (always over the integers), noInputs, noVerification,
     // noTrace, noSteps (hide those parts), noContracts (REQUIRES and ENSURES are not part of the language), timeLimit: ms (shown instead of the step limit; run must enforce it,
     // with ctx.deadline), size: program => n (shown next to Run), shareName (a name field for sharing),
     // link: { href, text, title } (a link in that row, e.g. WOMBAT's leaderboard)
   });
   ```

2. Add `<script src="lang-foo.js"></script>` to `index.html`, before `app.js`.
3. Run `node test.js`. Every example must start with a `PROGRAM` line whose name is unique in the language (the menu and links use it). Every example is run; add its specification to `SPECS` in `test.js` to have it checked as well.

Helpers from `common.js`:
- `new Parser(code)` with `peek`, `next`, `at`, `atKeyword`, `expect`, `expectKeyword`, `number` and `error`.
- `tick(ctx)` enforces the step limit.
- `record(ctx, line, () => text)` adds a line to the trace.

`lang-loop.js` or `lang-while.js` (about 100 lines each) are good templates.
A GOTO language, for example, needs only a new parser and a loop over a program counter.

## Single file

`node bundle.js` writes `tcs-workbench-<version>.html`: the whole tool (HTML, CSS, all JavaScript and the Impressum) in one file that works offline and can be sent around or opened directly.

## Version

The version number is shown at the top right of the page (`<span class="version">` in `index.html`). It is updated when a major change is committed.

## Deploy

Copy these files to any web server, for example:

```bash
rsync -av *.html style.css *.js user@server:public_html/workbench/
```

You can also push to GitHub or GitLab and enable Pages for the repository root.

## Conventions (adjust to match the lecture)

- **LOOP** computes on natural numbers, and the number of `LOOP (x)` iterations is fixed when the loop starts.
- **WHILE** computes on natural numbers, like LOOP. Until 16 Nov 2026 WHILE and WHILE + LOOP computed on the integers (`x - 1` could become negative); to grade solutions written then, the checkbox **Integers (old)** brings back that semantics for the program in the editor, and a permalink saved before the cutoff (`WHILE_INTEGERS_BEFORE` in `lang-while.js`, end of 16 Nov) opens with it switched on. The save time is the `Last-Modified` header of `experiments/perma/<id>.prog`; without that header the checkbox must be set by hand. Like LOOP it has no general assignment: only `x = 0`, `x = x + 1` and `x = x - 1` (modified subtraction: `0 - 1 = 0`). WHILE programs contain no LOOP and no IF; conditions are single tests `(x != 0)`. (Functions with `FUN … RETURN` are still implemented in `lang-while.js` but no longer documented or used in the examples.)
- **WHILE + LOOP** is WHILE with `LOOP (x) { … }` in addition (defined in `lang-while.js`, same parser with a flag): the number of iterations is the value of x at the start, none if it is 0; LOOP over a variable without a value is an error, as in LOOP. It also has procedures: `DEF f(a, b) { … RETURN r }`, called as `x = f(y, 3)`, with parameters passed by value and local variables (the same machinery as the undocumented `FUN` in WHILE).
- **WOMBAT** (`lang-wombat.js`) is the language of the Working Wombat Challenge (a busy beaver for WHILE + LOOP programs): a program without inputs should terminate with an output as large as possible for its size. It is WHILE + LOOP without procedures, inputs (INPUT) and contracts (REQUIRES, ENSURES), over the natural numbers (`0 - 1 = 0`); all variables start at 0, without warnings. There is no Trace, no step count in the output and no step limit: every run stops after 5 s (`WOMBAT_TIME_LIMIT`; `tick` checks `ctx.deadline` every 65536 steps), and the page says "Running …" meanwhile. The size is the number of statements (a loop counts 1 plus its body) and is shown next to Run; instead of Inputs and Verification there is an optional Name for sharing, which is only kept in the browser for now (where it is stored on the server is not decided yet). Its interpreter (`runWombat`) accelerates loops: when a loop is reached, one iteration is summarized as an affine map of the variables (the step counter included, so the steps stay exact), and `LOOP` and count-down `WHILE` loops apply its n-th power; variables the loop does not assign are constants meanwhile, inner loops are summarized too, and `x - 1` only where `x ≥ 1` is certain. Loops that cannot be summarized run iteration by iteration. A `WHILE` whose variable can never become 0 again is reported as not terminating; numbers over 2^20 bits (`WOMBAT_MAX_BITS`) stop the program. Next to it runs an estimate (`estimateWombat`): exact below the limit, and beyond it with approximate numbers 2^2^…^2^x (a height and a floating-point x); loops whose summary gets too large have the n-th power of their summary estimated from how its coefficients grow, or run a few iterations whose growth (linear, quadratic, at a logarithmic level, or one tower level per iteration) is extrapolated. When the exact evaluation stops (too large, or the time limit), the estimate is shown instead, e.g. `x ≈ 10^10^…^10^1.992E619 (2047 times 10^)`; next to exact results it is shown where it is approximate. It is an estimate, not a bound. `test.js` compares it with exact values, and the accelerated interpreter with step-by-step execution (results, all variables and steps) on the examples, typical loops and 400 random programs.
- **LOOP** has no general assignment: the only statements are `x = 0` (reset), `x = x + 1` (increment) and `LOOP (x) { … }`. Copying and subtraction are programmed with loops.
- **Static checks (LOOP/WHILE):** a variable has a value if it is an input or certainly assigned before (assignments in loop bodies do not count after the loop). `LOOP (x)` over a variable without a value is an error; reading one is a warning, shown above the result.
- **All languages:** an optional first line `PROGRAM <name>` names the program (only comments may come before it); the name is shown in the Example menu under "Your programs".
- **LOOP/WHILE:** variables can have any name. The optional header `INPUT a, b` / `OUTPUT c` names the inputs and the result (default `x1, x2, …` and `x0`); all other variables start at 0. Loop bodies use braces: `LOOP (x1) { … }` and `WHILE (x1 != 0) { … }`. Keywords can be in any case. Assignments are written `x = x + 1` (`:=` is accepted too); no other constants than 0 and 1. Semicolons between statements are optional (one statement per line by convention).
- **PRIMREC:** natural numbers; recursion is on the *last* argument: `f(x̄,0) = g(x̄)`, `f(x̄,y+1) = h(x̄, y, f(x̄,y))`.
- **PRIMFUN** (`lang-primfun.js`) is primitive recursion written as equations: `FUN f(x, 0) = e0` followed by `FUN f(x, y + 1) = e1`, where `e1` may use `f` only as `f(x, y)`; also `FUN f(x, y) = e` without recursion. Expressions are numbers, variables, `succ(e)` and calls of functions defined before; no projections. In ENSURES, inputs are named like the parameters of the main function and the result like the function.
- **MUREC** is PRIMREC with the minimization operator `mu(f)` in addition (same parser with a flag, in `lang-primrec.js`): `mu(f)(x̄)` is the least y with `f(x̄, y) = 0`; if there is none, the search does not stop (step limit).
- **Steps:** a step is one executed assignment, loop iteration or WHILE test, or one function application or call.

## License

Copyright 2026 Gidon Ernst. Licensed under the Apache License, Version 2.0; see [LICENSE](LICENSE).
