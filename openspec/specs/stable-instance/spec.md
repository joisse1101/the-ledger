# stable-instance Specification

## Purpose

Lets one installed, stable copy of the Ledger run undisturbed while dev copies from any checkout
start, stop and test alongside it, each with its own data, ports and gateway.

## Requirements

### Requirement: A copy knows whether it is stable or dev
A copy of the app SHALL be the stable copy when its folder holds a release manifest, and a dev copy
otherwise. The machine SHALL be treated as having a stable copy installed when the installed
location's current version holds a release manifest.

#### Scenario: Installed copy
- **WHEN** the app runs from the installed location and its folder holds a release manifest
- **THEN** it runs as the stable copy

#### Scenario: Checkout
- **WHEN** the app runs from a git checkout or worktree with no release manifest
- **THEN** it runs as a dev copy

### Requirement: The stable copy keeps its data outside its code folder
The stable copy SHALL keep its databases, history store, settings, paired devices, dropped files and
terminal-host state in one data folder outside any version folder, so installing, upgrading or
rolling back a version SHALL NOT change or lose that data.

#### Scenario: Upgrade keeps history
- **WHEN** the user installs a newer version over a stable copy that has session history and paired devices
- **THEN** the new version shows the same history, settings and paired devices

### Requirement: One setting moves all of the backend's state
The backend SHALL accept one setting that names the data folder and SHALL then read and write all of
its state files under it. When the setting is absent, every state file SHALL stay where it is today,
under the backend's own folder. A more specific existing setting for one file SHALL still win.

#### Scenario: Setting given
- **WHEN** the backend starts with the data folder setting pointing at an empty folder
- **THEN** its databases, settings, devices, dropped files and terminal-host state are all created inside that folder and nothing is written under the backend's own folder

#### Scenario: Setting absent
- **WHEN** the backend starts without the setting
- **THEN** it uses the same state files as before this change

### Requirement: Stable and dev copies use separate port ranges
While a stable copy is installed, the stable copy SHALL choose its ports from 8501-8509 and a dev
copy SHALL choose its ports from 8510-8599, so neither takes the other's ports. An explicit port
parameter or `.env` value SHALL still win. With no stable copy installed, a dev copy SHALL choose
from 8501-8599 as today.

#### Scenario: Both running
- **WHEN** the stable copy is running on 8501 and 8502 and a dev copy is started
- **THEN** the dev copy's backend and frontend use ports from 8510 upward and the stable copy keeps answering on its ports

#### Scenario: Stable not running
- **WHEN** a stable copy is installed but not running and a dev copy is started
- **THEN** the dev copy still chooses from 8510 upward

#### Scenario: No stable copy
- **WHEN** no stable copy is installed and a checkout is started
- **THEN** it chooses ports from 8501-8599 as before

### Requirement: Each copy runs its own gateway
Each copy SHALL run the gateway under a gateway project name that is its own, so that starting,
stopping or cleaning up the gateway in one copy SHALL NOT start, stop or remove another copy's
gateway.

#### Scenario: Dev backend starts while stable Remote mode is on
- **WHEN** the stable copy's Remote mode is ready and a dev copy's backend starts
- **THEN** the stable copy's gateway keeps running and its sign-in still works

#### Scenario: Dev Remote mode turned off
- **WHEN** a dev copy turns its own Remote mode off
- **THEN** only the dev copy's gateway stops

### Requirement: The stable copy's backend serves the built page
In the stable copy, the backend SHALL serve the prebuilt web page on its own port, so the dashboard
works with no separate frontend process. Any address that is not an API route SHALL return the page,
so reloading a deep link works. Dev copies SHALL keep their separate frontend.

#### Scenario: Open the dashboard
- **WHEN** the stable copy's backend is running and the user opens its address in a browser
- **THEN** the dashboard loads and shows data, with no separate frontend process running

#### Scenario: Deep link reload
- **WHEN** the user reloads the browser on a page address of the stable copy
- **THEN** the same page loads instead of a not-found error

### Requirement: The served page follows the existing page-access rules
The page the backend serves SHALL be reachable without the token from any device that can reach it,
on the same terms as the app's empty page today. It SHALL contain no session, project or other user
data. Every API route SHALL keep its existing token and locality checks.

#### Scenario: Phone through the gateway
- **WHEN** a signed-in phone opens the stable copy's gateway address
- **THEN** the page loads and its data requests carry the token as they do today

#### Scenario: API still guarded
- **WHEN** another device requests an API route through the gateway without the token
- **THEN** the request is refused as it is today

### Requirement: A copy reports its role and version
The backend SHALL report whether it is the stable copy or a dev copy and, for the stable copy, the
version and commit from its release manifest. The dashboard SHALL show a visible mark on every page
when it is connected to a dev copy, and SHALL show the stable copy's version somewhere the user can
find it.

#### Scenario: Dev dashboard
- **WHEN** the user opens a dev copy's dashboard
- **THEN** every page shows that it is a dev copy

#### Scenario: Stable dashboard
- **WHEN** the user opens the stable copy's dashboard
- **THEN** no dev mark is shown and the installed version can be found in the app
