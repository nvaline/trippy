# Activity (notifications)

Read before touching the Activity screen, the dashboard's Activity badge, or
`NotificationsService`.

## What it is

Everything that happened to you, on its own screen at `/notifications`, reached
from the fourth item in the dashboard's bottom nav. It was a block on the
dashboard until 2026-08-26.

## The trade the move made, and why the badge has its own spec

Notifications used to surface **passively** — you saw them because they were on
the home screen. Behind a tab, **the badge does all of that work**. A badge that
stops updating makes notifications invisible rather than merely inconvenient,
which is a different class of failure from "the list looks wrong".

That is why `dashboard-activity-badge.spec.ts` exists as its own file rather
than the badge being covered incidentally by something else: it pins that the
way IN still announces itself, including that no badge shows at zero (a badge
that is always there stops meaning anything).

## Decisions, so they are not re-litigated

- **"Activity", not "Notifications"** — it has to fit a four-item bar at 10px,
  and it describes what is in it rather than the mechanism that delivers it.
- **The dashboard block was removed, not kept as a preview.** Two places
  rendering the same rows is two places to keep true, and reclaiming the home
  screen was the point.
- **Read is explicit** — per-row plus Mark all read. Opening the screen does NOT
  mark everything read: the badge would be permanently clearing itself and
  "unread" would stop meaning "I have not dealt with this". The service already
  had `markAllRead`; the screen just surfaces it.
- **Opening a notification marks it read on the way.** Going to look at the
  thing IS having read it; asking for a second tap afterwards is bookkeeping
  nobody does. Guarded so an already-read row does not write again.

## Traps

- **`experience_id` is `on delete set null`**, so a notification outlives the
  trip it was about. Those rows render as plain text, not as a control that does
  nothing when tapped (F-106). Both directions have specs.
- **There is no `kind` column.** A row carries a pre-rendered `body` sentence
  plus `experience_id`, `actor_id`, `read_at`. Filtering or grouping by type is
  therefore a **migration**, not a view change — worth knowing before agreeing
  to "just add a filter".
- **The query is capped at 50** (`NOTIFICATION_LIMIT`). It used to fetch every
  notification the account had ever received, which was survivable inline and is
  not on a screen where history accumulates. The screen **says** when it is
  showing a capped list; a list that stops at fifty with no explanation reads as
  "that is everything".
- **`notifications` is not in the realtime publication** — only chat is. The
  badge refreshes on dashboard entry and visibility through the usual
  `RefreshGate`, not live. Adding realtime means a publication line and a
  binding, and F-286 makes that a careful change rather than a small one.
- **F-227's 44px floor lives in `activity-tap-targets.spec.ts`**, including the
  destructive-dismiss assertion, which moved here with the controls. Dismiss
  **destroys** the notification and sits beside the harmless "Mark read", which
  is the specific mis-tap that finding was written about.
- **F-219 applies on both screens now**: a failed fetch must never render as
  "Nothing new". The invitations half stayed on the dashboard; the notifications
  half came here with the rows.
