# Hub Remote Access

This guide defines how authorized laptops inside the LuxNix VPN use the
central hub's browser UI, and how any lx-annotate client switches to another
machine in remote mode.

## Scope And Threat Model

- Authorized users may upload raw videos and PDF reports directly through the
  browser for local hub processing and subsequent annotation. Browser and API
  access uses TLS plus the Keycloak session; client certificates are not
  required for browser traffic. Raw intake stays inside protected hub storage.
- Node-to-node hub transfer is unchanged: it still requires mTLS, envelope
  encryption and the `NetworkNode` request authentication described in
  [hub-export-workflow.md](hub-export-workflow.md).
- Outbound hub transfers remain limited to eligible anonymized processed media
  by endoreg-db. Browser intake does not grant transfer eligibility or approval.
  Remote mode does not
  proxy, mirror or forward API requests between machines.

## Who May Use The Hub

Access requires all of the following:

1. The laptop is connected to the LuxNix VPN. When
   `remoteAccess.restrictToVpn.enable` is set, nginx serves the lx-annotate
   virtual host only to `allowedClientCidrs` and denies every other address.
2. The user signs in through the hub's Keycloak client.
3. The user holds the role required by each endpoint. Viewing hub data,
   starting training (`/model-training`, dispatched to the hub's own Celery
   training queue) and creating studies (`/studies`) keep their existing
   permission checks; remote access adds no new privilege.

## Remote Mode

`LX_ANNOTATE_REMOTE_MACHINES` is a host-owned JSON list rendered by LuxNix:

```json
[
  {
    "key": "gs-02",
    "display_name": "gs-02 central hub",
    "base_url": "https://gs-02.intern",
    "deployment_role": "central_hub"
  }
]
```

- `key` matches `^[a-z0-9][a-z0-9-]{0,31}$`; keys and origins are unique.
- `base_url` must be a bare `https://` origin without path, credentials, query
  or fragment.
- `deployment_role` is one of `standalone`, `site_node`, `local_study_server`
  or `central_hub`.
- A malformed value stops Django at startup. An empty value hides the selector.

`GET /endoreg-api/runtime/remote-machines/` (authenticated) returns the local
deployment role and the configured list. The navbar selector marks the current
origin and, on **Wechseln**, performs a full browser navigation to the selected
origin. The target serves its own SPA and Keycloak login, so no cross-origin
cookies, CORS credentials or additional CSRF trusted origins are needed.

## LuxNix Configuration

```nix
services.luxnix.lxAnnotateLocal.remoteAccess = {
  machines = [
    {
      key = "gs-02";
      displayName = "gs-02 central hub";
      baseUrl = "https://gs-02.intern";
      deploymentRole = "central_hub";
    }
  ];
  restrictToVpn = {
    enable = true;
    allowedClientCidrs = [ "172.16.255.0/24" ];
  };
};
```

- `restrictToVpn.enable` without CIDRs fails evaluation.
- Hub transfer locations set `allow all;` after their mTLS check, so
  same-cluster site nodes that reach the hub over local addresses keep
  transferring.
- The host firewall is not changed by this option. Confirm that 443 is reachable
  on the VPN interface of each target host.
- Each target host's Keycloak client must list its own origin as a redirect URI.

Enabling these options on a host is a fleet deployment change governed by
`feature-tracking/DeploymentSourceHygiene.yml`.

## Browser Intake

Open **Anonymisierung → Übersicht**, enter the source center's `center_key`,
and select videos (MP4, M4V, AVI, MOV, QT, WMV) or PDF reports. Each file may
contain up to 1 GiB. Multiple files are submitted sequentially through the
existing authenticated upload API. The server checks center membership, file
type and size; knowing a center key does not grant access.

“Angenommen” means the server accepted the import job, not that processing or
manual anonymization validation finished. Follow the job in the overview.
Failed submissions remain selected for retry; accepted submissions are removed
from the retry queue. A lost response can leave a server-side job running, so
check the overview before retrying. Video annotation and reporting continue
through their existing user-scoped editors and validation workflow.

The hub must have working import workers, protected temporary upload storage,
and sufficient capacity. Verify two distinct authorized user sessions, upload,
processing, playback and annotation save/reload on the deployed release before
claiming multi-user acceptance.

## Excel Tables and Finding Extraction

Use **Registerstudien → Studientabelle importieren** for `.xlsx`, `.xls`, or
CSV files. Select or save a cohort, select the source center and a saved YAML
column mapping, then choose **Tabelle prüfen** followed by **In Kohorte
importieren**. Validation does not commit imported records. Changing the
cohort, mapping, center or file requires validation again. The mapping must
provide the required patient and examination identities; Excel files do not
go through the video/PDF upload endpoint.

After report import, **Anonymisierung → Validierung → Erkannte Befunde prüfen**
shows extraction suggestions. Link the report to an examination before
confirming a finding. For cohort-specific rules, save the study and its
text-extraction rules, then choose **Berichte nach Studienkriterien auswerten →
Berichte auswerten** in Registerstudien. Review and explicitly confirm the
suggestions. Anonymization approval and finding confirmation are separate.

Extraction requires the configured terminology package/version and its rules
to be installed; study extraction also needs its spaCy model. Missing rules
do not imply absence of findings. These workflows retain their existing
user/center scope and server-side transfer eligibility checks.
