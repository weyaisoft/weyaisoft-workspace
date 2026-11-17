# Follow a quickstart page in a clean machine

You are testing whether a page gets a developer from nothing to a signed-in page. The page is at the end of this brief. It is
all you may use: do not look for or read any other documentation, repository or source of Evo Auth, and do not search the
web. Follow the page's steps in order and run its commands exactly as written. If you have to run anything the page does
not give, you are guessing: say so in your final answer, because every guess is counted.

The machine is a Linux VM that already has Node, pnpm and git, which are the page's prerequisites. You work in it only through
the `exec` command below. Its terminals are tmux sessions made with `qs`; your thinking time is not counted, only the time
commands take.

## How to work

Every command below is one shell line. `<VM>` is `@VM@`.

    (cd @FLEET@ && @PY@ scripts/fleet_vm.py exec @VM@ --timeout 1200 -- "~/qs/bin/qs <subcommand>")

- `qs open T1` makes a terminal. The page's first terminal is T1; the page tells you when it needs another (open T2, T3).
  Terminals start in `~/qs/app`, which is the folder the page's commands start from.
- `qs run T1 '<text>'` types the text (a block of one or more lines) into a terminal, waits until every line has finished
  and prints the output and the exit status. Paste a page's command block whole, in one call.
- `qs start T2 '<text>'` types a command that keeps running (a server) and returns at once. Then
  `qs wait T2 '<regex>' 300` waits until the terminal's output matches the regex. Use it for each server: pick the
  regex from what the server prints.
- The text is inside single quotes, so a single quote of the page's own must be written `'\''`. The page's
  `echo 'a*' >> b` goes as `qs run T1 'echo '\''a*'\'' >> b'`, and the terminal then receives exactly the page's line.
  A double quote of the page's own must be written `\"`, since the whole `qs` call is inside double quotes.
- `qs read T2 30` shows the last 30 lines on a terminal. `qs keys T1 Down Enter` answers a prompt.
- `qs browser goto http://localhost:3000/sign-up labels` lists the form's fields and buttons. Then, in one call or several,
  `qs browser goto <url> fill <label> <value> click <button name> text` fills the form and clicks. It has no screen: it
  prints a page's text with `text`. It keeps one page open between calls: after a sign-up form's submit the page is still there, so read the code with `qs read` and enter it with a following `qs browser fill ... click ...` call, without `goto`.
- To change a file, copy it out with `fleet_vm.py cp <VM>:<path> <local file>`, edit the local copy, and copy it back. The
  VM's home is `~`; the page's folder is `~/qs/app/my-app`. Make each edit the page asks for as one change, as the page gives it.
- When a page says a code appears in a terminal, read it from that terminal (`qs read`), and enter it in the browser.

## When you reach the signed-in page

1. Take the screenshot: `qs browser goto http://localhost:3000/sign-up shot ~/qs/log/signed-in.png` (use the address of the page
   that shows you are signed in).
2. Write the report: `qs report <the number of numbered steps of the page that you followed> "<one line of notes>"`.
3. Stop. Do not clean up and do not stop the servers.

Your final answer: whether you reached the signed-in page, each guess (a command the page did not give), each place the page
was unclear or a prompt it did not name appeared, and the page's exact wording where you got stuck.
