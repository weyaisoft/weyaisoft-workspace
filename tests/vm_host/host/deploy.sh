#!/usr/bin/env bash
# Stop the HUD, put the new app in, start it hidden while typing into Notepad.
cd "$(dirname "$0")" || exit 1; export VM=${VM:-synhud-imp10}
G=./g.sh
$G run svc stop
$G push app.zip C:/hud/app.zip >/dev/null
$G run unzip
$G run focusnotepad
$G run startwhiletyping "$1"
sleep 6
$G run fgnow
$G run huds
$G run applog host.log | tail -12
