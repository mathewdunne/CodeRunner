# 055: Workspace commands run as the editor's user

**Date:** 2026-12-26
**Status:** Accepted

## Context

The editor and its terminal run as `abc`. The control plane ran every command
in the workspace container with a plain `docker exec`, which defaults to root.
Run therefore left root-owned files in the project's `build/` and in the Gradle
home, and a later `./gradlew build` in the terminal could fail with "Permission
denied" until a container restart reset the ownership. Student robot code also
ran as root inside its container.

## Decision

`codeExecArgs` (`apps/control/src/containers/metadata.ts`) builds every
`docker exec` for a workspace and always passes `--user abc`: Run, Debug, Build,
Stop, lesson loads and GitHub imports.

- Imports stage in `/tmp`. `/workspace` keeps the owner it got at image build
  time, while `abc`'s uid is assigned at runtime, so `abc` cannot write there.
- Imports no longer chown the project afterwards.
- Runs and imports wait until the editor answers before running anything
  (`waitUntilReady`). Container start repairs ownership and replaces the Gradle
  cache, and the editor service starts only after that. A marker file would not
  do: it would survive a container restart.
- Runs are refused while a project loads, and an import stops the robot right
  before it deletes the old project, so no build writes into the new one.
- Deleting the old project or copying the new one now fails the load when it
  fails. As root those steps could not hit a permission error; now they can. The
  delete is retried, since the Java extension may add a file while it runs.

## Consequences

- The recursive chown at container start stays. It repairs files left by older
  versions. Decision 034 lists this change as what had to happen before that
  chown could be made conditional; that is separate work.
- Files or a sim left by an older version belong to root, so `abc` cannot
  replace or stop them. Each release ships a new workspace image, and the
  control plane recreates a container on an outdated image, which clears both
  before the workspace counts as ready.
  Running a new control plane against an unchanged image needs a manual restart
  of containers that were already running.
