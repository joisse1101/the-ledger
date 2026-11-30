# Spec Delta

## REMOVED Requirements

### Requirement: Session and project lists become cards on narrow screens
**Reason**: Projects and All sessions are now desktop-only on narrow screens, so only the Live list is a card list there, and the phone sort control no longer applies. Replaced by "Live sessions become cards on narrow screens" and "Session and project lists are tables on medium and wide screens".
**Migration**: See those two requirements and "Projects and Sessions are desktop only".

## MODIFIED Requirements

### Requirement: Navigation stays reachable on phones
On narrow viewports, navigation between the pages that work on a phone (Live, Overview, and Files and Settings where they apply) SHALL be a bar fixed to the bottom of the screen within thumb reach, and the refresh control and theme toggle SHALL remain reachable without horizontal scrolling. The bar SHALL NOT list Projects or Sessions. On medium and wide viewports navigation SHALL be a top bar listing every page. Fixed bars SHALL NOT cover page content or the device's safe areas such as a notch or home indicator.

#### Scenario: Bottom bar on a phone
- **WHEN** any page is shown at 390 px wide
- **THEN** the page entries are in a bar fixed to the bottom of the screen, without Projects or Sessions, and the last item of the page's content can be scrolled fully clear of it

#### Scenario: Top bar on a desktop
- **WHEN** any page is shown at 1280 px wide
- **THEN** every page entry, including Projects and Sessions, is in a bar at the top

## ADDED Requirements

### Requirement: Live sessions become cards on narrow screens
On narrow viewports the Live sessions list SHALL be shown as a vertical stack of cards, one per item, each showing the session's project, title or name, status or last-updated time, and context or cost, with the remaining fields available by opening the item. An item SHALL be selectable to open its detail.

#### Scenario: Phone shows cards
- **WHEN** the Live list is shown at 390 px wide
- **THEN** each live session is a card showing its project, title or name, status, and context, and no table header row is shown

#### Scenario: Same data in every layout
- **WHEN** the viewport changes from wide to narrow while the Live list is shown
- **THEN** the same sessions are listed in the same order, now as cards

### Requirement: Session and project lists are tables on medium and wide screens
On medium viewports the Live, All sessions, and Projects lists SHALL be shown as tables that omit the lowest-priority columns. On wide viewports they SHALL be shown as tables with all columns. An item SHALL be selectable to open its detail, and the same items and order SHALL be shown in every class where the list is shown.

#### Scenario: Desktop shows a table
- **WHEN** the All list is shown at 1280 px wide
- **THEN** every column is shown in a table with sortable headers

#### Scenario: Tablet omits low-priority columns
- **WHEN** the All list is shown at 800 px wide
- **THEN** it is a table that omits the lowest-priority columns

### Requirement: Projects and Sessions are desktop only
On narrow viewports the Projects and Sessions pages SHALL NOT be shown. Opening either by address SHALL show a notice with the heading "<Page> is desktop only", the text "Reopen this page on a desktop to view it.", and a link back to the Live sessions page, and the page itself SHALL NOT load its data. On medium and wide viewports both pages SHALL be shown as before.

#### Scenario: Opening Projects on a phone
- **WHEN** the address of the Projects page is opened at 390 px wide
- **THEN** the notice "Projects is desktop only" is shown with the text and the link back to Live sessions, and no project list is requested

#### Scenario: Following the link back
- **WHEN** the user activates the link back to Live sessions on the notice
- **THEN** the Live sessions page is shown

#### Scenario: Widening the window
- **WHEN** a window showing the notice on the Sessions address is widened to 1024 px
- **THEN** the Sessions page is shown in place of the notice, without a reload

#### Scenario: Tablet width keeps the pages
- **WHEN** the Sessions page is opened at 700 px wide
- **THEN** the Sessions page is shown, not the notice
