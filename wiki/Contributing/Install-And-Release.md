# Install and release

This page explains how a release package is built, how to publish one by tagging, and where to download a build from a pull request. A release package is a zip with everything needed to run the Ledger: the built web page and widget, the backend source, the scripts, the hooks and the gateway files.
## What is in a package

`scripts/build_release.py` copies an explicit include list into a staging folder `ledger-<version>/`, writes `ledger-release.json` at its root, and zips the folder's contents to `ledger-<version>.zip`. The zip has no wrapping folder. The script uses only the standard library.

The manifest holds three keys: `version`, `commit` (the commit built) and `builtAt` (UTC time).

The package holds:

- the built `web/dist` and `widget/dist`
- the widget's `package*.json`, `assets/`, `scripts/`, start and shortcut scripts, and `workouts/` without `mine/`
- `api/app`, `api/backup_history.py`, `api/requirements.txt` and `api/pyproject.toml`
- `hooks/`, `gateway/`, `scripts/Ledger-Common.ps1`, the three root scripts and `.env.example`

It never holds tests, `node_modules`, `.venv`, `.ledger`, `.history`, `.env` or `.git`, so no user data or state ships. The include and exclude lists are the `INCLUDE` and `EXCLUDED_NAMES` constants in the script.

## Build one locally

Build the web page and the widget first. The script stops with a message and a non-zero exit when `web/dist` or `widget/dist` is missing.

```powershell
cd web; npm run build
cd ../widget; npm run build
cd ..
python scripts/build_release.py --version pr-0-local --out .scratch/release
```

`--commit` defaults to `git rev-parse HEAD`. The script prints the staging folder and the zip it wrote. Tests for it are in `scripts/tests/test_build_release.py`.

## Pull request builds

`.github/workflows/release-package.yml` runs on every push to a pull request. It builds the web page and the widget, then runs the script with `--version pr-<number>-<7-character commit>`. It uploads the staging folder as an artifact named `ledger-<version>`. A failed build fails the run and uploads nothing.

Because the artifact is the folder, GitHub serves it as one zip that already has the package's files at its root.

To download one:

1. Open the pull request's Checks tab, then the `release-package` run, and download the artifact from the Artifacts list at the bottom of the run page.
2. Or run `gh run list --workflow release-package.yml --branch <branch>` to find the run id, then `gh run download <run-id> --name ledger-<version>`.

A download needs a GitHub sign-in, and artifacts expire after 90 days by default.

## Publish a release

Push a tag that starts with `v`. The tag `v1.4.0` builds version `1.4.0`.

```powershell
git tag v1.4.0
git push origin v1.4.0
```

The workflow builds the package, creates the GitHub release for the tag when it does not exist, and attaches `ledger-1.4.0.zip` with `gh release upload --clobber`, so pushing the same tag again replaces the zip. Only the publish job has `contents: write`; the build job, which runs the repo's code, is read-only.
