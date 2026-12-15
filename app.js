"use strict";
// User interface. Knows nothing about specific languages; everything comes from LANGUAGES.
// The user's own programs are kept by programs.js, permalinks are handled by permalink.js.

const $ = id => document.getElementById(id);
const editor = $("code"), gutter = $("gutter"), highlight = $("highlight"), output = $("output");
const LINE_HEIGHT = 20; // must match style.css
let lang = LANGUAGES[0];
let programs = []; // the stored programs of `lang`
let current = null; // id of the program in the editor, or null for an unchanged example

function option(parent, value, text) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = text;
  parent.append(o);
}

/**
 * Switch the language and show what was open last in it; if that is unknown or gone,
 * the most recently edited program, or else the first example.
 */
function selectLanguage(id) {
  lang = LANGUAGES.find(l => l.id === id) ?? LANGUAGES[0];
  $("language").value = lang.id;
  save("language", lang.id);
  $("help").textContent = lang.name + "\n\n" + lang.help;
  $("integersLabel").hidden = !lang.integersOption;
  // what the language does without (see lang-wombat.js)
  $("inputsLabel").hidden = !!lang.noInputs;
  $("verification").hidden = !!lang.noVerification;
  $("size").hidden = !lang.size;
  $("traceLabel").hidden = !!lang.noTrace;
  $("maxStepsLabel").hidden = !!lang.timeLimit;
  $("timeLimit").hidden = !lang.timeLimit;
  $("langLink").hidden = !lang.link;
  if (lang.link) Object.assign($("langLink"), { href: lang.link.href, textContent: lang.link.text, title: lang.link.title ?? "" });
  $("timeLimit").textContent = lang.timeLimit ? `Time limit: ${lang.timeLimit / 1000} s` : "";
  $("shareNameLabel").hidden = !(lang.shareName && permalinksOn);
  programs = loadPrograms(lang);
  const last = load("open:" + lang.id) ?? ""; // "e<index>" or "p<id>", see rememberOpen
  const p = programs.find(p => "p" + p.id === last);
  if (p) showProgram(p);
  else if (/^e\d+$/.test(last) && lang.examples[Number(last.slice(1))]) showExample(Number(last.slice(1)));
  else showMostRecent();
  show("", "");
}

/** Remember what is open, so that a reload shows it again. */
function rememberOpen(value) {
  save("open:" + lang.id, value);
}

function showMostRecent() {
  const recent = programs.reduce((a, p) => (!a || p.edited > a.edited ? p : a), null);
  if (recent) showProgram(recent);
  else showExample(0);
}

function setEditor(code, inputs) {
  editor.value = code;
  $("inputs").value = inputs ?? "";
  editor.scrollTop = 0;
  updateGutter();
  updateSize();
}

/** For languages with a size (WOMBAT): the size of the program in the editor. */
function updateSize() {
  if (!lang.size) return;
  let size = "?";
  try { size = lang.size(lang.parse(splitDirectives(editor.value, !lang.noContracts).code)); } catch { /* not a program (yet) */ }
  $("size").textContent = `Size: ${size}`;
}

function showExample(i) {
  const ex = lang.examples[i];
  current = null;
  rememberOpen("e" + i);
  setEditor(ex.code, ex.inputs);
  setIntegers(false);
  updateMenu();
  $("copyLink").hidden = true;
  setLink(exampleLink(lang, ex));
}

function showProgram(p) {
  current = p.id;
  rememberOpen("p" + p.id);
  setEditor(p.code, p.inputs);
  setIntegers(!!p.integers);
  updateMenu();
  setPermalink(p.permalink);
}

const currentProgram = () => programs.find(p => p.id === current);

/** Does the program run over the integers? Always for such languages; for WHILE, the earlier semantics. */
const integersOn = () => !!lang.integers || (!!lang.integersOption && $("integers").checked);

function setIntegers(on) {
  $("integers").checked = on;
  updateMinValue();
}

/** The "Integers" checkbox belongs to the program in the editor (an example: only until it is edited). */
function integersChanged() {
  const p = currentProgram();
  if (p) {
    if ($("integers").checked) p.integers = true; else delete p.integers;
    store();
    updateMenu();
  }
  updateMinValue();
  show("", "");
}

/** Rebuild the Example menu: the examples, then the user's programs (newest first). */
function updateMenu() {
  if (dropEmptyPrograms(programs, current)) store();
  const menu = $("example");
  menu.replaceChildren();
  const examples = document.createElement("optgroup");
  examples.label = "Examples";
  lang.examples.forEach((ex, i) => option(examples, "e" + i, exampleName(ex)));
  menu.append(examples);
  if (programs.length) {
    const own = document.createElement("optgroup");
    own.label = "Your programs";
    [...programs].sort((a, b) => b.edited - a.edited).forEach(p => option(own, "p" + p.id, programLabel(p)));
    menu.append(own);
  }
  menu.value = current ? "p" + current : "e" + Math.max(0, lang.examples.findIndex(ex => ex.code === editor.value));
  $("delete").disabled = !current;
}

// ---------------------------------------------------------------- keeping the user's programs

let storageWarned = false;

/** Save the programs of the current language; warn once if the browser refuses. */
function store() {
  if (!savePrograms(lang, programs) && !storageWarned) {
    storageWarned = true;
    show("Warning: your programs could not be saved in this browser (storage full or disabled).", "bad");
  }
}

/** The user changed the code or the inputs: store it (see recordEdit in programs.js). */
function edited() {
  const before = current;
  current = recordEdit(lang, programs, current, editor.value, $("inputs").value);
  if (current && current !== before) rememberOpen("p" + current);
  const p = currentProgram();
  if (p && $("integers").checked && lang.integersOption) p.integers = true; // e.g. an edited example
  store();
  updateMenu();
  if (current !== before) setPermalink(null); // a new program has no link (yet)
}

/** A line in the output with a button, e.g. "Program deleted. [Undo]". */
function notice(text, buttonText, onClick) {
  show(text + "  ", "ok");
  const b = document.createElement("button");
  b.textContent = buttonText;
  b.addEventListener("click", onClick);
  output.append(b);
}

function onMenuChange(value) {
  const prev = currentProgram();
  if (value[0] === "e") showExample(Number(value.slice(1)));
  else showProgram(programs.find(p => "p" + p.id === value));
  keptNotice(prev);
}

/** After switching away from the user's program `prev` (or null): say where it is kept. */
function keptNotice(prev) {
  if (prev && prev.id !== current && prev.code.trim() !== "")
    notice(`Your previous program (${programLabel(prev)}) is kept under "Your programs" in the Example menu.`,
           "Open it again", () => { showProgram(prev); show("", ""); });
  else show("", "");
}

function newProgram() {
  const prev = currentProgram();
  const id = addProgram(programs, "", "");
  store();
  showProgram(programs.find(p => p.id === id));
  editor.focus();
  keptNotice(prev);
}

function duplicateProgram() {
  const prev = currentProgram(), example = lang.examples.findIndex(ex => ex.code === editor.value);
  const id = addProgram(programs, editor.value, $("inputs").value);
  store();
  showProgram(programs.find(p => p.id === id));
  notice("This is a copy, which you can change. The original is kept.", "Open the original", () => {
    if (prev) showProgram(prev); else showExample(Math.max(0, example));
    show("", "");
  });
}

function deleteCurrent() {
  const l = lang, p = deleteProgram(programs, current);
  if (!p) return;
  store();
  showMostRecent();
  notice(`Program deleted (${programLabel(p)}).`, "Undo", () => {
    if (lang !== l) selectLanguage(l.id);
    programs.push(p);
    store();
    showProgram(p);
    show("", "");
  });
}

/** Redraw line numbers and syntax highlighting after the code changed. */
function updateGutter() {
  const n = editor.value.split("\n").length;
  gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
  highlight.innerHTML = highlightCode(editor.value, lang.keywords ?? []) + "\n";
  syncScroll();
}

function syncScroll() {
  gutter.scrollTop = highlight.scrollTop = editor.scrollTop;
  highlight.scrollLeft = editor.scrollLeft;
}

const HEADER_WORDS = ["PROGRAM", "INPUT", "OUTPUT", "REQUIRES", "ENSURES"]; // purple at the start of a line
const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const escapeHtml = s => s.replace(/[&<>]/g, c => HTML_ESCAPES[c]);

/**
 * Colour comments, numbers, the language's keywords and the header words. Returns HTML.
 * In REQUIRES/ENSURES lines, the keywords of the condition language (AND, IF, …) are coloured instead,
 * the same in every language. Keywords are only coloured in their proper case (LOOP, not loop),
 * even where the parser accepts any case.
 */
function highlightCode(src, keywords) {
  return src.split("\n").map(line => /^\s*(REQUIRES|ENSURES)\b/i.test(line)
    ? highlightLine(line, SPEC_KEYWORDS)
    : highlightLine(line, keywords)).join("\n");
}

function highlightLine(line, keywords) {
  const span = (cls, text) => `<span class="${cls}">${escapeHtml(text)}</span>`;
  const lineStart = /^\s*/.exec(line)[0].length;
  return line.replace(/(\/\/.*)|([A-Za-z_][A-Za-z0-9_]*)|([0-9]+)|([&<>])/g, (m, comment, word, num, esc, offset) => {
    if (comment) return span("hl-comment", comment);
    if (num) return span("hl-number", num);
    if (esc) return HTML_ESCAPES[esc];
    if (offset === lineStart && HEADER_WORDS.includes(word) && !/^\s*:?=/.test(line.slice(offset + word.length)))
      return span("hl-spec", word);
    if (keywords.includes(word)) return span("hl-keyword", word);
    return word;
  });
}

function show(text, cls) {
  output.textContent = text;
  output.className = cls;
}

function showError(e, prefix = "") {
  if (e instanceof LangError) {
    show(prefix + (e.line ? `Error in line ${e.line}: ` : "Error: ") + e.message, "bad");
    if (e.line) selectLine(e.line);
  } else {
    show(prefix + "Internal error: " + e.message, "bad"); // e.g. stack overflow
    console.error(e);
  }
}

function selectLine(line) {
  const lines = editor.value.split("\n");
  const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  editor.focus();
  editor.setSelectionRange(start, start + (lines[line - 1] ?? "").length);
  editor.scrollTop = Math.max(0, (line - 4) * LINE_HEIGHT);
}

function parseInputs(text) {
  const parts = text.split(/[\s,;]+/).filter(s => s !== "");
  const pattern = integersOn() ? /^-?\d+$/ : /^\d+$/;
  for (const s of parts)
    if (!pattern.test(s))
      throw new LangError(`inputs must be ${integersOn() ? "integers" : "natural numbers"}, but got '${s}'`);
  return parts.map(BigInt);
}

/** The warnings of the static checks (e.g. reading a variable before it has a value), as text. */
function warningsText(program) {
  const ws = program?.warnings ?? [];
  return ws.length ? ws.map(w => `Warning in line ${w.line}: ${w.message}`).join("\n") + "\n\n" : "";
}

function run() {
  if (!lang.timeLimit) return runNow();
  // A run may take up to the time limit and blocks the page meanwhile: say so first, then run
  // once the message is on the screen.
  if ($("run").disabled) return;
  $("run").disabled = true;
  show(`Running … (at most ${lang.timeLimit / 1000} s)`, "");
  requestAnimationFrame(() => setTimeout(() => {
    try { runNow(); } finally { $("run").disabled = false; }
  }));
}

function runNow() {
  const ctx = { steps: 0, maxSteps: Number($("maxSteps").value) || 1000000, trace: $("trace").checked && !lang.noTrace ? [] : null, integers: integersOn() };
  const traceText = () => !ctx.trace ? "" :
    "\n\nTrace:\n" + ctx.trace.map(t => `line ${String(t.line).padStart(3)}:  ${t.text}`).join("\n") +
    (ctx.trace.length >= MAX_TRACE ? `\n… (only the first ${MAX_TRACE} entries are shown)` : "");
  // all variables, one per line (only for languages that set ctx.vars), with the estimates (WOMBAT:
  // ctx.estimate, a Map, see estimateWombat) next to them where they are approximate
  const approx = x => ctx.estimate instanceof Map && ctx.estimate.get(x)?.approximate ? `   ≈ ${ctx.estimate.get(x).text}` : "";
  const varsText = (header = "Variables") => !ctx.vars ? "" :
    `\n\n${header}:\n` + [...ctx.vars].map(([x, v]) => `  ${x} = ${formatNumber(v)}${approx(x)}`).join("\n");
  let program = null;
  try {
    program = lang.parse(splitDirectives(editor.value, !lang.noContracts).code);
    const inputs = lang.noInputs ? [] : parseInputs($("inputs").value);
    const t0 = performance.now();
    const result = lang.run(program, inputs, ctx);
    const ms = (performance.now() - t0).toFixed(1);
    const { output: name } = signatureOf(lang, program);
    show(warningsText(program) + `Result: ${name} = ${formatNumber(result)}${approx(name)}\n` +
         (lang.noSteps ? `(${ms} ms)` : `Steps: ${formatNumber(ctx.steps)}   (${ms} ms)`) + varsText() + traceText(), "ok");
  } catch (e) {
    if (ctx.estimate instanceof Map) return showEstimate(e, program, ctx.estimate);
    showError(e);
    const failed = ctx.estimate?.failed ? `\nNo estimate either: ${ctx.estimate.failed}.` : "";
    output.textContent = warningsText(program) + output.textContent + failed + varsText("Variables when it stopped") + traceText();
  }
}

/** No exact result (too large, or too long), but an estimate (WOMBAT, see estimateWombat). */
function showEstimate(e, program, estimate) {
  const { output: name } = signatureOf(lang, program);
  const line = (x, est) => `${x} ${est.approximate ? "≈" : "="} ${est.text}`;
  show(warningsText(program) + `Result: ${line(name, estimate.get(name))}   (estimate)\n` +
       `Exactly: ${e.message}.\n\nVariables (estimates):\n` +
       [...estimate].map(([x, est]) => "  " + line(x, est)).join("\n"), "ok");
}

function check() {
  const maxValue = Math.max(0, Number($("maxValue").value) || 0);
  try {
    const r = checkProgram(lang, editor.value, maxValue, Number($("maxSteps").value) || 1000000, integersOn());
    const warnings = warningsText(lang.parse(splitDirectives(editor.value).code));
    const skipped = r.skipped ? `, ${r.skipped} skipped by REQUIRES` : "";
    if (r.ok) {
      show(warnings + `✓ All ${r.tested} test case(s) passed (inputs from ${integersOn() ? -maxValue : 0} to ${maxValue}${skipped}).\n` +
           "This is testing, not a proof.", "ok");
      return;
    }
    const args = r.inputs.map((v, i) => `${r.names[i]} = ${v}`).join(", ") || "no inputs";
    if (r.message) show(warnings + `✗ Counterexample: ${args}: ${r.message}`, "bad");
    else {
      show(warnings + `✗ Counterexample: ${args}  →  ${r.output} = ${formatNumber(r.result)}\nENSURES in line ${r.line} is false.`, "bad");
      selectLine(r.line);
    }
  } catch (e) {
    showError(e);
  }
}

/** The lower bound shown next to "Check": 0, or -max over the integers. */
function updateMinValue() {
  $("minValue").textContent = integersOn() ? String(-Math.max(0, Number($("maxValue").value) || 0)) : "0";
}

// ---------------------------------------------------------------- permalinks (see permalink.js)

const permalinksOn = permalinksAvailable(location.protocol); // see permalink.js
const pageUrl = () => location.href.split(/[?#]/)[0]; // the address of the page, without a link
const permalinkUrl = id => pageUrl() + "#ex=" + id;

/** Show the link of the program in the address bar, or remove it (id = null). */
function setPermalink(id) {
  $("copyLink").hidden = !(id && permalinksOn);
  setLink(id ? "ex=" + id : "");
}

/** Put a link  #<params>  (see parseLink in permalink.js) into the address bar, without opening it again. */
function setLink(params) {
  const url = pageUrl() + (params ? "#" + params : "");
  if (url !== location.href) history.replaceState(null, "", url);
}

/** Show the link at once; mention the clipboard only when copying worked. */
function showLink(id, text) {
  const url = permalinkUrl(id);
  show(`${text}:\n${url}`, "ok");
  navigator.clipboard?.writeText(url).then(() => {
    if (output.textContent.endsWith(url)) show(`${text} (copied to the clipboard):\n${url}`, "ok");
  }, () => { /* not allowed */ });
}

async function share() {
  const p = currentProgram();
  if (p?.permalink) return showLink(p.permalink, "This program was already shared, its permalink is");
  const l = lang, code = editor.value, inputs = $("inputs").value;
  show("Saving …", "");
  try {
    const id = await savePermalink(l.name, code, l.shareName ? $("shareName").value : "");
    if (lang === l && editor.value === code) { // still the same program in the editor
      if (p && p.code === code) p.permalink = id;
      else { current = addProgram(programs, code, inputs, id); rememberOpen("p" + current); }
      store();
      updateMenu();
      setPermalink(id);
    }
    showLink(id, "Permalink");
  } catch (e) {
    show("Sharing failed: " + e.message, "bad");
  }
}

/**
 * Open what a link asks for (see parseLink in permalink.js): a language, an example, or a shared
 * program. `params` is the part of the address from # (or from ?, which is accepted, too).
 */
function openLink(params) {
  const link = parseLink(params, LANGUAGES);
  if (!link) return;
  // the user's program is only replaced in the same language (the other one stays open in its language)
  const prev = !link.lang || link.lang === lang ? currentProgram() : null;
  if (link.lang && link.lang !== lang) selectLanguage(link.lang.id);
  if (link.example !== undefined) showExample(link.example);
  if (link.permalink !== undefined) {
    if (permalinksOn) return loadShared(link.permalink, link.lang);
    link.error = `there is no example '${link.permalink}'` + (link.lang ? ` in ${link.lang.name}` : "");
  }
  if (link.example === undefined) showCurrentLink(); // a language only, or nothing found
  if (link.error) {
    show(`Could not open the link: ${link.error}.`, "bad");
  } else keptNotice(prev);
}

/** Put the link of what is in the editor into the address bar again (after a link that did not work). */
function showCurrentLink() {
  const p = currentProgram();
  if (p) setPermalink(p.permalink ?? null);
  else setLink(exampleLink(lang, lang.examples[Number($("example").value.slice(1))]));
}

/** Open the shared program with this id and keep it under "Your programs". */
async function loadShared(id, exampleLang) {
  try {
    const { language, code, saved } = await loadPermalink(id);
    const l = LANGUAGES.find(l => l.name.toUpperCase() === language.toUpperCase());
    if (!l) throw new Error(`unknown language '${language}'`);
    if (l !== lang) selectLanguage(l.id);
    // shared before the semantics changed: run it with the earlier semantics (see integersBefore)
    const old = !!l.integersOption && saved !== null && saved < l.integersBefore;
    const pid = addProgram(programs, code, "", id, old);
    store();
    const p = programs.find(p => p.id === pid);
    showProgram(p);
    const when = saved === null ? "" : ` (shared ${new Date(saved).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })})`;
    const note = !l.integersOption ? "" : p.integers
      ? "\nIt runs over the integers, as before 16 Nov: x - 1 may become negative (checkbox Integers)."
      : saved === null ? "\nThe server does not say when it was shared: for a program from before 16 Nov, switch on Integers." : "";
    show(`Shared program loaded${when}.${note}`, "ok");
  } catch (e) {
    showCurrentLink();
    if (/no shared program/.test(e.message)) // see fetchText in permalink.js
      show(`Could not open the link: there is no example or shared program '${id}'` +
           (exampleLang ? ` (no example of this name in ${exampleLang.name})` : "") + ".", "bad");
    else show("Could not load the shared program: " + e.message, "bad");
  }
}

// ---------------------------------------------------------------- wiring
$("maxValue").addEventListener("input", updateMinValue);
$("integers").addEventListener("change", integersChanged);

LANGUAGES.forEach(l => option($("language"), l.id, l.name));
$("language").addEventListener("change", e => selectLanguage(e.target.value));
$("example").addEventListener("change", e => onMenuChange(e.target.value));
$("new").addEventListener("click", newProgram);
$("duplicate").addEventListener("click", duplicateProgram);
$("copyLink").addEventListener("click", () => showLink(currentProgram().permalink, "Permalink"));
$("delete").addEventListener("click", deleteCurrent);
$("run").addEventListener("click", run);
$("check").addEventListener("click", check);
$("share").hidden = !permalinksOn;
$("share").addEventListener("click", share);
window.addEventListener("hashchange", () => openLink(location.hash));
$("inputs").addEventListener("input", edited);
// Enter in the inputs field runs the program (Ctrl+Enter is handled for the whole page below)
$("inputs").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); run(); }
});
editor.addEventListener("input", () => { updateGutter(); updateSize(); edited(); });
// The name for sharing (WOMBAT: shown on the leaderboard) is kept in the browser, for all programs.
$("shareName").value = load("shareName") ?? "";
$("shareName").addEventListener("input", () => save("shareName", $("shareName").value));
editor.addEventListener("scroll", syncScroll);
editor.addEventListener("keydown", e => {
  if (e.key === "Tab" && !e.shiftKey) { // insert two spaces instead of leaving the editor
    e.preventDefault();
    editor.setRangeText("  ", editor.selectionStart, editor.selectionEnd, "end");
    updateGutter();
    updateSize();
    edited();
  }
});
document.addEventListener("keydown", e => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
});

// The link the page was opened with: #lang=…&ex=…, or ?lang=…&ex=… (selectLanguage below resets the
// address bar, so it is kept and put back, always as #…, while it is opened).
const startLink = [location.search, location.hash].find(s => parseLink(s, LANGUAGES)) ?? "";
selectLanguage(load("language"));
if (startLink) { setLink(startLink.slice(1)); openLink(startLink); }
