<?php
// Permalinks for the Computability Workbench (the client is permalink.js):
//
//   POST save-perma.php   form field prog1 = the program text (starting with a line  LANGUAGE <name>),
//                         optional name1 = the name of the author (WOMBAT programs, for the leaderboard)
//     200   an HTML page with the link  <directory of this script>/#ex=<id>
//           (permalink.js only reads the id, from "ex=<id>")
//     4xx, 5xx   a plain-text message, shown to the user
//
// The program is stored as experiments/perma/<id>.prog, next to this script. The file is written
// once and never changed: its Last-Modified time is when the program was shared (permalink.js uses
// it). The web server serves these files itself.
// A WOMBAT program (LANGUAGE WOMBAT) is scored at once (wombat.php) and, if it has a result,
// entered into the database of the leaderboard, experiments/wombat.csv, one line per program:
//   id;time;"name";division;size;"result";key;hash
//     time      Unix time
//     name      quoted, " doubled; "" if there is none
//     division  WHILE or LOOP;  size: the number of statements
//     result    the result as text, e.g. 16 or ≈ 6.895E121210694
//     key       for ranking: e:<number>, a:<h>:<x> (estimated), b (too large to estimate); see scoreKey
//     hash      of the code without PROGRAM line, comments and spaces: programs shared more than once
// wombat-board.php ranks it. The file opens in a spreadsheet; when a program is deleted, delete its
// line, too.
// Nothing else is stored: no log, no IP addresses (see the Datenschutz section of impressum.html).

const MAX_BYTES = 65536; // at most 64 KB per program
const MAX_NAME = 100;    // bytes of a name

/** Answer with an HTTP error and a message for the user, and stop. */
function fail($status, $message) {
    http_response_code($status);
    header("Content-Type: text/plain; charset=utf-8");
    echo $message;
    exit;
}

if ($_SERVER["REQUEST_METHOD"] !== "POST") {
    header("Allow: POST");
    fail(405, "programs can only be saved with a POST request");
}
$prog = $_POST["prog1"] ?? null;
if (!is_string($prog) || $prog === "") fail(400, "no program was sent");
if (strlen($prog) > MAX_BYTES) fail(413, "the program is too large to share (at most " . (MAX_BYTES / 1024) . " KB)");
if (!preg_match('//u', $prog)) fail(400, "the program is not valid UTF-8 text");
if (!preg_match('/^LANGUAGE[ \t]+\S/i', $prog)) fail(400, "this is not a program shared from the workbench");

// The name (optional): one line of text, without control characters, at most MAX_NAME bytes.
$name = $_POST["name1"] ?? "";
if (!is_string($name) || !preg_match('//u', $name)) $name = "";
$name = trim(preg_replace('/[\x00-\x1F\x7F]+/u', " ", $name));
if (strlen($name) > MAX_NAME) fail(400, "the name is too long (at most " . MAX_NAME . " characters)");

// Let's not be too fast (a small brake on scripts that save many programs).
sleep(1);

$dir = __DIR__ . "/experiments/perma";
if (!is_dir($dir) && !@mkdir($dir, 0755, true)) fail(500, "the program could not be saved on the server");

// The id: time and a random number, as before (digits and "-": never the name of an example).
// Mode "x" creates the file only if it does not exist yet, so a program is never overwritten.
$file = false;
for ($try = 0; $try < 10 && $file === false; $try++) {
    $id = time() . "-" . random_int(0, 2147483647);
    $path = "$dir/$id.prog";
    $file = @fopen($path, "x");
}
if ($file === false) fail(500, "the program could not be saved on the server");
$ok = fwrite($file, $prog) === strlen($prog);
$ok = fclose($file) && $ok;
if (!$ok) {
    @unlink($path);
    fail(500, "the program could not be saved on the server");
}

// WOMBAT programs with a result are entries of the leaderboard.
if (preg_match('/^LANGUAGE[ \t]+WOMBAT[ \t]*\r?\n/i', $prog, $m)) {
    require_once __DIR__ . "/wombat.php";
    $code = substr($prog, strlen($m[0]));
    $score = wombatScore($code);
    if (!isset($score["error"])) {
        $quote = fn($text) => '"' . str_replace('"', '""', $text) . '"';
        $line = implode(";", [$id, time(), $quote($name), $score["division"], $score["size"], $quote(scoreText($score)),
                              scoreKey($score), substr(sha1(wombatNormalized($code)), 0, 16)]) . "\n";
        $list = @fopen(__DIR__ . "/experiments/wombat.csv", "a");
        $ok = $list !== false && flock($list, LOCK_EX);
        $ok = $ok && fwrite($list, $line) !== false;
        if ($list !== false) { flock($list, LOCK_UN); fclose($list); }
        if (!$ok) {
            @unlink($path);
            fail(500, "the program could not be saved on the server");
        }
    }
}

// The link to the page next to this script.
$https = !empty($_SERVER["HTTPS"]) && $_SERVER["HTTPS"] !== "off";
$base = rtrim(str_replace("\\", "/", dirname($_SERVER["SCRIPT_NAME"])), "/");
$link = htmlspecialchars(($https ? "https" : "http") . "://" . $_SERVER["HTTP_HOST"] . "$base/#ex=$id");
header("Content-Type: text/html; charset=utf-8");
?>
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Permalink</title></head>
<body>
<p>Permalink: <a href="<?= $link ?>"><?= $link ?></a></p>
</body>
</html>
