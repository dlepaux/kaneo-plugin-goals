# Security policy

## Supported versions

| Version | Supported          |
| ------- | ------------------ |
| 1.x     | :white_check_mark: |
| < 1.0   | :x:                |

Fixes go into the latest release; upgrade to it rather than asking for a backport.

## Reporting a vulnerability

Please report it privately, through GitHub's private vulnerability reporting: **Security → Report a
vulnerability** on this repository
(<https://github.com/dlepaux/kaneo-plugin-goals/security/advisories/new>). Do not open a public issue.

### What to include

- the plugin version and the Kaneo version;
- what you did, what you expected and what happened;
- the impact as you see it, and a fix if you have one.

### What happens next

- **Acknowledgement:** within 7 days.
- **Assessment and plan:** in the advisory, as soon as the issue is understood.
- **Fix:** timing depends on severity. The advisory is published when the fixed release is out,
  crediting you if you wish.

If the issue is in Kaneo itself rather than in the plugin, please report it to the Kaneo project
privately as well.

## Security model

- The page reads boards and cards through Kaneo's own API, as the signed-in user: it sees what that
  user can see, and nothing more.
- The server part keeps one activity log per workspace in Kaneo's plugin storage: the card changes
  Kaneo reported (card id, board, status, title), for 48 hours and at most 1,000 entries.
- Only members of the workspace can read its log, and each member gets only the changes on boards
  they may see. The plugin asks Kaneo for the caller's board access with the caller's own
  credentials, over Kaneo's loopback address. Any access mode but full access, including one Kaneo
  adds later, limits the member to the boards Kaneo lists for them.
- The plugin sends nothing outside the Kaneo instance it runs in.
