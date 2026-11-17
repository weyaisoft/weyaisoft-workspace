# Tempo

Tempo is a focus timer. You pick what you are working on, run a focus session against a large countdown, then take the
break it offers. Every session and break goes into a log. Tempo adds up how much focus each day got, and shows how close
today is to your daily goal and how the last fortnight went.

It suits anyone who works in focused stretches with short breaks between them (the classic pattern is 25 minutes of
focus, a 5-minute break, and a longer break after every fourth session). It also suits anyone who wants an honest record
of how much deep work they did: writers, students, developers, anyone who wants to see their days add up.

An agent built Tempo live through the [agent tool](../../README.md#agent-tool), from the blank world and entirely from
capsules, then exported it into `packages/apps/tempo/`. Logic does all the work. The `blank.run-timer` script moves
the timer from one state to the next and writes the log. The `blank.face` program works out what the clock card and the
Today card show. The `blank.week-stats` program works out the Week page.

## Start it

After [Setup](../../README.md#setup), from the repo root:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world tempo
```

(on Windows, `temp/traceability-venv/Scripts/python.exe`). It starts a store of its own (`capsuleer-tempo`, data in
`temp/cas-tempo/`) on ports of its own (3700, and 5700 for the app), and prints the address to open.
`--world tempo --stop` stops it.

Tempo comes with a fortnight of sessions already logged, so the log, the totals and the chart have something in them
from the start. Those sessions always fall in the fortnight before the day you open it.

What you change is saved for your profile, so a reload keeps it. To start again from the package, stop Tempo, run
`scripts/dev_store.py --world tempo --reset --data-dir temp/cas-tempo`, then start it again.

## Using it

The top bar has four tabs: **Timer**, **Log**, **Week** and **Settings**.

### 1. The Timer page

![The Timer page, ready to start](img/tempo-timer.png)

On the left, the clock card:
- **Focus** in amber, then **25:00** in large figures.
- The task you are working on (**Quarterly report charts** to begin with) and **0 of 4 focus sessions done this round**.
- **Start**, and below it a **Working on** field with a **Set** button.

On the right:
- The **Today** card: today's focus time (**0:00**), the daily goal (**of a 2:30:00 daily goal, 2:30:00 to go**), how many
  focus sessions you have had today, and what comes after this session (a short break of 5:00).
- **Recent sessions**: the last five sessions and breaks from the log.

### 2. Say what you are working on

Click the **Working on** field, type a few words (for example `Launch email`) and press Enter or **Set**. The task
line on the clock card changes to what you typed, and each session you start after that is logged under it.

### 3. Start a focus session

Press **Start**. The countdown starts, and the buttons change to **Pause**, **Finish early** and **Reset**.

![A focus session running](img/tempo-running.png)

### 4. Pause and resume

Press **Pause**. The countdown stops where it is, and **Resume** takes Pause's place, highlighted in amber. Press
**Resume** to carry on from there.

![A focus session paused](img/tempo-paused.png)

**Reset** stops the session without logging it. The clock goes back to the full length, ready to start again.

### 5. Finish early

Press **Finish early** to end the session now and still log it.
- The log gets the session marked **Cut short**, with how long it ran.
- Today's focus time and session count go up by that much.
- The clock card moves on to the break, showing **Short break** in green with **Start** to begin it.

![After Finish early: the session is logged and a short break is ready](img/tempo-finished-early.png)

### 6. When a focus session reaches zero

At **0:00**:
- The clock card says **Focus session done. Take your break.**
- **Start break** appears, in green.
- The Today card already counts the session, and the round line counts it too.

Press **Start break** to log the session as completed and start the break countdown.

![A focus session has reached zero](img/tempo-focus-done.png)

When a break reaches zero, the card says **Break over. Back to it when you are ready.** with **Start focus**. The
break is logged as completed when you press it.

![A break has reached zero](img/tempo-break-done.png)

After every fourth focus session (you can change the number in Settings) the break is a **Long break** instead.

### 7. The Log page

![The Log page](img/tempo-log.png)

**Session log** lists every focus session and break, newest first, twelve to a page. Each row shows:
- when it started
- its kind, with a coloured tag
- the task
- how long it ran
- its outcome: **Completed**, or **Cut short** in red for one ended with Finish early

Press a column heading to sort by it, and use the arrows at the bottom right to page through. The bottom left says how
many sessions there are (**1–12 of 107** after the steps above).

### 8. The Week page

![The Week page](img/tempo-week.png)

**Your fortnight** has four cards:
- **Last 7 days**: total focus time and the number of focus sessions. A week can add up to more than a day's 24 hours,
  shown in hours (seven days of 4 hours each read **28:00:00**).
- **Best day this fortnight**: the most focus time in a single day, and which day it was.
- **Days at goal**: how many of the days you focused reached your daily goal (**3 of 14** after the steps above).
- **Today**: focus time so far and the number of sessions.

Below them, **Focus by day** has a bar for each of the last 14 days you focused, its height that day's focus time. The
axis is marked in hours (1:00:00, 2:00:00).

### 9. Settings

![The Settings page](img/tempo-settings.png)

**Session lengths** has four fields:
- **Focus length** (25:00)
- **Short break** (5:00)
- **Long break** (15:00)
- **Long break every** (4 focus sessions)

**Daily goal** sets the focus time to aim for each day (2:30:00).

Type a number of minutes and press Enter (`50` gives 50:00), or use **−** and **+** to step by a minute. You can also type
a time the way it is shown (`1:30:00`). A changed length applies to sessions you start after changing it; one already
running keeps its own. To see a whole session through quickly, set Focus length and Short break to `1`.

### 10. Reload

Reload the page, or close it and open the address again. Everything is where you left it:
- a running session or break carries on counting down
- the log keeps every session
- your task, lengths and goal stay as you set them

![After a reload: the break still running, the log and totals kept](img/tempo-reload.png)
