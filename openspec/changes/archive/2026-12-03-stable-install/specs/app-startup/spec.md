# Spec Delta

## MODIFIED Requirements

### Requirement: One start command brings up the backend, frontend and widget
The start command SHALL start the backend, the frontend and the desktop widget, in that order, and SHALL start the widget only once the backend answers. It SHALL accept a switch that skips the widget. The widget SHALL NOT start a second backend when the start command has already started one. In a dev copy while a stable copy is installed, the start command SHALL skip the widget unless a switch asks for it.

#### Scenario: Default start
- **WHEN** the user runs the start command with nothing running
- **THEN** the backend, the frontend and the widget are running, and the widget shows data from the backend the start command started

#### Scenario: Widget skipped
- **WHEN** the user runs the start command with the widget switch off
- **THEN** the backend and the frontend start and no widget is launched

#### Scenario: Widget already running
- **WHEN** the widget is already running and the user runs the start command
- **THEN** no second widget appears and the existing one is left running

#### Scenario: Dev copy with a stable copy installed
- **WHEN** a stable copy is installed and the start command runs from a checkout without the switch that asks for the widget
- **THEN** the dev backend and frontend start, no widget is launched, and the stable copy's widget is left alone

#### Scenario: Dev widget asked for
- **WHEN** a stable copy is installed and the start command runs from a checkout with the switch that asks for the widget
- **THEN** the dev copy's own widget starts, marked as dev, alongside the stable copy's widget

### Requirement: Ports are chosen from a range and stay the same between runs
Each of the backend, frontend and gateway SHALL get its port from the first of these that applies: an explicit parameter, a value in the repo's `.env`, the port saved from an earlier run, or the first free port in the copy's range. The range is 8501-8599, except that while a stable copy is installed the stable copy uses 8501-8509 and a dev copy uses 8510-8599. A saved port outside the copy's range SHALL be ignored. A port chosen by scanning SHALL be saved so later runs, the widget and the install scripts use the same one. When a saved port is in use, it SHALL be reused if what holds it is this app's backend, and otherwise a new free port SHALL be chosen and saved.

#### Scenario: First run
- **WHEN** no port is configured or saved, no stable copy is installed, and the user starts the app
- **THEN** free ports in 8501-8599 are chosen, saved, and used

#### Scenario: Later run
- **WHEN** the saved ports are free on the next start
- **THEN** the same ports are used again

#### Scenario: Saved port taken by something else
- **WHEN** another program holds a saved port
- **THEN** a different free port in the range is chosen, saved, and used, and the start does not fail because of the conflict

#### Scenario: Saved port held by this app
- **WHEN** a saved port is held by this app's own backend
- **THEN** it is reused and no second backend is started

#### Scenario: Explicit choice wins
- **WHEN** the user passes a port parameter or sets one in `.env`
- **THEN** that port is used instead of the saved one

#### Scenario: Dev copy after a stable install
- **WHEN** a checkout saved port 8501 before a stable copy was installed, and it is started after the install
- **THEN** the saved 8501 is ignored and a free port from 8510 upward is chosen and saved

### Requirement: A relay hook pointing at an old port is offered a reinstall
When the relay hook is installed with a backend port different from the one in use, the start command SHALL tell the user and offer to reinstall the hook. With a console attached it SHALL ask first. With no console, or when told to assume yes, it SHALL reinstall the hook and say that it did. A dev copy started while a stable copy is installed SHALL NOT offer, ask about or perform this reinstall, because the relay hook belongs to the stable copy.

#### Scenario: Port changed, console attached
- **WHEN** the relay hook is installed for an old backend port and the user starts the app in a console
- **THEN** it asks whether to reinstall the hook and does so only if the user agrees

#### Scenario: Port changed, no console
- **WHEN** the same happens with no console attached
- **THEN** the hook is reinstalled for the current port and the output says so

#### Scenario: Hook not installed
- **WHEN** the relay hook is not installed
- **THEN** the start command does not mention it or install it

#### Scenario: Dev copy with a stable copy installed
- **WHEN** a stable copy is installed, the relay hook points at the stable copy's port, and a dev copy is started with no console
- **THEN** the relay hook is left pointing at the stable copy and the start does not reinstall it
