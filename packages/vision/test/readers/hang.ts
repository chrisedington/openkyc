// A reader that never answers, as pdf.js might on a file built to make it spin.
const spinUntil = Number.POSITIVE_INFINITY;
let turns = 0;
while (turns < spinUntil) turns += 1;
