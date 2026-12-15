<?php
// The leaderboard of the Working Wombat Challenge as JSON (for leaderboard.js, index.html#leaderboard):
//
//   GET wombat-board.php
//     200   { updated, entries, tables: [{ id, division, title, note, entries: [{ name, result, size,
//           time, approximate, beyond }] }] }: for each table of WOMBAT_TABLES (wombat.php) its best
//           BOARD_TOP entries; only names, results, sizes and times (no ids, no programs)
//
// It only reads the database experiments/wombat.csv, which save-perma.php writes when a WOMBAT
// program is shared (see there for its format). A program shared more than once (the same hash)
// counts once, the earliest; ties: the earlier entry first.

require_once __DIR__ . "/wombat.php";

const BOARD_TOP = 10; // entries per table

if ($_SERVER["REQUEST_METHOD"] !== "GET") {
    http_response_code(405);
    header("Allow: GET");
    exit;
}

// The entries of the database, the earliest first; broken lines are left out.
$entries = [];
$text = @file_get_contents(__DIR__ . "/experiments/wombat.csv");
foreach (explode("\n", $text === false ? "" : $text) as $line) {
    if (!preg_match('/^([A-Za-z0-9_-]+);(\d+);"((?:[^"]|"")*)";(WHILE|LOOP);(\d+);"((?:[^"]|"")*)";([^;]+);([0-9a-f]+)\s*$/', $line, $m)) continue;
    $score = scoreFromKey($m[7]);
    if ($score === null) continue;
    $entries[] = ["time" => (int)$m[2] * 1000, "name" => str_replace('""', '"', $m[3]), "division" => $m[4],
                  "size" => (int)$m[5], "result" => str_replace('""', '"', $m[6]), "score" => $score, "hash" => $m[8]];
}
usort($entries, fn($a, $b) => $a["time"] <=> $b["time"]);
$seen = [];
$entries = array_values(array_filter($entries, function ($e) use (&$seen) {
    if (isset($seen[$e["hash"]])) return false; // shared before: the earlier entry counts
    return $seen[$e["hash"]] = true;
}));

$tables = [];
foreach (WOMBAT_TABLES as $t) {
    $rows = array_values(array_filter($entries, fn($e) => in_array($t["id"], scoreTables($e["division"], $e["size"]), true)));
    usort($rows, fn($a, $b) => compareScores($a["score"], $b["score"]) ?: $a["time"] <=> $b["time"]);
    $tables[] = ["id" => $t["id"], "division" => $t["division"], "title" => $t["title"], "note" => $t["note"],
        "entries" => array_map(fn($e) => ["name" => $e["name"], "result" => $e["result"], "size" => $e["size"], "time" => $e["time"],
            "approximate" => !empty($e["score"]["approximate"]), "beyond" => !empty($e["score"]["beyond"])],
            array_slice($rows, 0, BOARD_TOP))];
}

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");
echo json_encode(["updated" => (int)(microtime(true) * 1000), "entries" => count($entries), "tables" => $tables], JSON_UNESCAPED_UNICODE);
