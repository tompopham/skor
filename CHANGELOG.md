# Changelog

What changed in Skor, newest first. Each heading is the version number and the date it went live. The version is also shown at the foot of Home.

## 1.26.3 (2026-12-14)

- No change to the app. It moves into the repository's docs/ folder, which GitHub Pages serves, so the top of the repository holds only its README, licence, changelog, tests and settings.
- Comments say what the code does and why, without version history or references to private notes; the history stays here. The University Challenge rules' source line on the Rules screen now names only the public source and the date it was checked.
- The offline copy no longer keeps the README, which the app never opens.

## 1.26.2 (2026-12-14)

- No change to the app. A timing limit in one of the new automatic tests was too tight for a slow test machine, so the first run on GitHub failed; the limit is now generous.

## 1.26.1 (2026-12-14)

- No change to scoring or rules. A damaged or crafted backup file or link is now refused with a plain message instead of freezing the page, and the scoring screen's seat buttons are named so voice control can use them.
- The page now declares a Content-Security-Policy, Home says exactly what leaves the device (packets from qbreader.org or YAPP, only if you load them), and a failed offline install is logged to the console.
- Code tidy-up with no change in behaviour: the largest files and functions are split into smaller modules, shared helpers live in one place, and unused code and private notes in comments are gone.
- The repository now shows Skor's automatic tests, an MIT licence and this changelog, and a check runs the tests and lint on every push.

## 1.26.0 (2026-12-13)

- Two fixes for Consensus. A short team (fewer than four players) now breaks out of a Jailbreak when the full team does. In Jackpot, when both teams have missed the clue being read, the scorer moves on to the next clue instead of leaving only Dead, which ended the whole question.

## 1.25.0 (2026-12-09)

- University Challenge can now load packets, so a University Challenge packet plays under its own rules with nothing re-entered.
- Two fixes for every format: a bonus the packet values at 0 (the "No bonus" placeholder after an unanswered starter) can no longer be scored, and under paired numbering a question changed to a typed tossup number plays that number's bonus.

## 1.24.0 (2026-12-05)

- A buzzer session can score three or four teams, for UK quizbowl, ACF, NAQT, PACE and University Challenge. The team blocks sit in a 2 x 2 grid, and the lines, scoresheet, CSV, file names, backups and links carry every team. Games still have two teams.

## 1.23.0 (2026-12-05)

- A buzzer session is now as long as its packet: a packet of n tossups gives n starters, with halftime after half (rounded down). With no packet there is no halftime or end of its own.
- A session that is level at the end offers End as a tie or Sudden death, and 0:00 in a session is silent: no banner and no gong.

## 1.22.0 (2026-12-04)

- Packets loaded from qbreader now give buzzpoints.org real categories when saved as a packet file, such as "Literature - Long Fiction", where before they read " - Long Fiction".
- Skor refuses a 10 on a word in power and a power after the power mark, and says why.

## 1.21.0 (2026-12-01)

- In packet mode the bonus part rows now sit in the pane from a 1200 x 640 window, and after the first mark on a part the pane slides to show the next unmarked part.
- Fixed a bug from 1.14.0: every mark redrew the pane at the top and lost the reader's place.

## 1.20.0 (2026-11-30)

- In packet mode, in a window at least 900 px tall, each bonus part's Got and Missed buttons sit under its answer line. Packets from qbreader no longer show a stray " - undefined" in the header.

## 1.19.2 (2026-11-30)

- The TD check page now says at its foot who looks after Skor and where to report a problem.

## 1.19.1 (2026-11-30)

- Home now says who looks after Skor and where to report a problem (the GitHub repository).

## 1.19.0 (2026-11-24)

- The TD check page gives more accurate answers. It judges missing games and byes against a loaded schedule, splits a day without one into morning pools and afternoon play-offs, checks pools of three, and matches names the way YellowFruit 4.0.18 does. A team with no matching players gets its own row.

## 1.18.0 (2026-11-24)

- The qbreader set list on New match refreshes itself in the background when it is more than 7 days old, and a Refresh list button fetches it at once.

## 1.17.0 (2026-11-24)

- The TD check report is easier to read. It opens with how many things there are to fix, gives each problem one Fix line, works out which of the folder, file name and round inside the file is wrong, and lists probable byes.

## 1.16.1 (2026-11-23)

- Skor now lives at skorquiz.com. Added the domain file, the canonical address, a sitemap and a robots file so search engines find it.

## 1.16.0 (2026-11-23)

- Schedules and brackets. The TD check page can take a pasted schedule and then ranks each pool from the morning's game files and fills the afternoon's places. New match gains Round and Room pickers, and the afternoon travels as a link.
- New match and Save QBJ file warn when the Round and the packet's number differ.

## 1.15.0 (2026-11-23)

- Consensus and GradWrite can be played as buzzer sessions, and New match now offers Buzzer session for every format. A session's Match details gain Packet played, which is printed on the scoresheet.

## 1.14.0 (2026-11-22)

- Packet mode. On a laptop-sized window, New match gains Packet: a set and number from qbreader, a packet file, or a .docx read by YAPP. The scoring screen shows the packet's text, and the reader can mark the word each buzz came on.
- Marked words go into the QBJ file, and the scoresheet gains Save packet file and Save buzz points (CSV).

## 1.13.1 (2026-11-20)

- From 640 px wide, Forget saved names sits beside Start so New match fits a small window without scrolling.

## 1.13.0 (2026-11-20)

- New match gains Forget saved names, which asks first and clears only the saved name list.
- The Protest form gains optional Answer given and Answer line boxes, and the old box is now called Explanation (optional).
- Fixed a stray "null" at the foot of New match with no tournament file. The Save QBJ file dialog now names buzzpoints.org.

## 1.12.0 (2026-11-16)

- Buzzer session mode. New match offers Game (4 a side) or Buzzer session (up to 10 a side, for practice). A session has an Other row for players not named, and players can be added late or moved to the other team between questions.

## 1.11.0 (2026-11-16)

- Save QBJ file: one game file per match, for YellowFruit and buzzpoints.org. Match details gain Room and Load tournament file, after which each team name box offers the registered teams.

## 1.10.0 (2026-11-08)

- Win percentage. With a ratings file loaded on the device, the favourite's score shows "Win 62%", the scoresheet draws each team's chance after every question, and the room board can show it. With no file loaded every screen is as before.

## 1.9.0 (2026-11-08)

- Phone and small-window polish: "Power 15" fits one line, Dead is the big button of its row, and Swap players is two cards (who goes out, who comes in). A dialog stops the page behind it scrolling.
- The room board stacks the teams on an upright phone and hides its buttons in fullscreen.

## 1.8.0 (2026-11-06)

- The TD check page. It reads a tournament file and a folder of QBJ game files and reports a game whose round disagrees between folder, file name and file, a team with no game or two in a round, and a team or player name not in the tournament file. It changes no file.

## 1.7.0 (2026-11-05)

- Send match. A match travels as a link whose # part holds the whole record, so no server is involved. Opening the link offers Save to my matches, Just look or Cancel.

## 1.6.0 (2026-11-05)

- The scoresheet shows the sheet first, with the file buttons behind Print or save. Rules are a screen of their own, Home offers Resume only for a match still being played, and Past matches no longer empties Undo.

## 1.5.0 (2026-10-19)

- Every scoring screen, New match and the menu now fit a 756 x 470 window. Time called and Halftime ask first, New match has a Format dropdown and a Start button that stays in view, and Undo survives Home then Resume.

## 1.4.5 (2026-10-18)

- The University Challenge rules lose their Unverified tag: no power and no bounce-backs were checked against the scores of past broadcast games.

## 1.4.4 (2026-10-18)

- The Home tagline is now "Quiz match scorer", and the top of Home is written into index.html so a search engine that does not run JavaScript can read it.

## 1.4.3 (2026-10-17)

- Added the Google Search Console tag, a canonical address and a sitemap so search engines can find Skor.

## 1.4.2 (2026-10-17)

- University Challenge's swap warning now cites its real source, the producer's eligibility rules 10 and 12.

## 1.4.1 (2026-10-17)

- A fuller page title and a description for search results.

## 1.4.0 (2026-10-17)

- Protests and thrown-out questions can now be recorded.

## 1.3.0 (2026-10-16)

- Substitutions: players can be swapped during a match.

## 1.2.0 (2026-10-16)

- The match clock and timeouts.

## 1.1.0 (2026-10-16)

- A set of small fixes to scoring, saved files and storage. The score line now lists the left team first, and typing a question number that has already been played shows a warning.

## 1.0.4 (2026-10-16)

- The BuzzerQuiz, QLL buzzer and Schools' Challenge formats are removed. The Consensus and GradWrite rules were checked value by value against their rulebooks, and one value changed: a Consensus tie now stands, with no overtime.

## 1.0.3 (2026-10-16)

- The app is renamed Skor, and moves to its own repository and address.

## 1.0.2 (2026-10-16)

- The app is renamed from EUQS Scorer to Match Scorer in its title and manifest.

## 1.0.1 (2026-10-16)

- The README drops the society's name: the project is now called Match scorer.

## 1.0.0 (2026-10-16)

- First release. A live scorer for two teams in a buzzer quiz, with presets for the common rule sets, saved on the device, working offline once opened, with files to save.
