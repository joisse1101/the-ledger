## MODIFIED Requirements

### Requirement: Widget can turn Remote mode on and off
The widget SHALL have a Remote mode toggle that turns the app's Remote mode on or off through the
backend, with the same effect as the toggle on the Ledger's Live list, including starting what is
needed for other devices to connect and closing it again when turned off. The widget SHALL start
neither the container runtime nor the gateway itself. The toggle SHALL show Remote mode's state
(off, starting, ready, or failed) without needing a hover, and SHALL stay in step with changes made
elsewhere, such as from the Ledger or by Remote mode's expiry.

#### Scenario: Turn on from the widget
- **WHEN** the user turns the widget's Remote mode toggle on while the gateway is stopped
- **THEN** the toggle shows starting, then ready once other devices can connect

#### Scenario: Turn off from the widget
- **WHEN** the user turns the toggle off
- **THEN** Remote mode is off and the gateway is stopped, as if turned off in the Ledger

#### Scenario: Changed elsewhere
- **WHEN** Remote mode is turned on or off in the Ledger, or expires after its configured time
- **THEN** the widget's toggle shows the new state within a few seconds

#### Scenario: Cannot start
- **WHEN** Remote mode fails to start
- **THEN** the toggle shows failed and the reason is available in the tooltip
