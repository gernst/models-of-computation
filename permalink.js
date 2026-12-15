"use strict";
// Permalinks, stored by a permalink service with this interface:
//   POST save-perma.php              form field prog1 = program text   → HTML with a link  …?ex=<id>
//   GET  experiments/perma/<id>.prog                                    → the stored program text
// The stored text starts with a line  LANGUAGE <name>,  which is removed again when loading.
// Our own links look like  index.html#ex=<id>;  index.html?ex=<id>  is accepted, too.
// The time a program was shared is the Last-Modified header of its .prog file (readable across
// origins too: it is a CORS-safelisted header).
//
// PERMALINK_SERVER is where the service is, ending in "/":
//   "./"                    the directory of this page: the page must be installed next to
//                           save-perma.php, on the same web server (no CORS needed);
//                           permalinks are off when the page is opened as a file (e.g. the bundle)
//   "https://host/dir/"     another server: it must allow requests from this page (CORS header
//                           Access-Control-Allow-Origin)
//   null                    no permalinks: the Share button is hidden
// The Datenschutz section of impressum.html describes the service; keep it in line with this.

const PERMALINK_SERVER = "./";

/** Are permalinks available here? A relative PERMALINK_SERVER needs a web server, not a file. */
function permalinksAvailable(protocol) {
  if (PERMALINK_SERVER === null) return false;
  return /^https?:\/\//.test(PERMALINK_SERVER) || protocol === "http:" || protocol === "https:";
}

/** The text that is stored: a LANGUAGE line, then the program. */
function encodePermalinkProgram(langName, code) {
  return `LANGUAGE ${langName}\n${code}`;
}

/** Split stored text into { language, code }. Text without a LANGUAGE line was not stored by this page. */
function decodePermalinkProgram(text) {
  const m = /^LANGUAGE[ \t]+([^\r\n]*?)[ \t]*(\r?\n|$)/i.exec(text); // the name may contain spaces
  if (!m) throw new Error("this link does not belong to a program shared from this page");
  return { language: m[1], code: text.slice(m[0].length) };
}

/** The id in the answer of save-perma.php. */
function permalinkIdFrom(html) {
  const m = /[?&#]ex=([A-Za-z0-9_-]+)/.exec(html); // #ex=: save-perma.php; ?ex=: its earlier version
  if (!m) throw new Error("the server's answer contains no permalink");
  return m[1];
}

// Links into the page:  #lang=<language>&ex=<name or id>  (both parts optional; ?… instead of #… works, too)
//   lang   a language id (whileloop) or name (WHILE + LOOP); case, spaces and punctuation do not matter
//   ex     the name of an example, as declared in its PROGRAM line (case does not matter), searched
//          in that language or, without lang, in all languages in menu order;
//          if no example has this name, the id of a shared program (permalink)

const linkKey = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * What a link asks for (the part of the address from ? or #), or null if it is no such link. Returns
 * { lang, example, permalink, error }: lang is a language or null, example the index of an example
 * of lang (or undefined), permalink an id to load (or undefined), error a message (or undefined).
 */
function parseLink(link, languages) {
  const params = new URLSearchParams(link.replace(/^[?#]/, ""));
  const langParam = params.get("lang"), ex = params.get("ex");
  if (langParam === null && ex === null) return null;
  const result = { lang: null };
  if (langParam !== null) {
    result.lang = languages.find(l => linkKey(l.id) === linkKey(langParam) || linkKey(l.name) === linkKey(langParam)) ?? null;
    if (!result.lang) result.error = `unknown language '${langParam}'`;
  }
  if (ex === null) return result;
  for (const l of result.lang ? [result.lang] : languages) {
    const i = l.examples.findIndex(e => exampleName(e)?.toLowerCase() === ex.toLowerCase());
    if (i >= 0) return { ...result, lang: l, example: i };
  }
  if (/^[A-Za-z0-9_-]+$/.test(ex)) return { ...result, permalink: ex };
  const where = result.lang ? ` in ${result.lang.name}` : "";
  return { ...result, error: (result.error ? result.error + "; " : "") + `there is no example '${ex}'${where}` };
}

/** The link of an example (see parseLink). */
const exampleLink = (lang, ex) => `lang=${lang.id}&ex=${exampleName(ex)}`;

/** The response's text and its Last-Modified time (ms, or null if the server sends none). */
async function fetchText(url, options) {
  let r;
  try {
    r = await fetch(url, options);
  } catch {
    throw new Error("the permalink server cannot be reached (or does not allow requests from this page)");
  }
  if (r.status === 404) throw new Error("there is no shared program with this link");
  if (!r.ok) { // save-perma.php explains its errors in a short plain-text answer
    const text = (r.headers.get("Content-Type") ?? "").startsWith("text/plain") ? (await r.text()).trim() : "";
    throw new Error(text && text.length <= 200 ? text : `the permalink server answered ${r.status}`);
  }
  const modified = Date.parse(r.headers.get("Last-Modified") ?? "");
  return { text: await r.text(), modified: Number.isNaN(modified) ? null : modified };
}

/** Store a program, with the author's name (optional; WOMBAT: for the leaderboard); returns the id. */
async function savePermalink(langName, code, name = "") {
  const body = new URLSearchParams({ prog1: encodePermalinkProgram(langName, code) });
  if (name.trim()) body.set("name1", name.trim());
  return permalinkIdFrom((await fetchText(PERMALINK_SERVER + "save-perma.php", { method: "POST", body })).text);
}

/**
 * Load a stored program; returns { language, code, saved }. `saved` is when it was shared (ms), or null:
 * the Last-Modified time of the .prog file, which the server writes once and never changes.
 */
async function loadPermalink(id) {
  const { text, modified } = await fetchText(PERMALINK_SERVER + "experiments/perma/" + encodeURIComponent(id) + ".prog");
  return { ...decodePermalinkProgram(text), saved: modified };
}
