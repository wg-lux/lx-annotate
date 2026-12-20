# Branching strategy

This policy is shared by the `wg-lux` ecosystem repositories: the hub
`lx-ecosystem` and every component listed in its `ecosystem.yml`.

The canonical copy lives in
[`wg-lux/lx-ecosystem/standards/BRANCHING.md`](https://github.com/wg-lux/lx-ecosystem/blob/main/standards/BRANCHING.md).
Change it there; `scripts/lx_eco.py standards --write` copies it into the
components, and the weekly health report flags copies that have drifted.

## Branches

| Branch | Purpose | Starts from | Merges into |
| --- | --- | --- | --- |
| `main` | Tested state of `prototype`, promoted daily; releases are tags on it | `prototype` (fast-forward) | - |
| `prototype` | Integration of finished work | `main` | `main`, by daily fast-forward |
| `feature/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>` | One focused change | `prototype` | `prototype` |
| `release/<X.Y.Z>` | Optional stabilization while `prototype` moves on | `prototype` | `main`, then `prototype` |
| `hotfix/<topic>` | Urgent correction of a released version | `main` | `main`, then `prototype` |

`main` and `prototype` are permanent. Delete all other branches after merging.
Do not push directly to `main`, and never force-push `main` or `prototype`.
Only the daily promotion moves `main` (apart from hotfix and release pull
requests).

## Everyday changes

```bash
git fetch origin
git switch -c feature/<topic> origin/prototype
# commit, then:
git push -u origin feature/<topic>
```

Open a pull request against `prototype`. Merge it when the checks pass and a
maintainer has reviewed it. Prefer squash merges here. Keep branches short-lived
and update them from `prototype` often.

## Daily promotion

Once a day the `Daily promotion` workflow (a thin caller of the hub's reusable
`promote` workflow) fast-forwards `main` to the newest commit on `prototype`
whose CI checks have all passed. It does not build or test anything itself: it
reuses the results CI already reported for that commit on `prototype`, so it
costs seconds of runner time. If no commit is green, `main` stays where it is.
If `main` has commits that `prototype` lacks, the run fails and changes nothing.

Promotion is not a release. It never changes a version, creates a tag or
publishes a package, and a commit on `main` is not a published version.
Run the workflow by hand (`workflow_dispatch`, dry run by default) to see what
it would promote, or to promote before a release without waiting a day.

## Releases

Releases are deliberate and rare; a merge or a promotion never triggers one.

1. On a branch from `prototype`, set the version and update the changelog, if
   the repository has one. Merge it into `prototype` as usual.
2. Wait for the daily promotion, or run it by hand, until `main` contains that
   commit. For stabilization while `prototype` moves on, use `release/<X.Y.Z>`
   and a pull request against `main` with a **merge commit** instead.
3. Tag the promoted commit on `main` as `v<X.Y.Z>`. If CI fixes followed the
   release commit, tag the green commit `main` points to, not the release
   commit itself. The tag must match the package version. Never move or
   reuse a published tag.
4. The tag (or the GitHub release for it) starts the repository's publish
   workflow, if it has one, following its release instructions (the hub
   publishes a GitHub release and Zenodo archive instead of a wheel). Nothing
   else publishes.
5. After any pull request merged into `main` (a `release/<X.Y.Z>` branch, a
   hotfix, or a Dependabot security update): merge `main` back into
   `prototype` right away with a **merge commit** (not squash, which would
   not make the `main` commit an ancestor of `prototype`), so the next
   promotion can fast-forward. Until then it stops with an error, because
   `main` has a commit `prototype` lacks.

Release dependencies before the packages that use them. Consumers pin published
versions or tags, not `main`.

## Hotfixes

Branch from `main`, raise the patch version, and open a pull request against
`main`. Release it as above, then merge `main` back into `prototype` right away
(step 5). Dependabot security pull requests against `main` need the same
merge-back.

## Enforcement

The `Branch policy` workflow (a thin caller of the hub's reusable
`branch-policy` workflow) rejects pull requests to `main` unless they come
from `prototype`, `release/*` or `hotfix/*` in this repository. Dependabot
branches are also accepted, because security updates target the default branch.

The workflow cannot block direct pushes. Maintainers must also protect `main`
and `prototype` in the GitHub repository settings: require a pull request and
passing checks, and disallow force pushes and deletion. On `main`, allow only
the promotion GitHub App to bypass the pull request rule.
