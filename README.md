<div align="center">

# 💸 cadence

### your money, but make it ✨ *rhythm* ✨

**a budget planner that actually slaps.** your bank app could never.

[![License](https://img.shields.io/badge/License-MIT-007ec6?style=flat)](LICENSE)
[![Stack](https://img.shields.io/badge/Stack-React%2019%20%7C%20TypeScript%20%7C%20Vite-5b5bd6?style=flat)](#-the-stack-its-giving-modern)
[![Financial Guardrails](https://img.shields.io/badge/Financial%20Guardrails-Deterministic%20Plain%20Code-44cc11?style=flat)](#-the-math-is-mathing)
[![Wrong-Approval Rate](https://img.shields.io/badge/Wrong--Approval%20Rate-0.0%25%20%28Safety%20Target%29-10b981?style=flat)](#-the-math-is-mathing)

### 🔗 [**try it live → cadence-budget-planner.vercel.app**](https://cadence-budget-planner.vercel.app)

</div>

---

## 👀 ok but what is it

you know how every budget app looks like a spreadsheet had a midlife crisis? yeah. **not this one.**

cadence is a full personal finance app: income, spending, budgets, savings goals, loans, splitting bills with the group chat, tax, and a little crystal ball that tells you what happens if you buy that car. it has its own tiny backend: real accounts, hashed passwords, your data in a database you run. no one selling your data. your money tea stays *your* money tea ☕

> make an account, and you start with clean default categories. no fake data, it's *your* ledger from minute one.

---

## ✨ the features 

| | vibe check |
|---|---|
| 🏠 **overview** | your whole financial era on one screen. giant balance, cash-flow chart, where your money went, month-end forecast, plus a "month in review" written from *your* data |
| 💳 **transactions** | search, filter, sort, bulk delete (with undo bc we all panic-click), CSV import/export |
| 🏦 **accounts** | checking, savings, cards, cash. move money between them without it counting as spending |
| 🎯 **budgets** | weekly/monthly/yearly limits, rollover, and a little tick showing where you'll land at your current pace. lowkey judgmental, highkey helpful |
| 🐷 **goals** | save for the trip, the camera, the down payment. shows when you'll get there and throws confetti at 25/50/75/100% 🎉 |
| 🔁 **recurring** | rent, salary, netflix. posts itself when due. pause, skip, or post early |
| 🏛️ **debts & EMIs** | car loan, edu loan, that credit card you don't talk about. avalanche vs snowball plans + a slider for extra payments → your exact **debt-free date** |
| 🍕 **split** | goa trip with the gang? split equally, by exact amounts, or by % and settle up in the fewest transfers. no more "bro you owe me" texts |
| 🧾 **tax planner** | new vs old regime on your real income (FY 2025-26 slabs). tells you which one saves more. *estimates, not tax advice fr* |
| 🔮 **what-if** | "what if i get a raise / cut dining by 40% / take a 3-month break?" see the next 24 months redraw live |
| 📊 **analytics + reports** | heatmaps, trends, forecasts, and monthly/annual statements you can save as PDF |
| 🫧 **financial pulse** | a live 3D orb whose surface *boils* when your money's stressed and goes glassy-calm when you're thriving. score out of 100 from 4 plain-math factors, which orbit it as arcs. poke it, it ripples |
| 🎁 **cadence wrapped** | your year, spotify-wrapped style. coin-storm intro, your #1 category, biggest splurge, ride-or-die merchant, money personality, and a share card at the end |
| 🌊 **money river** | sankey flow from income → you → every category, with particles carrying the actual money. fatter river = more ₹ |
| 🏙️ **spending skyline** | your top categories over six months as a 3D city you can orbit. hover a tower for the exact number |
| 🛡️ **admin** | manage accounts, suspend people, audit trail, default budget policy. enforced server-side, for real this time |

---

## 🎨 the aesthetic 

- **palette:** Vanilla `#FFEBAF` × Moonstone `#4C9DB0`. that's it. that's the brand 🍦🌊
- **light mode** = vanilla paper. **dark mode** = moonstone night where the vanilla flips into the highlighter. both are first-class, not an afterthought
- **giant serif headlines** whose letters rise into place like a movie title card 🎬
- **liquid hero blocks**: a live WebGL shader that flows and reacts to your mouse (no 3D library, just one tiny shader)
- **film-cut page transitions**, a cursor that vibes with buttons, cards that tilt in 3D, a light that follows your mouse
- **every text passes WCAG AA contrast.** pretty AND accessible, imagine
- **real 3D** (three.js + react-three-fiber): a gold coin vault on login with a glass ring, a bloom + chromatic aberration + film-grain post stack, and procedural studio lighting. zero downloaded HDRIs, zero model files
- **theme switch is a circular reveal** that grows out of wherever you clicked (View Transitions API), plus a reading-progress hairline driven by native CSS scroll timelines
- **3D is lazy and polite:** it never loads on first paint, only renders while on screen, drops resolution if your fps dips, and auto-disables on low-memory or data-saver devices (Settings → 3D scenes)
- motion too much? **reduce motion** in settings and it all chills out ✌️

---

## 🧮 the math is mathing

this is the part where we're serious for 5 seconds:

- **no floating-point money.** every amount is stored in whole paise/cents, so `0.1 + 0.2` is exactly `0.3` here. your bank balance won't randomly end in .0000001
- **deterministic plain code.** budgets, loans, tax, splits and forecasts are all regular, testable TypeScript. no AI guessing your money, no vibes-based arithmetic
- **41 unit tests** on the money logic (`npm test`): EMIs, payoff plans, tax slabs (₹12.75L → ₹0 under the new regime ✅), split shares that always add up to the paisa
- **validated everything:** forms, imports and backups go through Zod. fake dates like `2026-13-01` get rejected, no cap

---

## 🛠️ the stack 

`React 19` · `TypeScript` · `Vite` · `Three.js` · `React Three Fiber` + `Drei` · `postprocessing` · `Tailwind CSS 4` · `Framer Motion` · `GSAP` (+ ScrollTrigger, SplitText) · `Lenis` · `Zustand` · `Recharts` · `React Hook Form` · `Zod` · `Lucide` · `AutoAnimate`

backend: `Node` · `Hono` · `Postgres` (Supabase) · `scrypt` · `Zod`. no database set up? it runs on an embedded Postgres (PGlite) until you plug in Supabase.

---

## 🚀 run it locally (speedrun)

```bash
git clone https://github.com/ruthwik11/Budget_Planner.git
cd Budget_Planner
npm install
npm run dev        # → http://localhost:5180 (API on :8787, started together)
```

first time? make an account on the sign-in page. want an admin? `npm run admin:create -- admin "Your Name"` (with `npm run dev` stopped).

linking supabase: put its transaction-pooler URI in `.env` as `DATABASE_URL`, restart, done. steps → [`docs/BACKEND.md`](docs/BACKEND.md#connecting-supabase)

other spells:

```bash
npm test           # money-math + API tests
npm run typecheck  # make sure typescript is happy
npm run build      # production build
NODE_ENV=production npm start   # API + built app in one process
```

---

## 📁 where stuff lives

```
src/
  features/     → every page (dashboard, debts, split, tax, what-if…)
  lib/          → the money math (finance, debts, split, tax, simulate) + tests
  components/   → ui pieces, charts, animations, the fancy fx layer
  store/        → app state (zustand)
  schemas/      → validation (zod), shared with the server
server/         → the API: hono routes, postgres, auth, tests
legacy/         → the OG v0 html/css/js version, kept for nostalgia 🥲
docs/           → the nerdy deep dives
```

want the full technical breakdown? → [`docs/TECHNICAL.md`](docs/TECHNICAL.md)
the API, every endpoint and the security model → [`docs/BACKEND.md`](docs/BACKEND.md)
motion design research → [`docs/TTM_MOTION_ANALYSIS.md`](docs/TTM_MOTION_ANALYSIS.md)
everything carried over from v0 → [`docs/FEATURE_PARITY.md`](docs/FEATURE_PARITY.md)

---

## 🙏 the fine print (read it, it's short)

- passwords are hashed with scrypt, sessions are httpOnly cookies, and every request is checked server-side. still, it's a personal project, not a bank, so don't store real card numbers
- your data lives in Postgres: Supabase if `DATABASE_URL` is set, otherwise the local `data/pglite` folder. **Settings → Export backup** works either way
- tax numbers are **estimates** based on FY 2025-26 rules. check the current year before you file

---

## 📜 license

[MIT](LICENSE). do whatever, just keep the credit. 🫶

---

<div align="center">

**Built with ❤️ by Ruthwik**

[GitHub](https://github.com/ruthwik11) | [Website](https://cadence-budget-planner.vercel.app)

</div>

---
