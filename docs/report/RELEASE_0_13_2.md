# Release 0.13.2

- Pi Plan Mode now blocks GNU-prefixed destructive commands and multicall wrappers. It checks both the requested command name and its resolved executable, so Ubuntu 26.04's `rm` symlink to `gnurm` stays blocked in Plan Mode.
- The CLI, Pi adapter, and Obsidian plugin are aligned at `0.13.2`. The minimum Obsidian version remains `1.14.5`.
