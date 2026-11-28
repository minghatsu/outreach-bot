---
version: 1
slug: "public-m-index-html"
primary_target: "public/m/index.html"
related_targets: []
---

# Surface: Handy-App (public/m/)

Mode: Operate. Audience: Sascha alone, on the phone between other things, often one-handed, outdoors or on the sofa; light or dark follows the phone. Job: see new replies and answer them in LinkedIn or by mail, stop or resume the scheduler or a campaign, glance at today's progress. Not here: importing contacts, building campaigns, limits editing (desktop view stays reachable).

Constraints: German copy, du-form. Data from GET /api/m/overview, POST /api/m/replies/:id/handled, POST /api/pause|resume, POST /api/campaigns/:id/active. No message text stored, so "answer" hands off to LinkedIn (profile URL opens the app) or mailto.

## Direction contract
THESIS: The phone is a reply remote, not a shrunken dashboard: it opens on the list of people who answered, and the scheduler lives in the thumb zone. Refuses KPI cards, side rail and tables.
OWN-WORLD: The incumbent world: rail colour #17201e/#0c1110 as the bottom dock, petrol #0f766e (dark #2bb3a3) as the only accent, system UI stack, hairline-separated full-bleed rows, initials avatars tinted from the accent. No cards inside lists.
STORY: Sascha sees who replied, swipes right to answer in LinkedIn, left to mark done, flips a campaign switch, checks the dock to see the scheduler runs and how much of today's quota is used.
FIRST VIEWPORT: Large title "Antworten" with the open count, segmented control Antworten | Kampagnen under it, full-width reply rows filling the middle, a dark dock pinned at the bottom: status dot, "Planer läuft", today's invite count against quota, and a large Pause/Fortsetzen button within thumb reach. Tapping the dock lifts a sheet with today's quotas and recent actions.
FORM: Mail-app triage list with swipe actions (position 7 of 7 on the ordered list). seed: 3f38ee230be17462 (degraded roll, no network)
Signature interaction: row swipe that follows the finger, reveals the action colour, snaps with exponential ease-out, light haptic at the threshold, undo toast after "Erledigt". Motion grammar: sheets and swipes only; prefers-reduced-motion removes travel.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
