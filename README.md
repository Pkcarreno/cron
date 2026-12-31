# cron

HIIT timer app.

Features:

- Timers:
  - FOR TIME: countdown to beat a target time
  - AMRAP: tracks rounds in a fixed time window
  - EMOM: rounds with a configurable interval duration
  - INTERVALS: alternating work/rest rounds
  - STOP WATCH: open-ended with checkpoint logging
- Big numbers, easy-to-read timer face
- Background execution with live chronometer notification and playback controls (Android)
- Sound cues with transient audio ducking (lowers background music during beeps)
- Active OLED burn-in protection for long workouts
- Keeps screen awake while timer is running

## usage

<div>
<img src=".README/cron.gif" alt="cron usage" width="180"/>
</div>

### installation

<div>
<a href="https://github.com/Pkcarreno/cron/releases"><img src=".README/badges/badge-github.png" height="60" alt="GitHub Release"></a>
<a href="https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/Pkcarreno/cron"><img src=".README/badges/badge-obtainium.png" height="60" alt="Obtainium"></a>
</div>

### workflow

The app has two main screens. The default behavior is to open the app and see the main menu, which is a list of forms where you have to select the timer type you want to run and then set your custom timer's parameters.

Then press `Start`.

On the timer screen there are only 2 interactions:

- long press: pauses the timer and lets you finish (or resume) the timer.
- double tap: (only in AMRAP & STOP WATCH timers) registers a new checkpoint.

Workouts continue running in the background if the app is minimized or the screen is locked.

## motivation

I'm exhausted of barely legible apps. I think they miss the point of a HIIT timer app. Don't get me wrong, they do the job and work as expected, but the idea of a HIIT timer app is that you can see the time with ease even when you are exhausted and far away, like the wall timer ones.

I tried to take the same idea of a wall timer to my phone: big numbers, simple interface, and taking up as much screen real estate as possible.

## internals

This app is made with expo (react-native).

To launch local development:

1. clone this project
2. install dependencies `pnpm i`
3. make a prebuild `pnpm prebuild`
4. run local service `pnpm android` or `pnpm ios`

**note:** You need to have a [working local dev environment already](https://docs.expo.dev/get-started/set-up-your-environment/)

For hosts with limited RAM or `zram`, see [`docs/local-compute-tuning.md`](docs/local-compute-tuning.md) for optional local Gradle, CMake, and `TMPDIR` settings.

## faq

### why "cron"

Cron is a well-known time-based job scheduler in Unix systems, where the asterisk (\*) is heavily used as a wildcard to define recurring time intervals. **'Cron'** is also an abbreviation for **'chronometer'**.

### is this app vibecoded?

No. This app is built with deliberate architecture and strict engineering standards. AI agents operate under deterministic test-driven workflows, formal domain modeling, and continuous verification (see [`AGENTS.md`](AGENTS.md)), rather than unconstrained generative coding.
