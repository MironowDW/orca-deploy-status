# Deploy Status

![The headline “Push, then watch your Vercel deploy in Orca.” beside a sidebar panel of deployments, and an amber triangle in Orca's status bar](assets/cover.png)

Push, then watch your Vercel deploy in Orca, without opening Vercel.

A sidebar panel with the latest deployments, and one `▲` in the
status bar coloured by the newest deployment of each project: amber while building, red when
one failed, green when all are ready. A build that started and finished between two checks
shows amber for 10 seconds, so you still see that it ran. A deployment that fails while you
work shows a desktop notification.

It checks Vercel every minute, and every 15 seconds while something builds. While the panel is
open it checks every 10 seconds, and every 5 while something builds. Right after a `git push`
from one of your Orca workspaces it checks every 5 seconds, until that push's deployment is done.

## Install

Needs Orca 1.4.274 or later.

```sh
orca plugin install MironowDW/orca-deploy-status
```

Orca lists the access the plugin asks for (see [Privacy and access](#privacy-and-access)) and
installs it only after you approve.

## Set up

1. Open the Deployments panel in Orca's right sidebar and press **Create a token**. It opens
   [vercel.com/account/tokens](https://vercel.com/account/tokens).
2. Create a token with the narrowest scope that covers what you want to watch: one project, or
   one team. Give it an expiration.
3. Paste it into the panel and press **Connect**. The plugin checks it against Vercel before it
   keeps it.

With more than one project, a picker narrows the panel and the status bar to one of them.
**Disconnect** deletes the token from Orca.

## Privacy and access

Vercel's access tokens can't be made read-only: a token can read and change everything in its
scope. This plugin only reads. `src/vercel.ts` is the only code that talks to Vercel, and every
request it makes is a `GET` to `https://api.vercel.com` that refuses redirects.

| Access Orca asks for | Why |
| --- | --- |
| Runs its own code (Node worker) | To call the Vercel API and update the status bar |
| `secrets:own` | Keeps the token in Orca's encrypted store, locked by your system's key store (the macOS Keychain, for one). Where there is none, the plugin refuses to keep the token |
| `storage:own` | Remembers the team and project you picked |
| `notifications:show` | Tells you when a deployment fails |
| `workspace:read` | Lists your local Orca workspaces, to notice a push. In each one's git folder it reads the remotes in `.git/config`, and watches only repositories whose remote is linked to a Vercel project in view: their log of remote branch updates (`.git/logs/refs/remotes`), for `update by push` |

Nothing is sent anywhere but `api.vercel.com`. No analytics.

## Develop

```sh
orca plugin dev load .     # load this folder into Orca as a development plugin
orca plugin test .         # unit tests: a fake Vercel API, and real git pushes between temp repos
orca plugin check .        # renders the panel in each src/panel.check.ts state
npx -p typescript@5 tsc -p .
```

## License

MIT, see [LICENSE](LICENSE).

Deploy Status is an independent project, not affiliated with or endorsed by Vercel. Vercel, the
Vercel design, Next.js and related marks, designs and logos are trademarks or registered
trademarks of Vercel, Inc. or its affiliates in the US and other countries.
