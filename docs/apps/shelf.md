# Shelf

Shelf is a reading log. It keeps the books you mean to read, the ones you are reading and the ones you have finished,
how far through each book you are, what you thought of the finished ones, and how many pages you read each month
against a goal for the year.

It suits anyone who reads several books at once, keeps a pile of books waiting, and likes to see their reading year
add up: one place to note the page you stopped at, to move a book along when you start or finish it, and to rate it
while it is fresh.

Shelf was built live by an agent through the [agent tool](../../README.md#agent-tool), from the blank world and
entirely from capsules, then exported into `packages/apps/shelf/` (REQ-0009). Its look is its own theme, Shelf: ink
blue pages, parchment text, a lamplight amber for what matters, and a serif throughout.

## Start it

After [Setup](../../README.md#setup), from the repository root:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world shelf
```

(on Windows, `temp/traceability-venv/Scripts/python.exe`). It starts a store of its own (`capsuleer-shelf`, data in
`temp/cas-shelf/`) on ports of its own (3740, and 5740 for the app), prints the address to open, and opens on
Reading now. `--world shelf --stop` stops it. What you change is kept for your profile; to start again from the
package, stop it and run `scripts/dev_store.py --world shelf --reset --data-dir temp/cas-shelf`, then start it again.

The example shelves are written as of 17 Nov 2026 and move with the day you open it: the books started, added and
finished keep their places relative to today, the last bar of the month chart is always the current month, and the
year's figures count from 1 January of the current year.

## The pages

The bar along the top holds the four pages: **Reading now**, **To read**, **Read** and **Year in pages**. The page you
are on is underlined in amber.

- **Reading now**: three figures (pages read this month, books finished this year against the goal, books waiting on
  the pile), the books on the go with how far through each is, and the chosen book's card: its progress in large
  figures, the page reached, its note, a field to log the page you reached, and buttons to finish it or put it back.
- **To read**: the pile, longest waiting first; the chosen book's card with **Start reading**, **Take off the pile**
  and a note; and **Add a book**.
- **Read**: every book finished, latest first, with its stars and the day it was finished; the chosen book's card,
  where you rate it and keep a note.
- **Year in pages**: the yearly goal (with less and more buttons to change it), books still to go, pages read this
  year, a bar chart of pages read in each of the last twelve months, and the books finished this year.

## How to use it

1. **Open it.** Start it as above and open the address. You see Reading now: three figures across the top, the three
   books on the go on the left, and the card for The Overstory on the right, 63% read, page 318 of 502.

2. **Log the page you reached.** Click the **Page reached** field on the card, type `352` and press **Save page**. The
   card shows 70% and page 352 of 502, the On the go table says 70%, and **Read this month** goes up by the 34 pages
   you read.

3. **Choose another book.** Click **Piranesi** in On the go. The card now shows Piranesi, 51% read.

4. **Finish it.** Press **I've finished it**. Piranesi leaves On the go and the card says to choose a book.
   **Finished this year** goes up by one, and **Read this month** by the 132 pages that were left.

5. **Rate it.** Open **Read**. Piranesi is at the top, finished today, and its card is showing. Click the five stars
   (★★★★★) under **Rating**: the card and the table show ★★★★★.

6. **Keep a note.** Click the card's **Note** field, type a line and press Enter (or **Save note**). The note shows on
   the card.

7. **Start a book from the pile.** Open **To read** and click **Small Things Like These**. Its card shows how long it
   is and since when it has waited. Press **Start reading**: it leaves the pile, and Reading now shows it on the go,
   chosen, at 0%.

8. **Add a book.** In **Add a book**, click **Title**, type the title and press Enter; click **Author**, type the
   author and press Enter; click **Pages**, type the number of pages and press **Add to the pile**. The book joins the
   end of the pile and the fields empty again. A book with no title is not added.

9. **Look at the year.** Open **Year in pages**. The bars show the pages read each month, this month on the right
   (with today's pages added). Press the **+** beside **Goal** to raise the goal by one: **Still to go** goes up with
   it.

10. **Reload.** Reload the page (or open the address again). Everything you changed is still there: the page you
    logged, the finished and rated book, the note, the book started, the book added and the goal.

## How it works

Everything you see is a capsule drawn by CAS's renderer, and every change is a checked change set (BRN-0124):

- The three shelves are variables (lists of books) kept for your profile, as are pages by month, the goal and the
  books chosen on each shelf.
- One script, **Shelf changes**, makes every change to them, each press or field starting its own path: choosing a
  book, starting, finishing and putting back a book, logging the page reached (which also adds the pages read to this
  month, or starts a new month), rating, keeping a note and adding a book.
- The program **Shelf cards** finds the chosen book on each shelf for its card, and **Year figures** works out the
  year: it runs small programs once per book or month (books finished this year, five-star reads, each month's pages)
  and adds them up.

## Screenshots

At 1440 by 900, taken with `app/shots.mjs` from a freshly seeded `--world shelf`, following the steps above.

SHOTS
