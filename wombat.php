<?php
// The interpreter of WOMBAT programs (Working Wombat Challenge) on the server: a library, included
// by save-perma.php (which scores a shared program and enters it into the database) and by
// wombat-board.php (which ranks the entries of the database).
//
//   wombatScore($code)      the score of a program: size, division, result (or an error)
//   scoreText, scoreKey, scoreFromKey, scoreTables, compareScores, wombatNormalized, WOMBAT_TABLES
//
// A port of lang-wombat.js (parser, interpreter with accelerated loops, estimate), with 64-bit
// integers instead of big integers: results above PHP_INT_MAX (about 9.2·10^18) are estimated (≈).
// The step count is not computed. test.js compares it with lang-wombat.js.
const WOMBAT_TIME = 5.0;   // s per program, as in the page (lang-wombat.js: WOMBAT_TIME_LIMIT)
const EST_TIME = 1.0;      // s for the estimate, after the exact evaluation
const EST_DIRECT = 64;     // loops with at most this many iterations run without extrapolation
const EST_MAX_ITER = 40;   // iterations to look at before giving up
const EST_MAX_WHILE = 100000; // WHILE loops without a known count: at most this many iterations
const LN_TOP = 2 ** 1023, LN_LOW = 1023;
const KEYWORDS = ["WHILE", "LOOP", "OUTPUT"];
const SYMBOLS = [":=", "!=", "<>", "+", "-", "(", ")", "{", "}", ";", "="]; // as WOMBAT_SYMBOLS in lang-wombat.js
const NO_ESTIMATE_BEYOND = "too large even for an estimate";

/** An error in the program (parse error, does not terminate, …). */
class WombatError extends Exception {}
/** A number does not fit into 64 bits (only inside the interpreter). */
class TooLarge extends Exception {}
/** The time limit is reached. */
class TimeLimit extends Exception {}
/** A loop cannot be summarized (only inside the summarizer). */
class NoSummary extends Exception {}
/** No estimate possible; the message says why (only inside the estimate). */
class NoEstimate extends Exception {}

$wombatDeadline = INF; // for the time limit during long computations
function checkTime() {
    global $wombatDeadline;
    if (microtime(true) > $wombatDeadline) throw new TimeLimit();
}

function addI(int $a, int $b): int { $r = $a + $b; if (!is_int($r)) throw new TooLarge(); return $r; }
function mulI(int $a, int $b): int { $r = $a * $b; if (!is_int($r)) throw new TooLarge(); return $r; }

// ---------------------------------------------------------------- parser (as common.js, lang-while.js)

/** Tokens [type: id | num | sym, value, line]; comments // to the end of the line. */
function tokenize(string $src): array {
    $tokens = [];
    $line = 1;
    $n = strlen($src);
    for ($i = 0; $i < $n;) {
        $c = $src[$i];
        if ($c === "\n") { $line++; $i++; continue; }
        if (ctype_space($c)) { $i++; continue; }
        if (substr($src, $i, 2) === "\xC2\xA0") { $i += 2; continue; } // no-break space
        if (substr($src, $i, 2) === "//") {
            while ($i < $n && $src[$i] !== "\n") $i++;
            continue;
        }
        if (preg_match('/\G[A-Za-z_][A-Za-z0-9_]*/', $src, $m, 0, $i)) $tokens[] = ["id", $m[0], $line];
        elseif (preg_match('/\G[0-9]+/', $src, $m, 0, $i)) $tokens[] = ["num", $m[0], $line];
        else {
            $sym = null;
            foreach (SYMBOLS as $s) if (substr($src, $i, strlen($s)) === $s) { $sym = $s; break; }
            if ($sym === null) throw new WombatError("unexpected character in line $line");
            $tokens[] = ["sym", $sym, $line];
            $m = [$sym];
        }
        $i += strlen($m[0]);
    }
    return $tokens;
}

class WombatParser {
    public array $tokens;
    public int $pos = 0;
    public array $vars = []; // name => true, in order of appearance
    function __construct(string $src) { $this->tokens = tokenize($src); }
    function done(): bool { return $this->pos >= count($this->tokens); }
    function peek(): ?array { return $this->tokens[$this->pos] ?? null; }
    function error(string $message) {
        $t = $this->peek() ?? end($this->tokens);
        throw new WombatError($message . ($t ? " (line {$t[2]})" : ""));
    }
    function next(): array {
        if ($this->done()) $this->error("unexpected end of program");
        return $this->tokens[$this->pos++];
    }
    function at(string $value): bool { $t = $this->peek(); return $t !== null && $t[1] === $value; }
    function atKeyword(string $kw): bool { $t = $this->peek(); return $t !== null && $t[0] === "id" && strtoupper($t[1]) === $kw; }
    function expect(string $value): array {
        $t = $this->next();
        if ($t[1] !== $value) throw new WombatError("expected '$value' but found '{$t[1]}' (line {$t[2]})");
        return $t;
    }
    function skipSemicolons() { while ($this->at(";")) $this->pos++; }
    /** A number token: its value (only 0 and 1 are of interest: larger ones give -1). */
    function number(): int {
        $t = $this->next();
        if ($t[0] !== "num") throw new WombatError("expected a number but found '{$t[1]}' (line {$t[2]})");
        $v = ltrim($t[1], "0");
        return $v === "" ? 0 : ($v === "1" ? 1 : -1);
    }
    function variable(): string {
        $t = $this->next();
        if ($t[0] !== "id" || in_array(strtoupper($t[1]), KEYWORDS, true))
            throw new WombatError("expected a variable but found '{$t[1]}' (line {$t[2]})");
        $this->vars[$t[1]] = true;
        return $t[1];
    }
}

/**
 * Parse a WOMBAT program: ['output' => name, 'vars' => [names], 'body' => statements], statements
 * ['assign', x, op] (op: "0", "+", "-"), ['loop', x, body], ['while', x, body]. Throws WombatError.
 */
function wombatParse(string $src): array {
    // PROGRAM <name> (only comments before it), as splitDirectives in common.js
    $lines = explode("\n", $src);
    $started = false;
    $named = false;
    foreach ($lines as $i => $text) {
        if (preg_match('/^\s*PROGRAM\b(?!\s*:?=)(.*)$/i', $text, $m)) {
            if ($named) throw new WombatError("PROGRAM is declared twice");
            if ($started) throw new WombatError("PROGRAM must be the first line (only comments may come before it)");
            if (!preg_match('/^\s*[A-Za-z_][A-Za-z0-9_]*\s*(\/\/.*)?$/', $m[1])) throw new WombatError("expected  PROGRAM <name>");
            $named = $started = true;
            $lines[$i] = "";
            continue;
        }
        if (trim($text) !== "" && !str_starts_with(trim($text), "//")) $started = true;
    }
    $p = new WombatParser(implode("\n", $lines));
    $output = null;
    while ($p->atKeyword("OUTPUT")) {
        $p->next();
        if ($output !== null) $p->error("OUTPUT is declared twice");
        $output = $p->variable();
    }
    $body = parseBlock($p);
    if (!$p->done()) $p->error("'}' without matching '{'");
    $output ??= "x0";
    return ["output" => $output, "vars" => array_keys($p->vars), "body" => $body];
}

function parseBlock(WombatParser $p): array {
    $stmts = [];
    for ($p->skipSemicolons(); !$p->done() && !$p->at("}"); $p->skipSemicolons()) $stmts[] = parseStmt($p);
    return $stmts;
}

function parseBraces(WombatParser $p): array {
    $p->expect("{");
    $body = parseBlock($p);
    $p->expect("}");
    return $body;
}

function parseStmt(WombatParser $p): array {
    if ($p->atKeyword("WHILE")) {
        $p->next();
        $p->expect("(");
        if ($p->at("(") || $p->atKeyword("NOT")) $p->error("a condition is a single test  (x != 0)");
        $x = $p->variable();
        $op = $p->next();
        if (!in_array($op[1], ["!=", "<>"], true)) $p->error("expected '!=' after '$x'");
        if ($p->number() !== 0) $p->error("only tests of the form 'x != 0' are allowed");
        if (!$p->at(")")) $p->error("a condition is a single test  (x != 0)");
        $p->expect(")");
        return ["while", $x, parseBraces($p)];
    }
    if ($p->atKeyword("LOOP")) {
        $p->next();
        $p->expect("(");
        $x = $p->variable();
        $p->expect(")");
        return ["loop", $x, parseBraces($p)];
    }
    foreach (["IF", "THEN", "ELSE", "OUTPUT"] as $kw) // as parseWhileStmt in lang-while.js
        if ($p->atKeyword($kw)) $p->error("$kw is not allowed here");
    // x = 0  |  x = x + 1  |  x = x - 1
    $x = $p->variable();
    $only = "only  $x = 0,  $x = $x + 1  and  $x = $x - 1  are allowed";
    if ($p->at("=") || $p->at(":=")) $p->next();
    else $p->error("expected '=' after '$x'");
    if (($p->peek()[0] ?? null) === "num") {
        if ($p->number() !== 0) $p->error($only);
        return ["assign", $x, "0"];
    }
    $t = $p->peek();
    if ($t === null || $t[0] !== "id" || $t[1] !== $x) $p->error($only);
    $p->variable();
    if (!($p->at("+") || $p->at("-"))) $p->error($only);
    $op = $p->next()[1];
    if (($p->peek()[1] ?? null) !== "1") $p->error($only);
    $p->number();
    return ["assign", $x, $op];
}

/** The size: every statement counts 1, a loop 1 plus its body. */
function wombatSize(array $stmts): int {
    $n = 0;
    foreach ($stmts as $s) $n += 1 + ($s[0] === "assign" ? 0 : wombatSize($s[2]));
    return $n;
}

/** "LOOP" if the program contains a LOOP statement, else "WHILE". */
function wombatDivision(array $stmts): string {
    foreach ($stmts as $s) if ($s[0] === "loop" || ($s[0] === "while" && wombatDivision($s[2]) === "LOOP")) return "LOOP";
    return "WHILE";
}

// ---------------------------------------------------------------- acceleration (as lang-wombat.js)
// Affine expressions ['c' => int, 't' => [variable => coefficient ≠ 0]]; summaries: [variable => expression].

function aConst(int $c): array { return ["c" => $c, "t" => []]; }
function aVar(string $v): array { return ["c" => 0, "t" => [$v => 1]]; }
function aPlus(array $e, int $k): array { return ["c" => addI($e["c"], $k), "t" => $e["t"]]; }
function aIsConst(array $e): bool { return count($e["t"]) === 0; }
function aIsVar(array $e, string $v): bool { return $e["c"] === 0 && count($e["t"]) === 1 && ($e["t"][$v] ?? 0) === 1; }

/** e + k·f */
function aAdd(array $e, array $f, int $k = 1): array {
    $t = $e["t"];
    foreach ($f["t"] as $v => $a) {
        $b = addI($t[$v] ?? 0, mulI($k, $a));
        if ($b === 0) unset($t[$v]); else $t[$v] = $b;
    }
    return ["c" => addI($e["c"], mulI($k, $f["c"])), "t" => $t];
}

/** e with every variable u replaced by s(u). */
function aSubst(array $e, callable $s): array {
    $r = aConst($e["c"]);
    foreach ($e["t"] as $u => $a) $r = aAdd($r, $s((string)$u), $a);
    return $r;
}

function aEval(array $e, array $env): int {
    $r = $e["c"];
    foreach ($e["t"] as $u => $a) $r = addI($r, mulI($a, $env[$u] ?? 0));
    return $r;
}

/** First F, then G. */
function sThen(array $F, array $G): array {
    checkTime();
    $before = fn($u) => $F[$u] ?? aVar($u);
    $R = $F;
    foreach ($G as $v => $e) $R[$v] = aSubst($e, $before);
    return $R;
}

/** F applied n times (n >= 0). */
function sPower(array $F, int $n): array {
    $R = [];
    $B = $F;
    for (;;) {
        if ($n & 1) $R = sThen($R, $B);
        $n >>= 1;
        if ($n === 0) return $R;
        $B = sThen($B, $B);
    }
}

/** If F only adds constants (v ↦ v + a): [v => a]; else null. */
function sTranslation(array $F): ?array {
    $T = [];
    foreach ($F as $v => $e) {
        if (count($e["t"]) !== 1 || ($e["t"][$v] ?? 0) !== 1) return null;
        $T[$v] = $e["c"];
    }
    return $T;
}

/** The variables assigned in the statements (also in loop bodies): [name => true]. */
function assignedIn(array $stmts, array $set = []): array {
    foreach ($stmts as $s) {
        if ($s[0] === "assign") $set[$s[1]] = true;
        else $set = assignedIn($s[2], $set);
    }
    return $set;
}

/** Execute statements symbolically (see symExec in lang-wombat.js); throws NoSummary. */
function symExec(array $stmts, array $S, array $sym): array {
    $get = function ($v) use (&$S, $sym) {
        return $S[$v] ?? (isset($sym["assigned"][$v]) ? aVar($v) : aConst($sym["env"][$v] ?? 0));
    };
    foreach ($stmts as $s) {
        if ($s[0] === "assign") {
            $e = $get($s[1]);
            if ($s[2] === "0") $S[$s[1]] = aConst(0);
            elseif ($s[2] === "+") $S[$s[1]] = aPlus($e, 1);
            elseif ($e["c"] >= 1) $S[$s[1]] = aPlus($e, -1);              // certainly >= 1: exact
            elseif (!(aIsConst($e) && $e["c"] === 0)) throw new NoSummary(); // 0 - 1 = 0 is fine, else unknown
            continue;
        }
        $n = $get($s[1]);
        if (aIsConst($n) && $n["c"] === 0) continue; // certainly no iteration
        $G = $s[0] === "loop" ? loopIteration($s[2], $sym) : whileIteration($s, $sym);
        if (!is_array($G) || isset($G["#nonTerminating"])) throw new NoSummary();
        if (aIsConst($n)) $S = sThen($S, sPower($G, $n["c"]));
        else {
            $T = sTranslation($G);
            if ($T === null) throw new NoSummary();
            foreach ($T as $v => $a) $S[$v] = aAdd($get((string)$v), $n, $a); // n iterations add n·a
        }
    }
    return $S;
}

function loopIteration(array $body, array $sym): array { return symExec($body, [], $sym); }

/**
 * One iteration of WHILE (c != 0), if it decreases c by exactly 1; null if not, or
 * ['#nonTerminating' => true] (only if $top) if c is certainly >= 1 after every iteration.
 */
function whileIteration(array $s, array $sym, bool $top = false): ?array {
    static $hats = 0;
    $c = $s[1];
    $hat = "^" . $c . "#" . (++$hats); // c = c^ + 1 at the start of the body
    $sym["assigned"][$c] = true;
    $S = symExec($s[2], [$c => aPlus(aVar($hat), 1)], $sym);
    $x = $S[$c];
    if (!aIsVar($x, $hat)) return $top && $x["c"] >= 1 ? ["#nonTerminating" => true] : null;
    $back = fn($u) => $u === $hat ? aPlus(aVar($c), -1) : aVar($u); // c^ = c - 1
    $R = [];
    foreach ($S as $v => $e) $R[$v] = aSubst($e, $back);
    return $R;
}

function trySummary(callable $f) {
    try { return $f(); } catch (NoSummary $e) { return null; }
}

/** Apply a summary to the variables (all new values from the old ones). */
function applySummary(array $F, array &$env) {
    $values = [];
    foreach ($F as $v => $e) $values[$v] = aEval($e, $env);
    foreach ($values as $v => $x) $env[$v] = $x;
}

/** Execute statements, with accelerated loops where possible. */
function execWombat(array $stmts, array &$env, int &$steps) {
    foreach ($stmts as $s) {
        if ($s[0] === "assign") {
            if ((++$steps & 0xFFFF) === 0) checkTime();
            $v = $env[$s[1]];
            $env[$s[1]] = $s[2] === "0" ? 0 : ($s[2] === "+" ? addI($v, 1) : max(0, $v - 1));
            continue;
        }
        $sym = ["env" => $env, "assigned" => assignedIn($s[2])];
        $c = $s[1];
        if ($s[0] === "loop") {
            $n = $env[$c]; // fixed at the start
            if ($n === 0) continue;
            $G = trySummary(fn() => loopIteration($s[2], $sym));
            if ($G !== null) { applySummary(sPower($G, $n), $env); continue; }
            for ($i = 0; $i < $n; $i++) {
                if ((++$steps & 0xFFFF) === 0) checkTime();
                execWombat($s[2], $env, $steps);
            }
        } else {
            if ($env[$c] !== 0) {
                $G = trySummary(fn() => whileIteration($s, $sym, true));
                if (isset($G["#nonTerminating"])) throw new WombatError("the program does not terminate: in WHILE ($c != 0), $c is never 0 again");
                if ($G !== null) { applySummary(sPower($G, $env[$c]), $env); continue; }
            }
            for (;;) {
                if ((++$steps & 0xFFFF) === 0) checkTime();
                if ($env[$c] === 0) break;
                execWombat($s[2], $env, $steps);
            }
        }
    }
}

// ---------------------------------------------------------------- estimate (as lang-wombat.js)
// Numbers: exact (int) or approximate LN ['h' => float, 'x' => float]: 2^2^…^2^x (h times 2^).

function lg2(float $x): float { return log($x) / M_LN2; }

function lnNorm(float $h, float $x): array {
    if (!($x >= 0)) $x = 0.0;
    if (!is_finite($h) || is_infinite($x)) throw new NoEstimate("beyond");
    while ($x >= LN_TOP) { $x = lg2($x); $h++; }
    while ($h >= 1 && $x < LN_LOW) { $x = 2 ** $x; $h--; }
    return ["h" => $h, "x" => $x];
}

function lnOf($v): array { return is_int($v) ? ["h" => 0.0, "x" => (float)$v] : $v; }
function lnCmp(array $a, array $b): float { return $a["h"] !== $b["h"] ? $a["h"] - $b["h"] : $a["x"] - $b["x"]; }

function lnLog2(array $a): array {
    return $a["h"] >= 1 ? lnNorm($a["h"] - 1, $a["x"]) : ["h" => 0.0, "x" => lg2($a["x"])]; // may be negative
}

function lnExp2(array $a): array {
    if ($a["h"] >= 1) return lnNorm($a["h"] + 1, $a["x"]);
    return $a["x"] >= LN_LOW ? lnNorm(1, $a["x"]) : lnNorm(0, 2 ** $a["x"]);
}

function lnAdd(array $a, array $b): array {
    if (lnCmp($a, $b) < 0) [$a, $b] = [$b, $a];
    if ($b["h"] == 0 && $b["x"] == 0) return $a;
    if ($a["h"] == 0) return lnNorm(0, $a["x"] + $b["x"]);
    if ($a["h"] == 1) {
        $diff = ($b["h"] == 0 ? lg2($b["x"]) : $b["x"]) - $a["x"];
        return $diff < -60 ? $a : lnNorm(1, $a["x"] + lg2(1 + 2 ** $diff));
    }
    return $a; // the smaller one does not matter
}

function lnMul(array $a, array $b): array {
    if (($a["h"] == 0 && $a["x"] == 0) || ($b["h"] == 0 && $b["x"] == 0)) return ["h" => 0.0, "x" => 0.0];
    if ($a["h"] == 0 && $b["h"] == 0 && $a["x"] * $b["x"] < LN_TOP) return ["h" => 0.0, "x" => $a["x"] * $b["x"]];
    $la = lnLog2($a);
    $lb = lnLog2($b);
    if ($la["h"] == 0 && $lb["h"] == 0) $sum = ["h" => 0.0, "x" => $la["x"] + $lb["x"]];
    elseif ($la["h"] == 0 && $la["x"] < 0) $sum = $lb;
    elseif ($lb["h"] == 0 && $lb["x"] < 0) $sum = $la;
    else $sum = lnAdd($la, $lb);
    return lnExp2($sum);
}

function hyAdd($a, $b) {
    if (is_int($a) && is_int($b)) { $s = $a + $b; return is_int($s) ? $s : lnNorm(0, $s); }
    return lnAdd(lnOf($a), lnOf($b));
}

function hyMul($a, $b) {
    if (is_int($a) && is_int($b)) {
        if ($a === 0 || $b === 0) return 0;
        $p = $a * $b;
        if (is_int($p)) return $p;
    }
    return lnMul(lnOf($a), lnOf($b));
}

function hyIsZero($v): bool { return $v === 0; }
function hyEqual($a, $b): bool {
    return is_int($a) && is_int($b) ? $a === $b : !is_int($a) && !is_int($b) && lnCmp($a, $b) == 0;
}

/** log2 applied `level` times, as a floating-point number, or NAN. */
function levelValue($v, int $level): float {
    $l = lnOf($v);
    for ($i = 0; $i < $level; $i++) {
        if ($l["h"] == 0 && $l["x"] <= 0) return NAN;
        $l = lnLog2($l);
    }
    return $l["h"] == 0 ? $l["x"] : NAN;
}

function nearlyEqual(float $a, float $b, float $rel = 1e-6, float $abs = 1e-12): bool {
    return abs($a - $b) <= $rel * max(abs($a), abs($b)) + $abs;
}

/** How a variable grows, from its values after successive iterations (oldest first); or null. */
function growth(array $vals): ?array {
    $last = end($vals);
    $same = true;
    foreach ($vals as $v) if (!hyEqual($v, $last)) $same = false;
    if ($same) return ["kind" => "same"];
    $ints = count(array_filter($vals, "is_int")) === count($vals);
    if ($ints) {
        $d = [];
        for ($i = 1; $i < count($vals); $i++) $d[] = $vals[$i] - $vals[$i - 1];
        if (count(array_filter($d, "is_int")) === count($d)) {
            if (count(array_unique($d)) === 1) return ["kind" => "linear", "d" => $d[0]];
            $dd = [];
            for ($i = 1; $i < count($d); $i++) $dd[] = $d[$i] - $d[$i - 1];
            if (count($dd) >= 3 && count(array_unique($dd)) === 1 && is_int($dd[0])) return ["kind" => "quadratic", "d" => end($d), "dd" => $dd[0]];
        }
    }
    for ($level = 1; $level <= 3; $level++) {
        $L = array_map(fn($v) => levelValue($v, $level), $vals);
        if (count(array_filter($L, "is_finite")) !== count($L)) continue;
        $e = [];
        for ($i = 1; $i < count($L); $i++) $e[] = $L[$i] - $L[$i - 1];
        $ok = true;
        foreach ($e as $x) if (!($x > 0 && nearlyEqual($x, end($e)))) $ok = false;
        if ($ok) return ["kind" => "level", "level" => $level, "L" => end($L), "e" => end($e)];
    }
    if (count(array_filter($vals, "is_int")) === 0) {
        $dh = [];
        for ($i = 1; $i < count($vals); $i++) $dh[] = $vals[$i]["h"] - $vals[$i - 1]["h"];
        $ok = $dh[0] >= 1;
        foreach ($dh as $x) if ($x != $dh[0]) $ok = false;
        foreach ($vals as $v) if (!nearlyEqual($v["x"], $last["x"])) $ok = false;
        if ($ok) return ["kind" => "tower", "dh" => $dh[0]];
    }
    return null;
}

/** The value after R more iterations of growth g, from v. */
function extrapolate(array $g, $v, $R) {
    switch ($g["kind"]) {
        case "same": return $v;
        case "linear":
        case "quadratic":
            $dd = $g["kind"] === "quadratic" ? $g["dd"] : 0;
            if ($g["d"] < 0 || $dd < 0) { // decreasing: stops at 0, estimated
                if (!is_int($R) || !is_int($v)) return 0;
                $r = (float)$v + (float)$R * $g["d"] + $dd * (float)$R * ($R + 1) / 2;
                return $r > 0 ? ($r < PHP_INT_MAX ? (int)$r : lnNorm(0, $r)) : 0;
            }
            // v + R·d + dd·R(R+1)/2
            $r = hyAdd($v, hyMul($R, $g["d"]));
            if ($dd > 0) $r = hyAdd($r, is_int($R) ? hyHalf(hyMul($dd, hyMul($R, $R + 1))) : lnMul(lnOf($dd), lnMul($R, $R)));
            return $r;
        case "level": // the level-th logarithm grows by e per iteration
            $l = lnAdd(["h" => 0.0, "x" => max($g["L"], 0.0)], lnMul(lnOf($R), ["h" => 0.0, "x" => $g["e"]]));
            for ($i = 0; $i < $g["level"]; $i++) $l = lnExp2($l);
            return $l;
        case "tower": // one more level (or dh more) per iteration
            $r = is_int($R) ? (float)$R : ($R["h"] == 0 ? $R["x"] : INF);
            return lnNorm($v["h"] + $r * $g["dh"], $v["x"]);
    }
    return null;
}

/** v / 2 (v is even if it is exact: dd·R(R+1)). */
function hyHalf($v) { return is_int($v) ? intdiv($v, 2) : lnMul($v, ["h" => 0.0, "x" => 0.5]); }

function estTime(array $st) { if (microtime(true) > $st["deadline"]) throw new NoEstimate("time"); }

function log2Int(int $n): float { return lg2((float)$n); }

/** Apply the n-th power of the affine summary G to env, approximately (see lang-wombat.js). */
function estimatePower(array $G, $n, array &$env, ?string $skip = null): bool {
    if ($skip !== null) unset($G[$skip]);
    if (count($G) === 0) return true;
    $powers = [$G]; // powers[k] = G^(2^k)
    try {
        while (count($powers) < 64 && !(is_int($n) && (count($powers) - 1 >= 62 || (1 << (count($powers) - 1)) > $n)))
            $powers[] = sThen(end($powers), end($powers));
    } catch (TooLarge $e) {}
    $K = count($powers) - 1;
    $P = null;
    if (is_int($n) && ($K + 1 >= 63 || $n < (1 << ($K + 1)))) {
        $P = [];
        for ($k = 0; $k <= $K; $k++) if (($n >> $k) & 1) $P = sThen($P, $powers[$k]); // n >= 1: not empty
    } elseif ($K < 3) return false;
    $coefficient = fn($Q, $v, $u) => $u === null ? $Q[$v]["c"] : ($Q[$v]["t"][$u] ?? 0);
    $estimate = function ($v, $u) use ($P, $powers, $K, $n, $coefficient) {
        if ($P !== null) return $coefficient($P, $v, $u);
        $a = [$coefficient($powers[$K - 2], $v, $u), $coefficient($powers[$K - 1], $v, $u), $coefficient($powers[$K], $v, $u)];
        if ($a[0] === $a[2] && $a[1] === $a[2]) return $a[2];
        if (min($a) <= 0) return 0; // negative constants (from x - 1): left out, estimated
        $l = array_map("log2Int", $a);
        $m = 2 ** $K;
        if (nearlyEqual($l[2], 2 * $l[1], 1e-2, 0) && nearlyEqual($l[1], 2 * $l[0], 1e-2, 0)) // exponential
            return lnExp2(lnMul(lnOf($n), ["h" => 0.0, "x" => $l[2] / $m]));
        $d = $l[2] - $l[1];
        if (nearlyEqual($d, $l[1] - $l[0], 1e-2, 0)) { // polynomial: a_K · (n / m)^d
            $lg = lnAdd(lnMul(lnLog2(lnOf($n)), ["h" => 0.0, "x" => $d]), ["h" => 0.0, "x" => max(0.0, $l[2] - $d * $K)]);
            return lnExp2($lg);
        }
        throw new NoEstimate("unknown growth");
    };
    $values = [];
    foreach (array_keys($G) as $v) {
        $v = (string)$v;
        $r = $estimate($v, null);
        if (is_int($r) && $r < 0) $r = 0;
        $Q = $P ?? $powers[$K];
        foreach (array_keys($G[$v]["t"] + $Q[$v]["t"]) as $u)
            $r = hyAdd($r, hyMul($estimate($v, (string)$u), $env[(string)$u] ?? 0));
        $values[$v] = $r;
    }
    foreach ($values as $v => $x) $env[$v] = $x;
    return true;
}

function genericSym(array $env): array { return ["env" => [], "assigned" => array_fill_keys(array_keys($env), true)]; }

/** Run body n times (n exact or approximate), extrapolating if there are many iterations. */
function estimateLoop($n, array $body, array &$env, array &$st) {
    if (is_int($n) && $n <= EST_DIRECT) {
        for ($i = 0; $i < $n; $i++) { estTime($st); execEstimate($body, $env, $st); }
        return;
    }
    $G = trySummary(fn() => loopIteration($body, genericSym($env)));
    if ($G !== null && estimatePower($G, $n, $env)) { $st["approximate"] = true; return; }
    $vars = array_map("strval", array_keys(assignedIn($body)));
    $history = [];
    for ($i = 0; ; $i++) {
        if (is_int($n) && $i >= $n) return;
        $history[] = array_map(fn($v) => $env[$v], $vars);
        if (count($history) > 6) array_shift($history);
        if (count($history) >= 4) {
            $plan = [];
            foreach ($vars as $k => $v) $plan[$k] = growth(array_column($history, $k));
            if (!in_array(null, $plan, true)) {
                $R = is_int($n) ? $n - $i : $n;
                foreach ($vars as $k => $v) $env[$v] = extrapolate($plan[$k], $env[$v], $R);
                $st["approximate"] = true;
                return;
            }
        }
        if ($i >= EST_MAX_ITER) throw new NoEstimate("no pattern");
        estTime($st);
        execEstimate($body, $env, $st);
    }
}

function tryExact(callable $f): bool {
    try { $f(); return true; } catch (TooLarge $e) { return false; }
}

/** Execute statements for the estimate (env: exact or approximate numbers). */
function execEstimate(array $stmts, array &$env, array &$st) {
    foreach ($stmts as $s) {
        if ($s[0] === "assign") {
            $v = $env[$s[1]];
            $env[$s[1]] = $s[2] === "0" ? 0 : ($s[2] === "+" ? hyAdd($v, 1) : (!is_int($v) ? $v : max(0, $v - 1)));
            continue;
        }
        $c = $s[1];
        $exact = count(array_filter($env, "is_int")) === count($env);
        $sym = ["env" => $env, "assigned" => assignedIn($s[2])];
        if ($s[0] === "loop") {
            $n = $env[$c];
            if (hyIsZero($n)) continue;
            if ($exact) {
                $G = trySummary(fn() => loopIteration($s[2], $sym));
                if ($G !== null && tryExact(function () use ($G, $n, &$env) { applySummary(sPower($G, $n), $env); })) continue;
            }
            estimateLoop($n, $s[2], $env, $st);
        } else {
            if (hyIsZero($env[$c])) continue;
            if ($exact) {
                $G = trySummary(fn() => whileIteration($s, $sym, true));
                if (isset($G["#nonTerminating"])) throw new NoEstimate("does not terminate");
                $count = $env[$c];
                if ($G !== null && tryExact(function () use ($G, $count, &$env) { applySummary(sPower($G, $count), $env); })) continue;
            }
            // a count-down loop (whatever the values): it runs as often as c says
            $G = trySummary(fn() => whileIteration($s, genericSym($env), true));
            if ($G !== null && !isset($G["#nonTerminating"])) {
                if (estimatePower($G, $env[$c], $env, $c)) $st["approximate"] = true;
                else estimateLoop($env[$c], $s[2], $env, $st);
                $env[$c] = 0;
                continue;
            }
            for ($i = 0; !hyIsZero($env[$c]); $i++) {
                if ($i >= EST_MAX_WHILE) throw new NoEstimate("unknown number of iterations");
                estTime($st);
                execEstimate($s[2], $env, $st);
            }
        }
    }
}

/** The estimate of the output: [value, approximate], or the reason why there is none. */
function estimateWombat(array $program, float $time) {
    global $wombatDeadline;
    $env = array_fill_keys(array_merge([$program["output"]], $program["vars"]), 0);
    $st = ["deadline" => microtime(true) + $time, "approximate" => false];
    $saved = $wombatDeadline;
    $wombatDeadline = $st["deadline"];
    try {
        execEstimate($program["body"], $env, $st);
    } catch (NoEstimate $e) {
        return $e->getMessage() === "beyond" ? NO_ESTIMATE_BEYOND : "no estimate (" . $e->getMessage() . ")";
    } catch (TimeLimit | TooLarge $e) {
        return "no estimate";
    } finally {
        $wombatDeadline = $saved;
    }
    $x = $env[$program["output"]];
    return [$x, !is_int($x) || $st["approximate"]];
}

/** An approximate number: 1.234E5678, 10^1.234E5678, 10^10^…^10^1.234E5678 (k times 10^). */
function lnFormat(array $l): string {
    $k = 0;
    $cur = $l;
    while (!($cur["h"] == 0 && $cur["x"] < 1e15)) {
        if ($cur["h"] > 6) { $k += $cur["h"] - 6; $cur = ["h" => 6.0, "x" => $cur["x"]]; continue; }
        $cur = lnMul(lnLog2($cur), ["h" => 0.0, "x" => log10(2)]);
        $k++;
    }
    if ($k == 0) return sprintf("%.0f", round($cur["x"]));
    $e = floor($cur["x"]);
    $m = 10 ** ($cur["x"] - $e);
    if ($m >= 9.9995) { $m = 1; $e++; }
    $top = sprintf("%.3fE%.0f", $m, $e);
    if ($k <= 4) return str_repeat("10^", (int)$k - 1) . $top;
    $times = $k - 1 < 1e15 ? sprintf("%.0f", round($k - 1)) : str_replace("e+", "E", sprintf("%.3e", $k - 1));
    return "10^10^…^10^$top ($times times 10^)";
}

// ---------------------------------------------------------------- scores and the leaderboard

const WOMBAT_TABLES = [
    ["id" => "while10", "division" => "WHILE", "title" => "up to 10 statements", "note" => null, "max" => 10, "min" => 0],
    ["id" => "while20", "division" => "WHILE", "title" => "up to 20 statements", "note" => null, "max" => 20, "min" => 0],
    ["id" => "loop6", "division" => "LOOP", "title" => "up to 6 statements", "note" => null, "max" => 6, "min" => 0],
    ["id" => "loopMore", "division" => "LOOP", "title" => "more than 6 statements", "note" => "for information", "max" => PHP_INT_MAX, "min" => 7],
];

/**
 * The score of a WOMBAT program (without the LANGUAGE line):
 * ['size', 'division', 'value' (int or LN), 'approximate'] or [..., 'beyond' => true], or ['error' => message].
 */
function wombatScore(string $code, float $time = WOMBAT_TIME): array {
    global $wombatDeadline;
    try { $program = wombatParse($code); } catch (WombatError $e) { return ["error" => $e->getMessage()]; }
    $score = ["size" => wombatSize($program["body"]), "division" => wombatDivision($program["body"])];
    $env = array_fill_keys(array_merge([$program["output"]], $program["vars"]), 0);
    $steps = 0;
    $wombatDeadline = microtime(true) + $time;
    try {
        execWombat($program["body"], $env, $steps);
        return $score + ["value" => $env[$program["output"]], "approximate" => false];
    } catch (WombatError $e) {
        return ["error" => $e->getMessage()];
    } catch (TooLarge | TimeLimit $e) {
        $wombatDeadline = INF;
        $est = estimateWombat($program, EST_TIME);
        if (is_array($est)) return $score + ["value" => $est[0], "approximate" => $est[1]];
        if ($est === NO_ESTIMATE_BEYOND) return $score + ["beyond" => true];
        return ["error" => $e instanceof TimeLimit ? "no result within the time limit" : "too large, and $est"];
    } finally {
        $wombatDeadline = INF;
    }
}

/** Larger scores first: too large to estimate, then by value. */
function compareScores(array $a, array $b): int {
    $ab = !empty($a["beyond"]);
    $bb = !empty($b["beyond"]);
    if ($ab || $bb) return ($bb ? 1 : 0) - ($ab ? 1 : 0);
    if (is_int($a["value"]) && is_int($b["value"])) return $b["value"] <=> $a["value"];
    return -(lnCmp(lnOf($a["value"]), lnOf($b["value"])) <=> 0);
}

function scoreText(array $score): string {
    if (!empty($score["beyond"])) return NO_ESTIMATE_BEYOND;
    $text = is_int($score["value"]) ? (string)$score["value"] : lnFormat($score["value"]);
    return $score["approximate"] ? "≈ " . $text : $text;
}

/** The code without the PROGRAM line, comments and spaces: for programs that were shared more than once. */
function wombatNormalized(string $code): string {
    $lines = array_filter(explode("\n", $code), fn($line) => !preg_match('/^\s*PROGRAM\b(?!\s*:?=)/i', $line));
    return preg_replace('/\s+/', "", preg_replace('/\/\/[^\n]*/', "", implode("\n", $lines)));
}

/** The score as a key for the database: "e:<int>" (exact), "a:<h>:<x>" (estimated), "b" (too large to estimate). */
function scoreKey(array $score): string {
    if (!empty($score["beyond"])) return "b";
    $v = $score["value"];
    if (is_int($v)) return ($score["approximate"] ? "a:0:" . sprintf("%.17g", $v) : "e:$v");
    return "a:" . sprintf("%.17g", $v["h"]) . ":" . sprintf("%.17g", $v["x"]);
}

/** The score from a key of the database (for compareScores), or null if it is not one. */
function scoreFromKey(string $key): ?array {
    if ($key === "b") return ["beyond" => true];
    if (preg_match('/^e:(\d+)$/', $key, $m)) return ["value" => (int)$m[1], "approximate" => false];
    if (preg_match('/^a:([0-9.eE+-]+):([0-9.eE+-]+)$/', $key, $m))
        return ["value" => ["h" => (float)$m[1], "x" => (float)$m[2]], "approximate" => true];
    return null;
}

/** The tables a score belongs to (ids of WOMBAT_TABLES). */
function scoreTables(string $division, int $size): array {
    $ids = [];
    foreach (WOMBAT_TABLES as $t)
        if ($t["division"] === $division && $size >= $t["min"] && $size <= $t["max"]) $ids[] = $t["id"];
    return $ids;
}
