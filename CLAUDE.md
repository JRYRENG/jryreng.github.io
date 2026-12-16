# Writing rules

Any prose written for this site (page copy, posts, bios, READMEs, commit messages) gets an unslop pass before it ships:

1. Draft the content.
2. Run `/unslop-structural` (structure first, then pattern cleanup).
3. Check the result with `/unslop` (theclaymethod) in cleanup mode. Use `/humanizer` or `/humanizer-omni` as a second opinion on anything long.

Never change facts, numbers, names or quotes while unslopping. Skills live in `.claude/skills/`.
