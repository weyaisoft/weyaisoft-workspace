# Housemates

Housemates keeps track of the bills a shared house splits: who paid for what, what each person owes or is owed, and
the fewest payments that square everyone up. Add a bill when someone pays for something the house shares, tick a
payment off once the money has gone across, and every balance updates as you go.

It suits a few people sharing a house or flat who take turns paying for rent, energy, the weekly shop and nights in,
and are tired of keeping it in a group chat or a spreadsheet. It opens on the house at 14 Larch Road, shared by Priya,
Tom, Sam and Jess, with fifteen bills from the last seven weeks (the newest dated yesterday) and three rent repayments
already made. The dates move with the day you open it, so the "last 30 days" figures always have something in them.

![The House page: each housemate's balance, the payments that settle up, and who paid against their fair share](img/housemates-house.png)

## Start it

From the repository root (see the README's Setup for the Python and Node it needs):

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world housemates
```

On Windows the Python is `temp/traceability-venv/Scripts/python.exe`. The command prints the address to open, on port
5720. `scripts/cas.py --world housemates --stop` stops it. Anything you add is saved in the store, so it is still
there when you reload the page. With it stopped,
`scripts/dev_store.py --world housemates --reset --data-dir temp/cas-housemates` puts the house back as it started
(`temp/cas-housemates` is the folder `scripts/cas.py` keeps the world in).

The bar along the top has four pages: House, Bills, Settle up and Spending.

## See where everyone stands

1. Open the address the command printed. You land on **House**.
2. Under the address, a line says what the house's bills came to over the last 30 days: £3060.80 when it starts.
3. Below that is a card for each housemate, in their own colour. The amount is their balance, and the line under it
   says which way it goes: Priya has **£1691.21 to get back**, Tom **£611.55 to pay in**, Sam **£421.27 to pay in** and
   Jess **£658.39 to pay in**. Someone who owes nothing and is owed nothing reads **all square**.
4. The **Settle up** panel lists the payments that would square everyone up: "3 payments settle everyone up", Jess,
   Tom and Sam each paying Priya. The biggest debt is settled first, so there are never more payments than needed.
5. The chart beside it shows, for each person, what they paid over the last 30 days (blue) beside their fair share of
   those bills (green). Priya's tall blue bar is the November rent she paid for everyone.

## Add a bill

1. Choose **Bills** in the top bar. The **Add a bill** form is at the top and **Every bill** lists each bill, newest
   first, twelve to a page.

   ![The Bills page: the Add a bill form above the list of every bill](img/housemates-bills.png)

2. Click the **Amount (£)** field, select what is in it and type the amount, for example `42.50`. The − and + buttons
   beside it step the amount down or up.
3. Under **Paid by**, choose who paid: **Tom**.
4. Under **Category**, choose what kind of bill it is: **Eating out**. The categories are Rent, Utilities, Groceries,
   Household and Eating out.
5. Under **Shared by**, every housemate is switched on. Switch off anyone the bill isn't for: here Priya was out, so
   switch **Priya** off.
6. The line at the bottom of the form shows the split as you go: **Split 3 ways: £14.17 each, but one share is £14.16
   so they add up to £42.50. Whoever paid takes that share, or the first one switched on if they don't share it.**
   £42.50 doesn't split into three whole-penny shares, so one share takes the penny left over and the shares always
   add up to the bill exactly. Tom paid and shares it, so his share is £14.16 and Sam and Jess owe him £14.17 each.
   Had Tom not shared it, the first person switched on under Shared by (here Sam) would take that share instead.
   When the amount splits evenly the line just says each share and that whoever paid gets the rest back.
7. Click **What was it for?**, type `Fish and chips`, and press **Add bill** (or Enter).

   ![The form filled in: £42.50 paid by Tom for eating out, shared by Tom, Sam and Jess](img/housemates-add-bill.png)

8. The bill appears at the top of **Every bill**: today's date, Fish and chips, Eating out, Tom, 42.50, shared by 3,
   14.17 each. The amount goes back to 0, ready for the next bill; who paid, the category and the sharing stay as they
   were, since the next bill is often like the last.

   ![The new bill at the top of the list](img/housemates-bill-added.png)

9. Choose **House** again. The balances have moved: Tom now has **£583.21** to pay in (he is owed £28.34 for the
   others' shares), Sam **£435.44** and Jess **£672.56**; Priya, who wasn't part of it, still has £1691.21 to get back.
   The last 30 days now come to £3103.30.

   ![The House page after the bill: Tom's, Sam's and Jess's balances changed, Priya's did not](img/housemates-house-after-bill.png)

## Settle up

1. Choose **Settle up**. It says how many payments settle everyone up and lists them under **Payments that settle
   everyone up**: who pays, who they pay and how much. After the bill above, that is Jess paying Priya £672.56, Tom
   paying Priya £583.21 and Sam paying Priya £435.44.

   ![The Settle up page: three payments to make and the payments already made](img/housemates-settle.png)

2. When one of them has paid, tick the box in the **Paid?** column on their row. Tick Jess's row.
3. The payment is recorded straight away. It moves to **Payments made** at the top, dated today, and the plan is
   worked out again: "2 payments settle everyone up", Tom and Sam each paying Priya.

   ![After ticking Jess's payment: two payments left, and Jess's payment listed as made](img/housemates-settle-ticked.png)

4. On **House**, Jess's card now reads **£0.00, all square**, and Priya has **£1018.65** to get back.

## See where the money goes

1. Choose **Spending**. The line at the top gives the last 30 days' total.
2. **By category** charts what each category came to over the last 30 days. Rent is by far the biggest.
3. **Paid and fair share** charts, for each housemate, what they paid beside their fair share of the same bills: the
   gap between the two bars is why one person is owed and the others owe.

   ![The Spending page: spending by category, and each housemate's payments against their fair share](img/housemates-spending.png)

4. Scroll down for the exact figures under each chart, to the penny: **Spent by category** (Rent £2,400.00,
   Utilities £236.50, Groceries £272.40, Household £42.40, Eating out £152.00 after the bill above) and **Paid and
   fair share** for each housemate. Each table adds up to the total at the top of the page.

   ![The exact figures under the charts](img/housemates-spending-figures.png)

## How it works

Everything in Housemates is capsules in its world, built by an agent through the agent tool. The bills and the
payments made are two lists kept in the store. Programs work out each balance from those lists, the plan of payments
(the person who owes most pays the person owed most, and again until everyone is square), the split preview and the
spending totals. Two scripts change the lists: one adds a bill when Add bill is pressed, and one records a payment
when its box is ticked. Adding a bill splits the amount evenly to the penny; when that leaves a penny or two over or
under, one share takes it (whoever paid, if they share the bill, else the first housemate sharing it, in the order
Priya, Tom, Sam, Jess), so the shares add up to the bill and whoever paid is credited exactly what the others owe. The look is its own theme, `housemates`, which the app brings with it.
