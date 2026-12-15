"use strict";
// The leaderboard of the Working Wombat Challenge: the view  index.html#leaderboard  instead of the
// editor. The tables come from wombat-board.php, on the web server next to this page (see there: only
// names, results, sizes and times). Without it, e.g. when the page is opened as a file, example
// data is shown.

const BOARD_URL = "wombat-board.php";
const BOARD_REFRESH = 60000; // ms: reload while the leaderboard is shown
const BOARD_SHOWN = 10;      // rows per table before "Show all"
const BOARD_HASH = "#leaderboard";
// app.js replaces the address while it starts (the example that is opened): remember the view
const boardAtStart = location.hash === BOARD_HASH;
const workbenchTitle = document.title;
let boardTimer = null;

// Example data, in the format of wombat-board.php.
const T = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
const BOARD_EXAMPLE = {
  updated: Date.now(),
  entries: 15,
  tables: [
    { id: "while10", division: "WHILE", title: "up to 10 statements", note: null, entries: [
      { name: "Wombat keeper", result: "16", size: 10, time: T(15, 9, 12) },
      { name: "", result: "16", size: 10, time: T(15, 10, 3) },
      { name: "Junior wombat", result: "15", size: 10, time: T(15, 13, 20) },
      { name: "SleepyS", result: "12", size: 9, time: T(15, 11, 40) },
      { name: "Virginia opossum", result: "9", size: 8, time: T(15, 8, 55) }] },
    { id: "while20", division: "WHILE", title: "up to 20 statements", note: null, entries: [
      { name: "Marsupial", result: "5380839", size: 20, time: T(16, 7, 45) },
      { name: "wombattt", result: "4782969", size: 20, time: T(16, 9, 2) },
      { name: "", result: "262144", size: 19, time: T(15, 22, 10) },
      { name: "Wunkus", result: "66429", size: 18, time: T(15, 18, 30) },
      { name: "Wombat keeper", result: "16", size: 10, time: T(15, 9, 12) }] },
    { id: "loop6", division: "LOOP", title: "up to 6 statements", note: null, entries: [
      { name: "SleepyS", result: "2048", size: 6, time: T(15, 12, 5) },
      { name: "wombattt", result: "2048", size: 6, time: T(15, 12, 9) },
      { name: "Junior wombat", result: "8", size: 5, time: T(15, 9, 30) }] },
    { id: "loopMore", division: "LOOP", title: "more than 6 statements", note: "for information", entries: [
      { name: "Wunkus", result: "too large even for an estimate", size: 8, time: T(16, 8, 15), beyond: true },
      { name: "SleepyS", result: "≈ 10^10^…^10^1.992E619 (2047 times 10^)", size: 7, time: T(15, 17, 2), approximate: true },
      { name: "wombattt", result: "≈ 6.895E121210694", size: 7, time: T(15, 15, 11), approximate: true }] },
  ],
};

function boardEl(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, attrs);
  e.append(...children);
  return e;
}

const boardWhen = t => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** One table: rank, name, result, size, time. */
function boardTable({ title, note, entries }) {
  const box = boardEl("section", { className: "board" },
    boardEl("h4", {}, title, note ? boardEl("small", {}, ` · ${note}`) : ""));
  if (!entries.length) {
    box.append(boardEl("p", { className: "note" }, "No entries yet."));
    return box;
  }
  const body = boardEl("tbody");
  entries.forEach((e, i) => {
    const row = boardEl("tr", { className: i === 0 ? "first" : "" },
      boardEl("td", { className: "rank" }, String(i + 1)),
      boardEl("td", {}, e.name ? e.name : boardEl("span", { className: "anon" }, "anonymous wombat")),
      boardEl("td", { className: "result" }, e.approximate || e.beyond ? boardEl("span", { className: "approx" }, e.result) : e.result),
      boardEl("td", { className: "size" }, String(e.size)),
      boardEl("td", { className: "when" }, boardWhen(e.time)));
    row.hidden = i >= BOARD_SHOWN;
    body.append(row);
  });
  box.append(boardEl("table", {},
    boardEl("thead", {}, boardEl("tr", {}, ...["", "Name", "Result", "Size", "Shared"].map(h => boardEl("th", {}, h)))), body));
  if (entries.length > BOARD_SHOWN) {
    const more = boardEl("button", { className: "more" }, `Show all ${entries.length}`);
    more.addEventListener("click", () => { body.querySelectorAll("tr[hidden]").forEach(r => r.hidden = false); more.remove(); });
    box.append(more);
  }
  if (entries.some(e => e.approximate || e.beyond))
    box.append(boardEl("p", { className: "note" }, "≈: estimated (the exact value is too large to compute); ranked by the estimate."));
  return box;
}

function renderBoard(board, problem) {
  for (const division of ["WHILE", "LOOP"])
    document.getElementById("board" + division).replaceChildren(
      ...board.tables.filter(t => t.division === division).map(boardTable));
  const time = new Date(board.updated).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const status = document.getElementById("boardStatus");
  status.className = problem ? "note" : "live";
  status.textContent = problem
    ? `Example data: ${problem}.`
    : `${board.entries} ${board.entries === 1 ? "entry" : "entries"}, updated ${time}`;
}

async function loadBoard() {
  if (!/^https?:$/.test(location.protocol)) return renderBoard(BOARD_EXAMPLE, "the leaderboard needs the web server");
  try {
    const r = await fetch(BOARD_URL, { cache: "no-store" });
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    renderBoard(await r.json(), null);
  } catch (e) {
    renderBoard(BOARD_EXAMPLE, `the leaderboard could not be loaded (${e.message})`);
  }
}

/** Show the leaderboard or the editor, as the address says. */
function showView() {
  const board = location.hash === BOARD_HASH;
  document.getElementById("workbench").hidden = board;
  document.getElementById("leaderboard").hidden = !board;
  document.title = board ? "Working Wombat Challenge – Leaderboard" : workbenchTitle;
  clearInterval(boardTimer);
  boardTimer = null;
  if (board) {
    loadBoard();
    boardTimer = setInterval(loadBoard, BOARD_REFRESH);
    window.scrollTo(0, 0);
  }
}

window.addEventListener("hashchange", showView);
// after app.js has started (it runs after this script)
setTimeout(() => {
  if (boardAtStart) history.replaceState(null, "", location.href.split(/[?#]/)[0] + BOARD_HASH);
  showView();
});
