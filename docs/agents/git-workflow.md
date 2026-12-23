# Git Workflow

Hosted on [GitHub](https://github.com/Medenor/kairos). CI runs from `.github/workflows/`.

- **Always work on a branch.** Do not commit non-trivial changes straight to `main`. Branch, push, open a PR using `.github/PULL_REQUEST_TEMPLATE.md`, even for solo work, so CI runs.
- **Branch names:** spec-kit features use `NNN-short-name` (sequential numbering, e.g. `005-weekly-history`); everything else uses `type/short-name` (`chore/…`, `fix/…`, `docs/…`).
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`; optional scope, e.g. `fix(rules): …`).
- **Docs-only exception:** a tiny documentation-only change may go to `main` directly only when the maintainer says so for that change.
- **Read-only tasks stay read-only.** "Investigate" or "diagnose" is not permission to commit, push or open a PR.
- Never force-push `main`; never skip hooks or CI to get a change in.
- Do not commit: `.env*`, `backend/data/`, `backend/backups/`, `dist/`, `node_modules/`.
- Update `CHANGELOG.md` (`[UNRELEASED]`) for user-visible changes.

## No machine-specific paths in commits

This repo is public. A path like a home directory with a real account name, or an agent scratchpad under `/private/tmp`, leaks the developer's username and folder layout, and it stays in git history.

- **Write repo-relative paths** in specs, plans, tasks, docs and comments (`src/utils.js`, `specs/006-surplus-runner/spec.md`). Use `~` for the home directory and a placeholder such as `<scratchpad>` for temp folders.
- **Spec-kit and subagents write absolute paths by default** (the `Input:` line of `plan.md` and `tasks.md`, task lines, verification notes). Rewrite them to repo-relative before committing.
- **Tests use neutral fixtures**: `/home/test`, `/Users/me`. Never a real account name.
- **Pasted output** (terminal logs, canary results, agent reports) often contains the same paths: redact before copying it into a doc.
- **Check before every commit**: `npm run lint:paths` (also part of `npm run lint`). It fails on the current account's home directory and on agent scratchpad folders. To check another account name too, run `LOCAL_PATH_EXTRA='/Users/name' npm run lint:paths`.
- If a path was already pushed, fix the working tree and tell the maintainer. Removing it from history means rewriting the branch, which is the maintainer's call, never an agent's.

## Docker safety

`docker/docker-compose.shared.yml` mounts the repo (`..:/app`) and publishes ports `8888` (backend) and `5273` (frontend). Before running `docker rm`, `docker compose down -v`, or anything that removes volumes/containers, check what the container holds (`docker ps`, `docker inspect`). A self-hosted `kairos` container (`npm run docker:run:selfhosted`) may be a live instance: do not stop, remove or replace it for a smoke test. Use a different `CONTAINER_NAME` and `HOST_PORT` instead.

## Updating the self-hosted container

Use this when the maintainer asks to update the running `kairos` container to the current `main`. The static frontend container holds no data: quotas live in the browser's storage for the origin (host and port). The shared backend (`kairos-shared-api`) is a separate container whose database is bind-mounted from `backend/data`.

1. **Inspect first.** Run `docker ps` and `docker inspect <name>` (mounts, ports, restart policy). A container with no mounts is stateless. Never touch one with a data mount (the shared API) unless asked, and never use `docker compose down -v` or `docker volume rm`.
2. **Update `main`** (`git checkout main && git pull`) and note the short SHA. Tag the image `<version>-<sha>` (for example `0.2.0-4a7de59`). The scripts refuse `latest`.
3. **Build:** `npm run docker:build -- <version>-<sha>`.
4. **Replace on the same port and policy**, so the browser origin keeps its data:
   `HOST_PORT=8081 RESTART_POLICY=unless-stopped CONTAINER_NAME=kairos npm run docker:run:selfhosted -- <version>-<sha>`.
   The script removes the old container, starts the new one and checks `/healthz`. Read the existing port from `docker ps` first; do not change host or port.
5. **Verify:** `docker ps` shows the new image as healthy, and `curl` on the port returns 200. Reload the page and confirm the quotas are still there.
6. **Roll back** by running step 4 with the previous tag. Do not prune old images right after an update.
7. **Backend:** rebuild `kairos-shared-api` only if `backend/` changed since its image (`git diff <old-sha> HEAD -- backend`). Back up `backend/data` first and stop the server before copying the file.

The local quota import (`npm run quota-import:local`) is a launcher on the device with the CLIs, not part of the container.

