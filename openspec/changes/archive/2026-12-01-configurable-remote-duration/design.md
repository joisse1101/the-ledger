# Design

## Context

Remote mode's 8 hours exists as two separate constants. `infra/remote_gateway.py` holds `REMOTE_MODE_TTL_SECONDS` and uses it to schedule the call that turns Remote mode off once it is ready. `domain/pending_decisions.py` holds a second copy and uses it to work out `expires_at`, which the UI shows and the prompt gate honours. `deps.make_remote` builds the gateway without passing a lifetime, so the gateway's default always wins, and `PendingDecisions()` is built with no argument, so its default always wins too. The two agree today only because both say 8.

The existing minutes settings (AFK, break, projects shown) are the pattern to follow. Each has a validator in `core/widget_settings.py`, a flat key in the settings JSON read by `repositories/settings_store.py`, a getter and validated save in `services/settings_service.py`, and a field in the `/api/settings` body. The layer rules in `api/CLAUDE.md` (routers, then services, then repositories and domain, then core, with imports pointing only downward) are enforced by `api/tests/test_layers.py`, so `infra` and `domain` cannot read the settings store themselves.

## Goals / Non-Goals

**Goals:**
- One value decides both when the gateway turns off and the `expires_at` the UI shows.
- A bad or missing stored value falls back to 8 and never blocks Remote mode from starting.

**Non-Goals:**
- Changing the length of a session that is already on, or adding a "extend" button.
- Making the auto-approve window (also 8 hours today, in `pending_decisions.py`) configurable. It is a separate capability with its own spec, and the request was only about Remote mode.

## Decisions

### Read the setting once, when Remote mode becomes ready, and hand it to both users

`RemoteGateway` takes a function that returns the lifetime in seconds, in place of a fixed number. `_become_ready` calls it once, schedules the expiry with that value, and passes the same value to `on_ready`. `deps.make_remote` supplies `on_ready=lambda lifetime: decisions.set_remote_mode(True, lifetime)`, and `set_remote_mode` uses the given seconds instead of its own constant. `deps.py` may not import `services` (`test_layers.py` forbids it, and services already import deps), so `make_remote` takes the reader as a parameter, `lifetime_seconds`. Its two callers, `cli.py` and `main.py`, are entry points that may wire anything together, and they pass `settings_service.get_remote_mode_seconds`.

Reading once is what guarantees the countdown shown matches the real shut-off. The alternative, letting each side read the setting on its own, is simpler to wire but opens a small window where a save lands between the two reads and they disagree. It also keeps `infra` and `domain` free of any settings import, which `test_layers.py` requires.

The gateway's own `REMOTE_MODE_TTL_SECONDS` is dropped in favour of the setting's default constant in `core/`. `PendingDecisions.set_remote_mode(False)` takes no lifetime, and its constructor argument `remote_mode_ttl` goes away, since no caller can use it any more. `set_remote_mode(True)` without a lifetime is not kept either: every caller passes one, and a silent default there is what hid the duplication.

### Store it as a flat top-level key in hours, `remote_mode_hours`

The file already uses flat keys with the widget prefix (`widget_afk_minutes`). Remote mode is not a widget setting, so the key carries no prefix. It is stored in hours because that is the unit the user edits, so the file reads the same as the page. The validator lives in a new `core/remote_settings.py` rather than `widget_settings.py`, whose docstring says it is for the widget's display settings. The seconds conversion happens in one place, `settings_service.get_remote_mode_seconds()`.

### Expose it as a new `remote` group in `/api/settings`, saved through the same PUT

The body gains `remote: { duration_hours }` beside `widget`, and the PUT accepts an optional `remote` part that leaves other settings alone when omitted, like the existing parts. This is additive, so older clients that ignore the new field keep working. As with the other numbers, the request model leaves the value unchecked and the service validates it, so a bad value comes back as a readable message instead of a schema error.

### One shared reader for the save path in the frontend

`SettingsPage` uses the same draft-and-save pattern as the AFK and break fields: a draft that is `null` until the user types, so the field follows the saved number. A new `useSaveRemoteDuration` hook mirrors `useSaveWidgetBreakMinutes`. The card is placed beside the existing ones, with a tooltip that says a new number applies the next time Remote mode is turned on.

## Risks / Trade-offs

[A user lowers the number expecting the running session to shorten] → The tooltip says it applies next time, and the spec has a scenario for it. The decision to leave a running session alone was made on purpose, to match the AFK setting.

[Changing `on_ready` to take the lifetime breaks tests that build the gateway with `on_ready=lambda: ...`] → Update those call sites in `test_remote_gateway.py` and `test_api_data.py` in the same task as the change, so the suite never sits half-migrated.

[A corrupt settings file blocks Remote mode from starting] → The getter reads through `_load()`, which already treats an unreadable file as empty and falls back to the default with a logged warning, so Remote mode starts with 8 hours.

[A 24-hour ceiling is still long for a gateway open on a LAN] → The default stays at 8, and the limit is a named constant in one place if it needs lowering.
