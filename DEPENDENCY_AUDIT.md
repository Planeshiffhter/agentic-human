# Agentic Human dependency audit

## Build inputs

The checked-in Go modules, pnpm manifests and lockfile, and Dockerfiles declare
zero direct external Git build dependencies. Go dependencies use `server/go.sum`
and the Go module proxy (with Go’s standard direct fallback). JavaScript packages
use the frozen pnpm lockfile. Docker still uses base images and OS packages, and
the web build fetches fonts. CI uses published GitHub Actions. Neither registry
dependency trees nor Git submodules are checked in.

## Theme store

`VERSIONS.lock` records the one vendored repository. The server reads the index
and screenshots from `vendor/multica-themes` by default. The backend image also
carries this snapshot. `MULTICA_THEME_REGISTRY_URL` can select another HTTP(S)
registry. Theme installation uses the release ZIP URLs and checksums in the
catalog. Community source repositories and release ZIPs are external. The pinned
registry commit contains the index and screenshots and supplies no license file.

## Optional external services

- Self-host deployment telemetry is off unless `MULTICA_SELFHOST_TELEMETRY_URL`
  points to an explicitly configured HTTPS collector. `DO_NOT_TRACK` overrides it.
- PostHog requires both `POSTHOG_API_KEY` and `POSTHOG_HOST`. Google Analytics
  requires `GOOGLE_ANALYTICS_ID`.
- GitHub release metadata and downloads use this fork. Publishing requires an
  explicit version tag and `ENABLE_RELEASES=true`.
- Mail delivery, OAuth, external object storage, repository integrations, and
  agent providers require their own configuration. See the self-hosting guides.

The source license and attribution are in [LICENSE](LICENSE) and [NOTICE](NOTICE).
