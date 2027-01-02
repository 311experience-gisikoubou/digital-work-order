@AGENTS.md
@AGENTS.local.md

# Claude Code Notes

- Apply `AGENTS.md` and `AGENTS.local.md` to Claude Code work in this repository.
- Read `docs/design.md` before changing business or screen behavior.
- Select necessary available skills automatically from the work content.
- Do not ask the user to choose skill names.
- Do not assume a skill exists if it has not yet been installed.
- If common rules and repository-specific rules conflict, stop and report the conflict. Exception: the development flow and merge conditions in `AGENTS.local.md` section 「開発フロー（簡素版）」 take precedence over `OPERATIONS.md` and `.agents/skills/` requirements; that known difference is not a reason to stop. `CORE.md` safety floor always applies.
