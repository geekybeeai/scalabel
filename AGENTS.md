# Scalabel repository instructions

## Required build and TMI TCP UI handoff

This repository is the source of truth for Scalabel development. Follow the
[TMI TCP UI build handoff](README.md#tmi-tcp-ui-build-handoff) whenever a task
changes Scalabel application code, runtime assets, or build configuration.

Before reporting those changes as complete:

1. Run `npm run build` from the root of this repository and verify that the
   build succeeds.
2. After a successful build, copy the **entire contents of `app/`** into
   `../tmi-tcp-ui/scalabel/app/` (the sibling TMI TCP UI checkout). Include
   `app/dist/` and all other app files; copying only `dist/` is not sufficient.
3. Verify the destination and the copied files, and report the build and
   handoff results in the completion summary.

Never copy an unsuccessful build or the entire Scalabel repository. Do not
overwrite unrelated changes in the consuming checkout. If the build fails,
the destination is unavailable, or the handoff is blocked, report the blocker
instead of claiming that the workflow is complete.

Skip this workflow for read-only and documentation-only tasks, or when the
user explicitly limits the task scope. Only commit or push either repository
when requested.
