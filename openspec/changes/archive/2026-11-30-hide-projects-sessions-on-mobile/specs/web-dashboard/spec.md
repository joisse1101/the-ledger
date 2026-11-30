# Spec Delta

## MODIFIED Requirements

### Requirement: Three pages with persistent navigation
The app SHALL provide three pages, Overview, Sessions, and Projects, reachable from navigation that is present on every page, except that Sessions and Projects are not offered in the navigation on narrow screens (see the responsive-layout capability). The app SHALL open on the Sessions page. The current page SHALL be visibly indicated, SHALL be reflected in the address so that reloading or sharing the link returns to the same page, and SHALL survive the browser's back and forward buttons.

#### Scenario: Opening the app
- **WHEN** the user opens the app's root address
- **THEN** the Sessions page is shown and its navigation entry is marked as current

#### Scenario: Reload keeps the page
- **WHEN** the user is on the Projects page and reloads the browser
- **THEN** the Projects page is shown again

#### Scenario: Back button
- **WHEN** the user moves from Sessions to Overview and presses the browser's back button
- **THEN** the Sessions page is shown
