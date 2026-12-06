---
name: add-accord
description: Adds accord to this repository at one exact version, then walks the onboarding. Run it once per repository.
disable-model-invocation: true
allowed-tools: Bash(node --version), Bash(git rev-parse --show-toplevel), Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/accord.mjs" ACCORD_VERSION init)
---

# Add accord to this repository

1. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/accord.mjs" ACCORD_VERSION init` in the current folder.
