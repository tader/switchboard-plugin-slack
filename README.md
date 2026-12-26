# Slack plugin for Switchboard

Slack **browser/desktop sessions or official user OAuth**, conversations, search, messaging and triage for [Switchboard](https://github.com/tader/switchboard). Actions run as the signed-in user. Node 24 or newer is required; there are no runtime npm dependencies.

## Install and connect

Install `tader/switchboard-plugin-slack`, folder `plugins/slack`, using Switchboard's plugin installer. Use a Switchboard release with isolated session programs. The OAuth option works independently. A web session also needs Slack Authentication on the sign-in device.

### Approve the host programs

**The external programs run with the full permissions of the Switchboard server account.** They can access local files, credentials and networks. Trust and inspect the release code before approving it. The isolated worker only describes its service. The login program handles credentials and contacts Slack to verify the selected session. The messages program receives account metadata, responses and event payloads. Switchboard supplies the actual API credentials and opens WebSockets.

From a verified checkout of the matching release, run only the commands you need. Use the actual Switchboard user ID. Choose fresh, protected directories outside the plugin installation.

```sh
node scripts/prepare.mjs /protected/slack-login USER_ID slack-authentication browser
node scripts/prepare.mjs /protected/slack-app USER_ID slack source
```

Merge the printed objects into the `authorities` array in `isolated-private/plugin-resources.json` in the Switchboard data directory. Keep other policy entries intact. The login program accepts `browser`, `desktop` or both. For the messages program choose `source`, `oauth` or both. Append `write` or `stream` to approve mutations or live events. The installer must also grant each option and the user selects the method, access and subscription per connection. Repeat the program review on each machine after upgrades or restores. To revoke access, remove the corresponding policy entry. Independent processes may survive termination.

For access without installing a Slack app, install folder `plugins/slack-authentication` on your sign-in computer. Add a **Slack Authentication** connection and choose **Import a macOS desktop session** or **Sign in with a dedicated browser**. Then create a Slack connection using **Use an authentication connection** and select that source. See the [authentication setup guide](plugins/slack-authentication/docs/setup.md), including the explicit **Share authentication** permission for remote peers.

Alternatively, create a Slack app from [the included manifest](plugins/slack/app-manifest.json), replace the example callback URL, and enter the app's client ID and secret under **Plugins → Slack → Settings**. Add a Slack connection and choose read-only or read/write access. Connect separately for each workspace/user pair. The app may require workspace approval. See the [complete setup guide](plugins/slack/docs/setup.md).

OAuth can run directly on a remote Switchboard. Browser and desktop sources can also serve explicitly authorized direct peers. Credentials are cached and encrypted by Switchboard; OAuth rotating tokens renew automatically; web sessions reuse cached credentials and reacquire from their source when necessary. Slack administrators can revoke access.

## Tools

The plugin exposes 21 documented operations in Switchboard's Console and MCP discovery:

- Authentication status/renewal and capability reporting.
- Paginated conversations, messages, threads, users, message search, and message permalinks.
- Exact reply contexts and batch threaded replies.
- Send messages, edit/delete your own messages, add/remove reactions, and open DMs.
- Bounded triage and explicit mark-read actions.

Slack's native unread fields are not available for every conversation type. Missing state is **unknown**, never zero. Triage reports scan coverage, continuation cursors, and per-conversation errors. Reading messages, searching, or replying never marks anything read automatically. Mark-unread and per-thread read markers are unsupported. Files, huddles and administrative APIs are outside this version. Desktop/web sessions receive native RTM invalidations without creating an app. OAuth connections can use explicitly configured Socket Mode; see the common Messaging guide.

Writes require stable idempotency keys. Repeating an accepted operation returns its saved receipt; changing its content with the same key is rejected. An uncertain result blocks automatic resending. See [operation and recovery details](plugins/slack/docs/operations.md).

## Shared Messaging contract (staged)

Alongside the existing API, the plugin implements the optional provider-independent
Messaging v1 contract in [Switchboard #40](https://github.com/tader/switchboard/pull/40).
See [contract coverage and limitations](plugins/slack/docs/messaging-contract.md).
The core feature remains disabled by default. Desktop/web session push requires stream approval and per-connection opt-in; Socket Mode for OAuth requires explicit
Slack app/token setup; bounded reconciliation remains available without it.

## Upgrading existing connections

Back up the instance and its encryption key. Review the new release and host programs, then stop Switchboard before using the offline connection migration tool. Migrate Slack Authentication first. Its original method and migration mode are both `browser` or both `desktop`. For Slack OAuth use `oauth` for both. For a Slack Authentication consumer use method `authentication-source`, mode `source` and reference `authenticationSource`. Both consumer methods require the original `access` (`read` or `write`). The transition file uses the exact approved permissions, release commits, package digest and program digest. Follow the session program migration instructions in the Switchboard plugin guide.

The tool keeps an encrypted recovery copy, restores compatible OAuth and Socket Mode settings, and preserves the workspace and account. A peer must share the upgraded authentication source directly. Its identity is verified again before first use. If a check fails, keep the backup and reconnect the affected connection. Live events require fresh per-connection approval.

## Development

```sh
npm ci
npm run check
npm test
SWITCHBOARD_ROOT=/path/to/current-core node --experimental-test-module-mocks scripts/isolated.mjs
SWITCHBOARD_ROOT=/path/to/current-core node --experimental-test-module-mocks scripts/isolated.mjs --desktop
SWITCHBOARD_ROOT=/path/to/switchboard-0.17.0 npm run integration
SWITCHBOARD_ROOT=/path/to/staged-contract-core npm run integration:contracts
SWITCHBOARD_ROOT=/path/to/staged-contract-core npm run integration:native
```

The offline integration tests require a checkout with the full Git history. The isolated test checks consent, offline migration, credential rotation and access through the proxy after a restart. The legacy regression test loads the archived 1.4.0 plugins and uses the actual Switchboard installer, plugin manager, OAuth helper, proxy and API parser with temporary state and fixture providers. It verifies OAuth refresh persistence, encrypted web-session source selection, source removal and restart without accessing a live workspace. Desktop import was additionally validated against a signed-in macOS Slack session using only identity metadata; browser sign-in has fixture coverage. CI uses Node 24 and pinned Switchboard core revisions.

For opt-in identity-only validation, configure `SWITCHBOARD_URL`, `SWITCHBOARD_TOKEN`, and `SLACK_CONNECTION`, then run `npm run check:access`. An explicit `--write` additionally posts and deletes a disposable message in `SLACK_TEST_CHANNEL`; never select a conversation without permission to test there. Secrets are not printed or written by the diagnostic script. Live message writes have not been tested as part of initial implementation.

## Releases

The release workflow validates reviewed changes on `main` and publishes a GitHub release when the package version has no release yet. Release Please creates reviewed version/changelog PRs and updates the root package/lock and both plugin manifests together. Its verified-head dispatcher runs required CI on bot PRs; the publisher only tags versions after they reach `main` through normal review and checks. The catalog PR must wait for the first stable release. Keep the approved host programs outside the plugin installation.
