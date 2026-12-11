# Streaks

Streaks is a habit tracker. You list the few things you want to do every day and tick each one off once it's done.
The app keeps count for you: how many days in a row each habit has gone (its streak), the longest run it has ever had,
how this week is going day by day, and how often your habits got done over the last month.

It suits anyone building a daily routine (a run, some reading, a language, drinking enough water) who wants one quick
place to tick things off and a nudge not to break the chain. It opens with six habits that have already been kept for
somewhere between four weeks and three months, so every page has a history to show.

![The Today page: done today, the longest streak going, streaks waiting on today, and the tick list](img/streaks-today.png)

## Start it

From the repository root (see the README's Setup for the Python and Node it needs):

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world streaks
```

(on Windows, `temp/traceability-venv/Scripts/python.exe`). It starts a store of its own (`capsuleer-streaks`, data in
`temp/cas-streaks/`) on ports of its own (3760, and 5760 for the app), and prints the address to open.
`--world streaks --stop` stops it.

The six habits are written as of 17 Nov 2026, and their days move with the day you open the app: whatever day that is,
they were last done around then. The screenshots below were taken on 17 Nov 2026, a Tuesday.

What you tick, add and remove is saved for your profile, so a reload keeps it. To start again from the package, stop
Streaks, run `scripts/dev_store.py --world streaks --reset --data-dir temp/cas-streaks`, then start it again.

## Using it

The grape-coloured bar down the left has four pages: **Today**, **This week**, **Progress** and **Habits**. The page
you are on is the one in yellow.

### 1. The Today page

Streaks opens on **Today**. Under the date, three cards sum the day up:

- **Done today**: how many of your habits are ticked today, *3 of 6* at the start, with how many are still to do.
- **Longest streak going**: the longest run still alive and whose it is, *41 days* of **Practise Spanish**.
- **Waiting on today**: habits with a streak going that are not ticked yet, *2* at the start (**Read 20 pages** and
  **Drink 2 litres of water**). Tick them before midnight or their streaks go back to nothing.

Below them, **Tick off today** lists every habit with a box to tick, its part of the day (**Morning**, **Daytime** or
**Evening**), its current streak and its best streak. A streak counts back day by day from today; while today is still
open it counts from yesterday, so a habit you haven't ticked yet keeps its streak until the day is over.

### 2. Tick a habit

Press the box beside **Read 20 pages**. It is ticked at once, and the page follows: its streak goes from 23 to *24*,
**Done today** reads *4 of 6* (*2 still to do today*) and **Waiting on today** drops to *1*. Press the box again to
take the tick away.

![Read 20 pages ticked: 4 of 6 done, its streak at 24, 1 still waiting](img/streaks-ticked.png)

### 3. This week

Press **This week**. Each habit has a row for Monday to Sunday: **Done** for a day it was ticked, **Missed** for a day
gone by without a tick, **Today** for today while it is still open, and **Later** for the days still to come. The last
column counts the days done this week.

The cards above it add the week up: **Ticks this week**, *9 of 12* days ticked so far counting today, and **On track**,
*5 of 6* habits with no day missed this week (**No phone after 10pm** missed Monday).

![The This week page: a Monday-to-Sunday row for each habit](img/streaks-week.png)

### 4. Progress

Press **Progress**. Three cards look back over the last 30 days, counting today:

- **Done in the last 30 days**: of the habits you were keeping each day, the share that got done, *82%*.
- **Perfect days**: days with every habit ticked, *8 of 30*.
- **Every tick**: every tick since the first habit began, *296*.

**Habits done each day** charts that share day by day, from 19 Oct to today. **Streaks by habit** puts each habit's
current streak (purple) beside its best (green); a habit name too long for its slot goes on two lines and is cut
short after that.

![The Progress page: the last 30 days and every habit's streaks](img/streaks-progress.png)

### 5. The Habits page

Press **Habits**. The yellow **Add a habit** strip is at the top; below it, **Your habits** lists each habit with its
part of the day, the day it started, how many days it has been done and its best streak. Press a column heading to
sort by it.

![The Habits page: the form to add a habit and the list](img/streaks-habits.png)

### 6. Add a habit

Under **When**, press **Evening**. Press in the **Name** box and type *Stretch for 5 minutes*.

![The name typed and Evening chosen](img/streaks-typed.png)

Press **Add habit** (or Enter in the box). The habit joins the bottom of the list, started today, with no days done
yet, and the **Name** box empties ready for the next one. The list now has *7 rows*. You can keep up to 12 habits.

![Stretch for 5 minutes added, started 17 Nov 2026](img/streaks-added.png)

### 7. Remove a habit

Press **No phone after 10pm** in the list. Its row is marked and the line beside **Your habits** reads *Chosen: No
phone after 10pm*.

![No phone after 10pm chosen](img/streaks-chosen.png)

Press **Remove habit**. The habit goes, with every day it was done, the list is back to *6 rows*, and the line reads
*Chosen: none yet, press a habit in the list* again.

![No phone after 10pm removed](img/streaks-removed.png)

### 8. Back to Today

Press **Today**. **Stretch for 5 minutes** is on the tick list with no streak yet, **No phone after 10pm** is gone, and
**Read 20 pages** is still ticked: *4 of 6* done, *1* waiting.

![Today after the changes](img/streaks-today-after.png)

### 9. Reload

Reload the page. It opens on **Today** just as you left it: the tick, the new habit and the removal are all kept.

![After a reload: the changes are kept](img/streaks-reloaded.png)

## How it works

Everything you see is drawn from capsules an agent made through the agent tool, starting from the blank world; nothing
is hand-written code. What the app keeps and works out:

- **Habit list** holds each habit (its number, name, part of the day and start day) and every day it was done. It is
  kept in the store. The seed is written as of 17 Nov 2026, and its dates move to today until you first change
  something.
- **Habit figures**, run once per habit, works out whether it is done today, its current streak (counting back day by
  day from today, or from yesterday while today is still open, until the first gap: the **Count back** program) and its
  best streak (the longest run of days in a row: **Count best**).
- **Board** gathers every habit's figures for the Today page: how many are done, the longest streak going, how many
  streaks still wait on today, and the words under each count.
- **Habit week** finds this week's Monday from today and marks each day of the week for each habit as done, missed,
  today, later or not started; **Week board** adds up the ticks so far and the habits with no day missed.
- **Day rate** counts, for each of the last 30 days, the habits kept and the habits done that day (**Day tally**), and
  **Progress board** adds those up into the share done, the perfect days and every tick ever made.
- **Changes** is the one script that changes anything. A tick on Today adds today to that habit's days, or takes it
  away. A name sent from the Habits page adds a habit started today, numbered one above the highest number in use, in
  the part of the day chosen; an empty name, or a list already at 12, adds nothing. Pressing a habit chooses it, and
  **Remove habit** removes the chosen one. A habit keeps its newest 400 days.
- The look is the app's own theme, **Streaks**: a deep grape bar, a pale lilac page, and sunflower, mint, pink and sky
  cards with ink outlines.
