# Mise

Mise plans a week of dinners and turns the plan into a shopping list. You pick a recipe and a number of servings for
each day from Monday to Sunday. Mise scales each recipe to those servings, adds up everything the week needs, merges
the same item across recipes (three recipes that each want garlic make one line), and sorts the list by aisle. You tick
things off as they go in the basket. A book of recipes shows any recipe scaled to the people you're cooking for, with
its method, and remembers when you last cooked it.

It suits a household that cooks most evenings and shops once a week: one place to decide the week's dinners, see what
to buy, and cook from the recipe without working out the amounts by hand.

Mise was built live by an agent through the [agent tool](../../README.md#agent-tool), from the blank world and
entirely from capsules, then exported into `packages/apps/mise/` (REQ-0009). Its look is its own theme, Mise: a beetroot
band across the top, warm off-white pages, white cards with a beetroot edge, plum-black ink and serif titles. The
shopping card is edged in a herb green.

## Start it

After [Setup](../../README.md#setup), from the repository root:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world mise
```

(on Windows, `temp/traceability-venv/Scripts/python.exe`). It starts a store of its own (`capsuleer-mise`, data in
`temp/cas-mise/`) on ports of its own (3780, and 5780 for the app), prints the address to open, and opens on This
week. `--world mise --stop` stops it. What you change is kept for your profile. To start again from the package, stop
it and run `scripts/dev_store.py --world mise --reset --data-dir temp/cas-mise`, then start it again.

The example book is written as of 17 Nov 2026 and moves with the day you open it: each recipe's last cooked day keeps
its distance from today, and **Cooked it today** writes today's date.

## The pages

The beetroot bar along the top holds the app's name and its three pages: **This week**, **Recipes** and **Shopping**.
The page you are on is underlined.

**This week** has a line counting the dinners planned and their portions, then a card for each day. Each day card has
a **Dinner** drop-down (every recipe in the book, or Nothing planned) and **Servings**, with less (−) and more (+)
buttons. The green **Shopping list** card says how much is still to buy, with a button to open the list. Underneath, a
bar chart shows how many times each recipe has been cooked.

![This week: seven days, the shopping card and the chart of times cooked](img/mise-week.png)

**Recipes** has the book on the left: each recipe with its kind and the day it was last cooked. The open recipe's card
in the middle shows how many it is written for, how long it takes and how many times it has been cooked. Its
**Cooking for** has less and more buttons, and its ingredients are scaled to that number. Its method is on the right,
step by step, with **Cooked it today** under it.

![Recipes: the book, Red lentil dal's card for 4 and its method](img/mise-recipes.png)

**Shopping** has the list the week's plan adds up to: each item once, with its total amount and its aisle, in aisle
order, eleven lines a page (the arrows at the bottom turn the page). Each line has a **Got it** box. **Also buy** is for
anything else: type it, press **Add**, and tick it like the rest. **Done shopping?** has **Start a new shop**.

![Shopping: the week's list by aisle, Also buy and Done shopping?](img/mise-shopping.png)

## How to use it

1. **Open it.** Start it as above and open the address. You see This week. The line under the title reads "6 dinners
   planned, 24 portions in all". Thursday says Nothing planned with 0 servings. The Shopping list card reads "28 of 32
   things still to buy for this week's dinners".

2. **Plan a day.** On Thursday, open the **Dinner** drop-down and choose **Shakshuka**. Press the **+** beside
   **Servings** twice, to 2. The line now reads "7 dinners planned, 26 portions in all", and the Shopping list card
   reads "32 of 36 things still to buy": Shakshuka's ingredients for two have joined the list.

   ![Thursday planned: Shakshuka for 2, 7 dinners and 26 portions, 32 of 36 to buy](img/mise-week-thursday.png)

3. **Open a recipe.** Open **Recipes**. The card shows Red lentil dal. Click **Mushroom risotto** in the book. The card
   shows Mushroom risotto, "Written for 4, ready in 45 minutes. Cooked 5 times so far", with 320 g Arborio rice and
   150 ml dry white wine. Last cooked says 28 Oct 2026.

   ![Mushroom risotto open, for 4](img/mise-recipe-open.png)

4. **Scale it.** Press the **+** beside **Cooking for** twice, to 6. The card says "Scaled for 6, from a recipe written
   for 4", and every amount goes up by half: 480 g Arborio rice, 600 g chestnut mushrooms, 225 ml wine, 90 g
   parmesan.

   ![Mushroom risotto scaled for 6](img/mise-recipe-scaled.png)

5. **Note that you cooked it.** Press **Cooked it today**. The card now says "Cooked 6 times so far", and in the book
   Mushroom risotto's Last cooked is today. On This week, the risotto's bar in the chart goes up from 5 to 6.

   ![After Cooked it today: cooked 6 times, last cooked today](img/mise-recipe-cooked.png)

6. **Shop.** Open **Shopping** (or press **Open the shopping list** on This week). Onions and Garlic (cloves) are
   already ticked. Tick the **Got it** boxes for **Fresh ginger** and **Baby spinach**: the line under the title goes
   from 32 of 36 to "30 of 36 things still to buy".

7. **Add something else.** Click the **Add something** field under Also buy, type `Kitchen roll` and press Enter (or
   **Add**). Kitchen roll joins the end of Also buy, unticked, and the field empties.

   ![Fresh ginger and Baby spinach ticked, Kitchen roll added: 30 of 36 to buy](img/mise-shopping-ticked.png)

8. **Reload.** Reload the page (or open the address again). Everything you changed is still there: Thursday's
   Shakshuka for 2 and the risotto's bar at 6 on This week; the risotto still open on Recipes, cooking for 6, cooked 6
   times and last cooked today; and on Shopping the four ticked lines and Kitchen roll.

   ![After a reload: This week keeps Thursday and the risotto's new bar](img/mise-week-reload.png)

   ![After a reload: the risotto still open, for 6, cooked 6 times](img/mise-recipe-reload.png)

   ![After a reload: the ticks and Kitchen roll are kept](img/mise-shopping-reload.png)

9. **Start a new shop.** When the shopping is put away, press **Start a new shop** under Done shopping?. Every tick on
   the list is cleared ("36 of 36 things still to buy"). Oat milk, the extra that was ticked, drops off Also buy.
   Washing-up liquid, Bananas and Kitchen roll, not yet bought, stay.

   ![A new shop: nothing ticked, the bought extra gone](img/mise-new-shop.png)

A change is saved a few seconds after you make it. Closing the page straight after a change can lose it (issue 935).

## How it works

Everything you see is a capsule drawn by CAS's renderer, and every change is a checked change set (BRN-0124):

- The book is three variables: the recipes (with each one's last cooked day and times cooked), their ingredients and
  their method steps. The plan is a dinner and a servings variable for each day. The open recipe, Cooking for, what is
  in the basket and the Also buy list are variables too, all kept for your profile.
- The program **Shopping** works out the list. Small programs run once per ingredient: each adds up the servings
  planned this week for that ingredient's recipe and scales its amount, rounded up to whole items or to 5 g or 5 ml.
  Shopping then adds the lines for the same item together, sorts them by aisle and marks what is in the basket. **Week words** counts the dinners and portions. **Recipe card** scales the open recipe to Cooking
  for and picks out its method.
- Four scripts make the changes: **Plan changes** (a day's dinner), **Recipe changes** (opening a recipe, Cooked it
  today), **Shopping changes** (a tick, an extra, Start a new shop) and **Go shopping** (the button on This week).
  The servings and Cooking for steppers set their variables directly.

The screenshots are 1440 by 900, taken with `app/shots.mjs` from a freshly seeded `--world mise`, following the steps
above.
