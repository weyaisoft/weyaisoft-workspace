# Shelf

Shelf is a reading log. It keeps the books you mean to read, the ones you are reading and the ones you have finished,
how far through each book you are, what you thought of the finished ones, and how many pages you read each month
against a goal for the year.

It suits anyone who reads several books at once, keeps a pile of books waiting, and likes to see their reading year
add up: one place to note the page you stopped at, to move a book along when you start or finish it, and to rate it
while it is fresh.

Shelf was built live by an agent through the [agent tool](../../README.md#agent-tool), from the blank world and
entirely from capsules, then exported into `packages/apps/shelf/` (REQ-0009). Its look is its own theme, Shelf: white
pages on a lilac-grey endpaper, aubergine ink, a claret like a cloth binding for what matters, and a serif throughout.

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
are on is underlined in claret.

**Reading now** has three figures across the top (pages read this month, books finished this year against the goal,
books waiting on the pile). Below them are the books on the go, each with how far through you are, and the chosen
book's card: its progress in large figures, the page reached, its note, a field to log the page you reached, and
buttons to finish it or put it back on the pile.

![Reading now, with The Overstory chosen at 63%](img/shelf-reading-now.png)

**To read** is the pile, longest waiting first. Beside it are the chosen book's card, with **Start reading**, **Take off
the pile** and a note, and **Add a book**.

![To read: the pile, the chosen book's card and the form to add a book](img/shelf-to-read.png)

**Read** lists every book finished, latest first, with its stars and the day it was finished. The chosen book's card is
where you rate it and keep a note.

![Read: books finished, with Orbital's card and its five stars](img/shelf-read.png)

**Year in pages** shows the yearly goal (with less and more buttons to change it), the books still to go, the pages read
this year, a bar chart of pages read in each of the last twelve months (this month on the right), and the year's
five-star reads.

![Year in pages: goal, books to go, pages this year, the month chart and five-star reads](img/shelf-year.png)

## How to use it

1. **Open it.** Start it as above and open the address. You see Reading now: three figures across the top (640 pages
   this month, 17 of 24 books, 8 books on the pile), the three books on the go on the left, and the card for The
   Overstory on the right, at 63%, page 318 of 502.

2. **Log the page you reached.** Click the **Page reached** field on the card, type `352` and press **Save page**. The
   card shows 70% and page 352 of 502, the On the go table says 70%, and **Read this month** goes up by the 34 pages
   you read, to 674.

   ![After logging page 352: 70%, and 674 pages this month](img/shelf-page-logged.png)

3. **Choose another book.** Click **Piranesi** in On the go. The card now shows Piranesi, at 51%.

4. **Finish it.** Press **I've finished it**. Piranesi leaves On the go and the card asks you to choose a book.
   **Finished this year** goes up by one, to 18 of 24, and **Read this month** goes up by the 132 pages that were left,
   to 806.

   ![After finishing Piranesi: 18 of 24 books and 806 pages this month](img/shelf-finished.png)

5. **Rate it.** Open **Read**. Piranesi is at the top, finished today, and its card is showing. Click the five stars
   (★★★★★) under **Rating**: the choice lights up and the card and the table show ★★★★★.

6. **Keep a note.** Click the card's **Note** field, type a line and press Enter (or **Save note**). The note shows on
   the card, under the day it was finished.

   ![Piranesi rated five stars, with its note](img/shelf-rated.png)

7. **Start a book from the pile.** Open **To read** and click **Small Things Like These**. Its card shows how long it
   is and since when it has waited. Press **Start reading**: it leaves the pile and the card asks you to choose a book.

8. **Add a book.** In **Add a book**, click **Title**, type the title and press Enter. Click **Author**, type the author
   and press Enter. Click **Pages**, type the number of pages and press **Add to the pile**. The book joins the end of
   the pile and the fields empty again. A book with no title is not added.

   ![Intermezzo added at the end of the pile, after Small Things Like These was started](img/shelf-added.png)

   Open **Reading now**: Small Things Like These is on the go, chosen, at 0%, page 0 of 116, started today.

   ![Small Things Like These on the go at 0%](img/shelf-started.png)

9. **Look at the year.** Open **Year in pages**. The bars show the pages read each month. This month's bar, on the
   right, includes today's pages, and **Pages this year** has gone up with them. Piranesi now heads the five-star
   reads. Press the **+** beside **Goal** to raise the goal by one: the card reads 18 of 25 books, and **Still to go**
   goes up with it, from 6 to 7.

   ![The goal raised to 25: 18 of 25 books, 7 still to go](img/shelf-goal.png)

10. **Reload.** Reload the page (or open the address again). Everything you changed is still there: the page you
    logged, the finished and rated book with its note, the book started, the book added and the goal.

    ![After a reload: Small Things Like These still on the go, 18 of 25 books](img/shelf-after-reload-now.png)

## How it works

Everything you see is a capsule drawn by CAS's renderer, and every change is a checked change set (BRN-0124):

- The three shelves are variables (lists of books) kept for your profile. So are pages by month, the goal and the
  book chosen on each shelf.
- One script, **Shelf changes**, makes every change to them. Each press or field starts its own path: choosing a book;
  starting, finishing or putting back a book; logging the page reached (which also adds the pages read to this month,
  or starts a new month); rating; keeping a note; and adding a book.
- The program **Shelf cards** finds the chosen book on each shelf for its card. **Year figures** works out the year: it
  runs small programs once per book or month (books finished this year, five-star reads, each month's pages) and adds
  them up.

The screenshots are 1440 by 900, taken with `app/shots.mjs` from a freshly seeded `--world shelf`, following the steps
above.
