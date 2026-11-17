# Lifts

Lifts is a training log for the gym. You log each set as you do it, by lift, weight and reps. Lifts adds up what you
have lifted today, starts a rest clock after every set, and tells you which plates to load on each side of the bar. It
works out an estimated one-rep max for every set and keeps your personal best on each lift, with a banner the moment you
beat one. Its other pages show your best set on every lift, how a lift has moved session by session, and every session
you have trained.

It suits someone lifting barbells two or three times a week on a simple programme, who wants the log, the rest clock
and the plate sums on one screen at the rack, and wants to see whether the lifts are going up.

Lifts was built live by an agent through the [agent tool](../../README.md#agent-tool), from the blank world and
entirely from capsules, then exported into `packages/apps/lifts/` (REQ-0009). Its look is its own theme, Lifts: a
black band across the top with the page you are on as a solid red block, a cool grey page, square white panels with no
shadows, heavy black numbers, and the rest clock as a black panel of its own.

## Start it

After [Setup](../../README.md#setup), from the repository root:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world lifts
```

(on Windows, `temp/traceability-venv/Scripts/python.exe`). It starts a store of its own (`capsuleer-lifts`, data in
`temp/cas-lifts/`) on ports of its own (3800, and 5800 for the app), prints the address to open, and opens on Train.
`--world lifts --stop` stops it. What you change is kept for your profile. To start again from the package, stop it and
run `scripts/dev_store.py --world lifts --reset --data-dir temp/cas-lifts`, then start it again.

The example log is six weeks of training written as of 17 Nov 2026: 19 sessions, alternating squat, bench press and
row with deadlift, overhead press and row, and three sets of back squat already done today. Its dates move with the
day you open it, so today's sets are always today's and the history keeps its distance from today.

## The pages

The black bar along the top holds the app's name and its four pages: **Train**, **Bests**, **Progress** and **Log**.
The page you are on is a red block.

**Train** is the page for the gym. A line under the title counts today's sets and the kilograms lifted. On the left,
**Lifts** lists each lift with its last set and its best estimated one-rep max; click a lift to make it the next set.
**Today's sets** lists today's sets, newest first, with each one's estimated one-rep max and volume (weight times
reps). In the middle, **Next set** shows the lift, its last and best sets, the **Weight** with buttons to take off or
add 5 or 2.5 kg, the **Reps** with less (−) and more (+) buttons, the red **Log set** button and **Remove last set**.
On the right, the black **Rest** panel has the clock, **+30 s** and **Skip rest**, **Rest between sets** (2:00 to
start) with less and more buttons, and **Load each side**: the weight on each side of a 20 kg bar and the plates that
make it up, largest first. When a set beats a lift's best, a red banner says so.

![Train: the lifts, today's sets, the next set and the rest clock](img/lifts-train.png)

**Bests** has three figures: your big three total (the best estimated one-rep maxes of back squat, bench press and
deadlift added up), how many lifts had their best set this month, and how many sets you have logged. **Every lift**
lists each lift's best set, its estimated one-rep max and the day you set it, the heaviest weight you have lifted, and
your last set and the day of it.

**Progress** lists the lifts on the left. The panel shows the picked lift's best set, estimated one-rep max, how much
the estimated one-rep max has moved since the first session in the log, and how many sessions trained it. A line chart
shows its estimated one-rep max (red) and its top set weight (green), session by session. Under it, **Volume by
session** charts the kilograms lifted in every session.

**Log** lists every session, newest first, twelve to a page: the day, the lifts trained, the sets and the volume.
**Show the sets of** picks a day, and **Sets that day** lists that day's sets.

## How to use it

1. **Open it.** Start it as above and open the address. You see Train. The line under the title reads "3 sets and
   1,800 kg lifted today". Next set is Back squat at 120 kg for 5 reps: "Last 120 kg × 5 on 17 Nov 2026. Best 117.5 kg
   × 8, an estimated 149 kg one-rep max." The rest clock reads 0:00 with "Rest over. Load the bar.", and Load each side
   says each side of a 20 kg bar takes 50 kg: two 25 kg plates.

   ![Train on opening: 3 sets today, back squat at 120 kg for 5](img/lifts-train.png)

2. **Log a set.** Press **Log set**. Today's sets gains a fourth 120 kg × 5, the line reads "4 sets and 2,400 kg
   lifted today", and the rest clock starts from 2:00 and counts down, with "Resting. The next set is due when the clock
   reaches zero."

   ![A set logged: 4 sets, 2,400 kg, the clock counting down from 2:00](img/lifts-resting.png)

3. **Beat a best.** Press the **+** beside **Reps** four times, to 9, and press **Log set**. A red banner reads "New
   personal best. Back squat, 120 kg × 9: an estimated one-rep max of 156 kg." The line reads "5 sets and 3,480 kg
   lifted today", Back squat's best in Lifts goes from 149 to 156, and the clock starts again.

   ![A personal best: back squat 120 kg × 9, an estimated 156 kg](img/lifts-personal-best.png)

4. **Rest longer, or not at all.** Press **+30 s**: the clock jumps up by half a minute (2:25 in the picture). Then
   press **Skip rest**: the clock goes to 0:00 and says "Rest over. Load the bar."

   ![After +30 s: the clock at 2:25](img/lifts-more-rest.png)

5. **Change lift and weight.** Click **Bench press** in Lifts. Next set shows Bench press with its last set, 80 kg for
   7 reps, as the weight and reps. Press **+2.5**: the weight reads 82.5 kg, and Load each side says each side takes
   31.25 kg: one 25 kg, one 5 kg and one 1.25 kg plate.

   ![Bench press at 82.5 kg: 31.25 kg a side](img/lifts-bench.png)

6. **Log it.** Press the **−** beside **Reps** twice, to 5, and press **Log set**. Bench press 82.5 kg × 5 tops
   Today's sets, with an estimated 96 kg one-rep max and 412.5 kg of volume. The line reads "6 sets and 3,892.5 kg
   lifted today". Bench press's last set in Lifts is now 82.5 kg × 5; its best stays at 99, so no new banner.

   ![Bench press logged: 6 sets, 3,892.5 kg](img/lifts-bench-logged.png)

7. **Take it back.** Press **Remove last set**. The bench set goes: the line is back to "5 sets and 3,480 kg lifted
   today", bench press's last set is 80 kg × 7 on 13 Nov 2026 again, and the rest clock stops at 0:00. Remove last set
   only takes away a set logged today.

   ![The bench set removed: back to 5 sets](img/lifts-removed.png)

8. **See your bests.** Open **Bests**. The big three total reads 435 kg (156 + 99 + 180), "5 of 5 lifts" had their
   best set this month, and 221 sets are logged. In Every lift, back squat's best set is 120 kg × 9, an estimated
   156 kg, set on 17 Nov 2026.

   ![Bests: a 435 kg big three total, every lift's best set](img/lifts-bests.png)

9. **Watch a lift move.** Open **Progress**. It shows Back squat: best set 120 kg × 9, estimated one-rep max 156 kg, up
   33 kg since the first session, 10 sessions trained, and the chart from 6 Oct to 17 Nov. Click **Deadlift** in the
   list: the panel shows 150 kg × 6, 180 kg, up 20 kg over 9 sessions, and the chart redraws from 9 Oct to 15 Nov.

   ![Progress: back squat, session by session](img/lifts-progress.png)

   ![Progress: deadlift picked](img/lifts-progress-deadlift.png)

10. **Look back at a session.** Open **Log**. The line reads "19 sessions and 221 sets logged". Sessions starts with
    today: 17 Nov 2026, Back squat, 5 sets, 3,480 kg. Show the sets of starts on 15 Nov 2026, the last session before
    today, and Sets that day lists its deadlifts, overhead presses and rows.

    ![Log: every session, and 15 Nov's sets](img/lifts-log.png)

11. **Pick another day.** Click the **Show the sets of** field and type 13 Nov 2026 (in the order your browser shows,
    for example 13/11/2026), or pick it from the calendar. Sets that day lists 13 Nov's back squats at 117.5 kg, bench
    presses at 80 kg and rows at 82.5 kg; the 13 sets match that day's line in Sessions.

    ![13 Nov 2026's sets](img/lifts-log-day.png)

12. **Reload.** Reload the page (or open the address again). Everything you changed is still there: on Train the 5
    sets and 3,480 kg, the personal best banner, Bench press as the next set at 82.5 kg for 5 reps; on Log, 13 Nov
    2026 is still the day shown.

    ![After a reload: Train keeps today's sets, the best and the next set](img/lifts-reload.png)

    ![After a reload: Log still shows 13 Nov](img/lifts-reload-log.png)

## How it works

Everything you see is a capsule drawn by CAS's renderer, and every change is a checked change set (BRN-0124):

- The log is kept by day. The open log is one variable holding the sets of the day being trained, each with its day,
  lift, weight and reps. Every earlier day is kept already worked out: the past days with their sets, each day summed
  up as a session, each lift's last and best sets over those days, each lift's top weight and best estimated one-rep
  max per day, and how many sets they hold. The next set's lift, weight and reps, the rest length and the time the
  rest ends, and the lift and day picked on Progress and Log are variables too, all kept for your profile.
- The program **Training** works the rest out each time something it reads changes. A small program run once per open
  set gives it its estimated one-rep max (weight × (1 + reps ÷ 30), rounded to the kilogram), its volume and its
  label. Training folds the open sets onto what the earlier days left: each lift's last and best sets, today's total,
  every session's sets and volume, the picked lift's progress and the picked day's sets, and decides whether today's
  newest set beat that lift's earlier best. Its work grows with the open day, not with the whole log. **Rest** counts
  down from the rest's end to now. **Plates** takes the 20 kg bar off the weight, halves it and fills each side from
  25, 20, 15, 10, 5, 2.5 and 1.25 kg plates, largest first.
- One script, **Changes**, makes every change: Log set, Remove last set, +30 s, Skip rest, the weight buttons, picking
  a lift on Train or Progress, and picking a day on Log. Log set also loads that lift's weight and reps for next time
  and starts the rest clock. The first Log set of a new day first keeps the open day among the earlier days, so the
  open log starts again with that set. The reps and rest-length steppers set their variables directly.

The log keeps up to 1,024 training days or 12,000 sets, whichever comes first: about six years at the example
log's pace of three sessions and some 36 sets a week. A list holds at most 1,024 items, which bounds the earlier days,
the sessions and each lift's points; and a value is saved and worked on whole, up to 1 MiB (the store's row and the
runtime's `logic.value_bytes`). The earlier days take some 74 bytes a set (697 KB for 9,397 sets), so they reach
1 MiB at about 14,000 sets, or 13,400 with the longest weights and lift names; 12,000 leaves room. Once the log is full, Train says so in a dark banner: sets on the day already started are
still logged, but Log set on a new day logs nothing.

The screenshots are 1440 by 900, taken with `app/shots.mjs` from a freshly seeded `--world lifts`, following the steps
above.
