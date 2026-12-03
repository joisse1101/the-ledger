# Spec Delta

## MODIFIED Requirements

### Requirement: Widget floats above other windows
The widget SHALL be a small frameless window that stays above other application windows, can be dragged to any position, and has a single instance per user session. Its last position SHALL be restored the next time it starts. The widget SHALL provide a way to collapse it to a compact form and expand it again. The stable copy's widget and a dev copy's widget SHALL count as separate instances, so one of each can run at the same time.

#### Scenario: Always visible
- **WHEN** the user focuses another application's window
- **THEN** the widget remains visible above it

#### Scenario: Position is remembered
- **WHEN** the user moves the widget, quits it, and starts it again
- **THEN** it appears at the position the user left it

#### Scenario: Second launch
- **WHEN** the widget is already running and the user launches it again
- **THEN** no second widget appears and the existing one is brought forward

#### Scenario: Stable and dev widgets together
- **WHEN** the stable copy's widget is running and a dev copy's widget is launched
- **THEN** both widgets run, each showing its own copy's backend, and the stable widget is not brought forward or closed

### Requirement: Tray menu provides secondary actions
The widget SHALL have a system tray icon whose menu offers: open the Ledger dashboard, start the backend, show or hide the widget, and quit. Opening the dashboard SHALL start the frontend if it is not already running and then open the dashboard in the browser, and SHALL NOT start the gateway. In the stable copy, where the backend serves the page, opening the dashboard SHALL start only the backend if it is not running and open the backend's address. Quitting SHALL close the widget and stop only the processes the widget itself started.

#### Scenario: Open the dashboard on demand
- **WHEN** the user chooses "Open Ledger" while the frontend is not running
- **THEN** the frontend is started and the dashboard opens in the browser, and the gateway container is not started

#### Scenario: Frontend already running
- **WHEN** the user chooses "Open Ledger" while the frontend is already running
- **THEN** the dashboard opens in the browser and no second frontend is started

#### Scenario: Open the dashboard in the stable copy
- **WHEN** the user chooses "Open Ledger" in the stable copy's widget
- **THEN** the dashboard opens at the backend's address and no separate frontend process is started

#### Scenario: Quit leaves foreign processes alone
- **WHEN** the backend was already running before the widget started and the user quits the widget
- **THEN** the backend keeps running

#### Scenario: Quit stops what the widget started
- **WHEN** the widget started the backend and the user quits the widget
- **THEN** that backend process is stopped

## ADDED Requirements

### Requirement: A dev copy's widget is marked as dev
A dev copy's widget SHALL show a visible dev mark in its window and its tray tooltip, so it can't be
mistaken for the stable copy's widget. The stable copy's widget SHALL show no such mark.

#### Scenario: Dev widget
- **WHEN** a dev copy's widget is running
- **THEN** its window and tray tooltip both show that it is a dev copy

#### Scenario: Stable widget
- **WHEN** the stable copy's widget is running
- **THEN** it shows no dev mark
