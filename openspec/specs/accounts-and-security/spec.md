# Accounts and Security

## Purpose

Annie holds unpublished manuscripts, so access is invitation-only, sessions are long-lived for the author but revocable, every request is checked against the project it touches, and nothing private leaks into logs or third-party services. The author can take all their data out, or delete it, at any time.

## Requirements

### Requirement: Invite-only Google sign-in

Users SHALL sign in with Google. When an allowlist of emails is configured, sign-in from any other email SHALL be refused with an invite-only message and no session; matching SHALL ignore case and surrounding whitespace.

#### Scenario: Not invited
- GIVEN an allowlist that does not include the user's email
- WHEN they complete Google sign-in
- THEN they return to the login page with an invite-only message and are not signed in

### Requirement: Punland's dev site asks who is a collaborator

Punland's dev site is for the people on the allowlist. Annie SHALL answer, at a public endpoint, whether the Google account a Google ID token (issued for Annie's own Google client, current, with a verified email) belongs to is on the allowlist, and nothing about any other account. With no allowlist configured it SHALL answer no for everyone, and it SHALL refuse a token that is forged, expired, unverified or for another client.

#### Scenario: A collaborator signs in on Punland's dev site
- GIVEN an allowlist that includes the user's email
- WHEN Punland asks with the Google ID token the user just signed in with
- THEN Annie answers that the account is allowed

#### Scenario: Someone else signs in on Punland's dev site
- GIVEN an allowlist that does not include the user's email, or no allowlist
- WHEN Punland asks with that user's Google ID token
- THEN Annie answers that the account is not allowed

### Requirement: Everything but public pages requires authentication

Every request outside a public set — health check, sign-in and sign-out, landing, privacy, terms, DMCA, version check, OAuth metadata, registration and token endpoints, and the calendar feed — SHALL require a valid session, API token, personal API token or MCP OAuth token, and SHALL be refused otherwise.

#### Scenario: Anonymous API call
- GIVEN no credentials
- WHEN a request is made to a project API
- THEN it is refused as unauthenticated

### Requirement: MCP OAuth tokens reach only the MCP endpoint

An MCP OAuth access token SHALL act as its user only on the MCP endpoint, and SHALL be refused with 403 on every other route outside the public set, except the metrics endpoint, which refuses every bearer other than the API token with 401.

#### Scenario: MCP client calls an account route
- GIVEN an MCP client the user approved
- WHEN it uses its access token to create a personal API token, export the user's data or delete the account
- THEN the request is refused with 403

### Requirement: Users can revoke the MCP clients they approved

Each approval of an MCP client SHALL be recorded as a grant. A signed-in user SHALL be able to list their grants, each with its client's name, when it was approved and when it was last used, and revoke any of them. Once a grant is revoked, its access and refresh tokens SHALL be refused, and refreshing SHALL NOT restore it. Signing out SHALL revoke all of the user's grants.

#### Scenario: Revoking a connected app
- GIVEN an MCP client the user approved
- WHEN the user revokes it in Settings
- THEN its access token is refused with 401 on the MCP endpoint and its refresh token is rejected

#### Scenario: Signing out disconnects MCP clients
- GIVEN an MCP client the user approved
- WHEN the user signs out
- THEN the client's access and refresh tokens are refused

### Requirement: MCP client registration is restricted

An MCP client SHALL be able to register only redirect addresses that are loopback, over HTTP or HTTPS, or HTTPS on an allowed host (claude.ai unless configured otherwise); one address that is neither SHALL refuse the whole registration. Registrations SHALL be limited to 5 an hour and 25 in 24 hours per IP address (per /64 network for IPv6), answered with 429 beyond that, and to a configurable total across all clients (10,000 by default), answered with 503 once reached.

#### Scenario: Unlisted host
- GIVEN the default allowed host
- WHEN a client registers a redirect address on another HTTPS site
- THEN the registration is refused and no client is stored

#### Scenario: Too many from one address
- GIVEN 25 clients registered from an IP address in the last 24 hours
- WHEN another client registers from it
- THEN it is refused with 429

### Requirement: Users can issue personal API tokens

A signed-in user SHALL be able to create named personal API tokens, list them with their scope and last use, and revoke them. A token SHALL be shown only once, at creation, and stored only as a hash. A revoked or unknown token SHALL be refused with 401. Requests made with a token SHALL be rate-limited per token, and each token's last use SHALL be recorded.

#### Scenario: Revoked token
- GIVEN a token the user has revoked
- WHEN it is presented
- THEN the request is refused with 401

### Requirement: Personal API tokens reach only scenes

A personal API token SHALL act as its user with a read, read+write-scenes or post-snapshots scope. A read or read+write token SHALL reach only the scene/node API routes and the MCP endpoint, where it SHALL see only its scope's scene tools, and SHALL be refused with 403 elsewhere. A read-only token SHALL be refused with 403 when it writes. A snapshots token SHALL reach only the location snapshot upload and SHALL be refused with 403 elsewhere.

#### Scenario: Game backend replaces a beat
- GIVEN a read+write token
- WHEN a script reads a scene's beats and replaces one
- THEN the change shows in the editor and in the scene's version history

#### Scenario: Read-only token writes
- GIVEN a read-only token
- WHEN it is used to change a scene
- THEN the request is refused with 403

#### Scenario: Snapshot token posts a snapshot
- GIVEN a snapshots token
- WHEN it posts a location snapshot, then reads a scene
- THEN the snapshot is stored and the read is refused with 403

### Requirement: Personal API tokens never delete scenes or chapters

Deleting a scene or chapter with a personal API token, a read+write one included, SHALL be refused with 403.

#### Scenario: Read+write token deletes a chapter
- GIVEN a read+write token
- WHEN it is used to delete a chapter
- THEN the request is refused with 403 and the chapter and its scenes remain

### Requirement: A mark-sent token only marks snapshot annotations sent

A personal API token MAY instead have a mark-annotations-sent scope. Such a token SHALL reach only marking its owner's open snapshot annotations of a project sent, SHALL change nothing else on them, and SHALL be refused with 403 elsewhere.

#### Scenario: Story sync marks exported annotations sent
- GIVEN a mark-sent token and open annotations on the owner's locations
- WHEN the story sync marks them sent, then tries to mark another user's annotation or change an annotation's text
- THEN the owner's annotations show as sent and the other two are refused

### Requirement: Sessions last while the author is active

A signed-in author SHALL stay signed in for at least 30 days of inactivity and indefinitely while active, with short-lived sessions refreshed transparently so autosave never fails on an expired session. Signing out SHALL revoke the refresh credential so it cannot be reused.

#### Scenario: Daily writer
- GIVEN an author who opens Annie every day
- WHEN a month has passed
- THEN they have never been asked to sign in again

#### Scenario: Reuse after sign-out
- GIVEN the author signed out
- WHEN the old refresh credential is presented
- THEN it is rejected

### Requirement: Access is checked per project

Every project-scoped operation, from the web or from an agent, SHALL verify the caller owns the project or has a share with a role permitting the operation, and SHALL refuse otherwise. A locally run single-user MCP server with no user identity MAY skip ownership checks.

#### Scenario: Reader cannot edit
- GIVEN a user with a Reader share
- WHEN they try to change a scene
- THEN the change is refused

### Requirement: Browser writes come from Annie's own pages

An API request that changes something and is authenticated by the session cookie SHALL be refused with 403 when the browser reports that another site sent it. Reads, requests authenticated by a token, signing out and refreshing the session SHALL NOT be affected.

#### Scenario: Write from another site
- GIVEN a signed-in author visiting another site
- WHEN that site's page sends a write to Annie's API with the author's cookie
- THEN the write is refused with 403

### Requirement: Sensitive writes carry a protection header

Deleting the account, changing consent, regenerating the calendar feed, creating or revoking an API token, revoking a connected app, and disconnecting Google Docs or Hashnode SHALL each be refused with 403, changing nothing, unless the request carries the `x-csrf-protection: 1` header, however it is authenticated.

#### Scenario: Header missing
- GIVEN a signed-in author
- WHEN a request to regenerate their calendar feed arrives without the header
- THEN it is refused with 403 and the feed's URL still works

### Requirement: Requests are rate-limited per user

The system SHALL limit each user per endpoint class — chat, reads, writes, project creation, project import, feedback — and SHALL answer excess requests with a too-many-requests response carrying retry timing. The ability to disable rate limiting SHALL have no effect in production.

#### Scenario: Chat flood
- GIVEN a user exceeds the chat limit within a minute
- WHEN they send another message
- THEN it is refused with a retry-after time

#### Scenario: Shared counter unreachable
- GIVEN the counter the server processes share cannot be reached
- WHEN a user exceeds a limit on one server process
- THEN that process refuses the excess requests with a retry-after time

### Requirement: Public paths and bad tokens are rate-limited per IP address

Annie SHALL limit requests per IP address (per /64 network for IPv6) on the public paths, which have no user to count against, except the offline page. Token sign-in, session checks, session refresh and the collaborator check SHALL share a strict limit, the OAuth token endpoint SHALL have its own, and the other public paths SHALL share a looser one. API requests with a bearer token that fails verification SHALL be limited too. Excess requests SHALL be answered with 429 and retry timing.

#### Scenario: Guessing tokens
- GIVEN an IP address that sent 20 API requests with invalid bearer tokens within a minute
- WHEN it sends another
- THEN the answer is 429 with a retry-after time, instead of 401

#### Scenario: The limits
- WHEN an IP address sends requests within one minute
- THEN it is allowed 5 token sign-ins, session checks, refreshes and collaborator checks together, 10 OAuth token requests, 60 requests to the other public paths together, and 20 API requests with a bad token

#### Scenario: Shared counter unreachable
- GIVEN the counter the server processes share cannot be reached
- WHEN requests arrive
- THEN every one of these limits is still enforced, by each server process on its own

#### Scenario: Separate limits
- GIVEN an IP address that used up its limit for session checks
- WHEN it opens the landing page
- THEN the page is served

#### Scenario: Changing address within an IPv6 network
- GIVEN an IPv6 client that used up a limit
- WHEN it sends another request from a different address in the same /64 network
- THEN the answer is 429

### Requirement: Input is validated and content is sanitised

All input SHALL be validated against a schema and per-endpoint size limits before processing, and stored HTML SHALL be sanitised on write and on render so scripts and event handlers cannot run. Pages SHALL be served with a content security policy that allows only the app's own and per-request-nonced scripts and forbids framing.

#### Scenario: Script in content
- GIVEN a scene save containing a script tag
- WHEN it is saved and rendered
- THEN the script is stripped and never runs

### Requirement: Secrets and manuscripts stay private

Stored third-party credentials SHALL be encrypted at rest and returned only masked. Error reports sent to monitoring SHALL be scrubbed of manuscript text and personal data. Spelling and grammar checking SHALL not send text off the device.

#### Scenario: Crash report
- GIVEN an error occurs while saving a scene
- WHEN the error is reported to monitoring
- THEN the report contains no scene text or email address

### Requirement: Users own their data

A user SHALL be able to download all their data, delete their account with everything they own and every session, and record consent choices. Privacy, terms and DMCA pages SHALL be public. Users SHALL be able to send feedback, optionally with a screenshot, which is filed as an issue in the project's tracker, rate-limited and size-limited.

#### Scenario: Delete account
- GIVEN a user with two projects
- WHEN they delete their account
- THEN both projects are gone and their sessions no longer work

#### Scenario: Stored files go with the project
- GIVEN a project with location images, snapshots and game reports with screenshots
- WHEN the project or its owner's account is deleted
- THEN those files are purged from storage on a best-effort basis after the rows are deleted; any game-report screenshot left behind by a failed purge or saved during the deletion is removed when the owner reruns the orphan sweep

### Requirement: Safe to operate

The app SHALL expose an unauthenticated health check, report errors from browser and server, run within its memory budget on a small container, and apply schema migrations automatically at start-up while refusing any migration that would destroy populated data. Features whose configuration is absent SHALL be disabled with a clear message rather than crash the app.

#### Scenario: Destructive migration refused
- GIVEN a migration that would drop a table containing rows
- WHEN the container starts
- THEN the migration is refused and the data is untouched

### Requirement: Production refuses an insecure configuration

In production the app SHALL refuse to start, before it connects to the database, when neither an API token nor Google sign-in is configured; when the session-signing secret, API token or encryption key is set but shorter than 32 characters; when a configured database or Redis connection does not require encryption; or when storing credentials unencrypted is switched on. It SHALL report every such problem at once, naming the setting and never a secret value.

#### Scenario: Unencrypted database connection
- GIVEN a production configuration whose database connection does not require TLS
- WHEN the container starts
- THEN it exits with a message naming the setting, without the connection's password, and no migration runs

#### Scenario: Local development
- GIVEN the same configuration outside production
- WHEN the app starts
- THEN it is not refused

### Requirement: Stored credentials follow an encryption key change

When the container starts with an encryption key configured, Annie SHALL re-encrypt under that key every stored third-party credential that is held under a configured previous key or in plaintext. A credential no configured key can decrypt SHALL be left unchanged and counted in the log, and Annie SHALL treat it as disconnected until its key is configured again or the user reconnects.

#### Scenario: Rotating the key
- GIVEN a new encryption key, with the old one configured as a previous key
- WHEN the container starts
- THEN credentials stored under the old key are re-encrypted under the new one, and the old key can then be removed

#### Scenario: Missing key
- GIVEN a credential stored under a key that is no longer configured
- WHEN the container starts
- THEN its stored value is unchanged and it is counted as undecryptable

### Requirement: Operational metrics

Annie SHALL expose, in Prometheus format, the number of HTTP requests by method, route and status, their durations by method and route, process metrics, and the total number of projects and users. With authentication configured, only the deployment's API token SHALL be able to read them. Requests SHALL be labelled by route, never by the address requested, so no project id appears. When the totals cannot be read, the endpoint SHALL answer 503.

#### Scenario: Scrape
- GIVEN the deployment's API token
- WHEN a monitoring job reads the metrics endpoint
- THEN it receives request counts, durations, process metrics and the project and user totals

#### Scenario: Signed-in user
- GIVEN a signed-in user without the API token
- WHEN they open the metrics endpoint
- THEN the request is refused with 401

### Requirement: Failed database connections are retried safely

When a database call fails because no connection could be made, so its statement never reached the database, the system SHALL retry it up to twice with short delays and then report the failure. A failure after which the statement may already have run SHALL NOT be retried, so no write is made twice. A failure to open an interactive transaction, such as the one that saves a scene, is reported without a retry.

#### Scenario: Brief connection failure
- GIVEN the database refuses a connection once and then accepts
- WHEN the author opens their project list
- THEN the list loads without an error

#### Scenario: Connection lost mid-statement
- GIVEN a write whose connection drops while the statement is running
- WHEN the failure is reported
- THEN the write is not retried

### Requirement: Expired sign-in records are pruned

While the server runs, it SHALL delete expired revoked-token records and OAuth authorisation codes at start-up and every hour, and SHALL clear the IP address stored with an MCP client's registration once the per-IP registration window has passed, keeping the client.

#### Scenario: Hourly clean-up
- GIVEN one expired and one unexpired authorisation code
- WHEN the clean-up runs
- THEN only the unexpired one remains

### Requirement: Production is watched by scheduled jobs

Scheduled jobs SHALL check production's health, the age of its database's backups, the database's disk usage, and the container's memory and CPU. A failed health check SHALL send a push notification to the owner. A newest backup over 6 hours old, disk usage at or above 70% of quota, memory at 90% or CPU at 80% SHALL open an issue in Annie's tracker, unless one is already open. A check or notification whose credentials are not configured SHALL be skipped.

#### Scenario: Disk filling up
- GIVEN the database uses 75% of its disk quota and no disk alert is open
- WHEN the disk job runs
- THEN it opens an issue stating the usage

### Requirement: Releases pass staging first

A release SHALL reach production only after end-to-end tests pass against staging, and SHALL deploy the commit staging runs. If production does not then report itself healthy on that commit, the pipeline SHALL try to roll back, notify the owner and open an issue in Annie's tracker.

#### Scenario: Staging tests fail
- GIVEN a release whose end-to-end tests fail on staging
- WHEN the pipeline runs
- THEN production keeps its current version

### Requirement: A dropped deploy is started again

A scheduled job SHALL start the deploy pipeline when the latest commit on the main branch passed its checks but no pipeline run exists for it. It SHALL NOT start it again after a run that failed, so an intermittent regression is not deployed by retrying.

#### Scenario: Pipeline never started
- GIVEN the latest commit on main passed CI and has no pipeline run
- WHEN the job runs
- THEN it starts the pipeline
