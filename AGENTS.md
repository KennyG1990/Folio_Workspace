<!-- universal-workflow:pointer:start -->
**Agent entry point** · Load [WORKFLOW.md](WORKFLOW.md) and the project adapter before work. The approved universal procedure supersedes older embedded summaries. Preserve local safety and release controls.
<!-- universal-workflow:pointer:end -->

<!-- github-decision-privacy:start -->
## GitHub privacy and decision records

Apply this rule to public and private repositories, including files, commits, issues, pull requests, reviews, comments, boards, wikis, releases, logs and attachments.

- Keep conversations private. Never quote the user, attribute remarks to them, retell a chat, or publish prompts, transcripts, chat links, session IDs or screenshots of conversations. This also applies when a template asks for the original request.
- Write the decision in your own words. Give the goal, why the approach was chosen, scope, constraints, tradeoffs and how to verify it. Include open questions and the next action when relevant. Distinguish confirmed decisions from proposals. Preserve technical credit and permission limits.
- Use repository-relative paths, environment variables or generic placeholders. Omit local directories, usernames, hostnames, private addresses, machine-specific setup and secrets. Reference a safe project artifact for evidence.
- Before publishing, inspect the full diff, commit message, outgoing text and attachments. Redact private details or keep the affected material local. Publish only the context needed to continue the work.
<!-- github-decision-privacy:end -->

# Specs and handoffs in GitHub Projects

- Use this repository’s linked GitHub Project. Check `.github/agent-board.json` or the repository’s Projects tab. Search all items by ID and title before writing. Update a match in place.
- Keep one **project-only draft** per independently actionable spec, feature request or roadmap item. Use the Roadmap view and match local fields and examples. Put the goal, scope, acceptance checks and dependencies on the card. Link related cards and evidence.
- Resume from the assigned card and relevant links. Keep status, next owner and a short handoff on that card with the result, blockers and next action. Never create a combined roadmap, backlog, spec or handoff file. Export individual sheets only on request.
- Never open, mirror or convert plans into repository issues unless explicitly requested. Existing issue and bug workflows remain available for their original purpose. These rules supersede older planning and handoff instructions.
- Reopen each saved card, verify its type, body and fields, and return its link. If the board is missing, ambiguous or inaccessible, report the blocker. Never substitute an issue or file.
