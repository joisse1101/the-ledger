# Tasks

## 1. Navigation

- [x] 1.1 Add a `desktopOnly` flag to the Projects and Sessions entries in `web/src/components/Nav.tsx` and filter them out when the viewport is `narrow`; extend `Nav.test.tsx` to check they are absent at narrow and present at medium and wide, and run `cd web; npm test`
- [x] 1.2 Update `wiki/contributing/frontend/Shell-And-Theme.md` for the phone bar and run `python scripts/check_docs.py`

## 2. Desktop-only notice

- [x] 2.1 Add a `DesktopOnly` component (title and children props) that renders the notice with a "Back to Live sessions" link when `useViewportClass` is `narrow`, else its children; add a test for the notice, the link, and the switch on width change, and run `cd web; npm test`
- [x] 2.2 Wrap the `/projects` and `/sessions` routes in `web/src/App.tsx` with `DesktopOnly`; add a test that the page component is not rendered, and its data not requested, at narrow width, and run `cd web; npm test`
- [x] 2.3 Update `wiki/contributing/frontend/Projects-Page.md` and `Sessions-Page.md` with the desktop-only notice and run `python scripts/check_docs.py`

## 3. Integration

- [x] 3.1 Run `cd web; npm run build` and confirm no type errors, then check at 390 px, 700 px and 1280 px that the bottom bar, notice and pages behave as the specs describe
