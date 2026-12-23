# Asset service

Serves owner-scoped asset URLs, `/i/<sha256>.<ext>?o=<owner>[&w=&q=&f=]`, on `site-assets`
and `img` hosts. Media CDN sends these requests through mini-cache to this server.
It checks the project or CMS grant in `asset_membership`, then streams the object
from the private bucket. For `w`, `q` or `f` it sends the object key to img-optimizer's
internal route, which reads the object and returns the transformed image.

| Case                               | Response | Cache-Control         |
| ---------------------------------- | -------- | --------------------- |
| Malformed URL or query             | 404      | `no-store`            |
| No grant for this owner and object | 404      | `no-store`            |
| Owner deleted or org blocked       | 403      | `s-maxage` of 5 min   |
| Object above 100 MiB               | 413      | `no-store`            |
| Database or storage failure        | 503      | `no-store`            |
| Granted                            | 200      | `s-maxage` of one day |

Missing or revoked grants return 404 even for blocked owners. Mini-cache keys on
`o,w,q,f` and forwards only those parameters. Duplicate values return 404.

Set `team.assets_blocked_at` to block its assets and clear it to restore access, and use the
private `team.admin_note` to mark the reason. Changes take effect on a cache miss.
For immediate origin revalidation, evict mini-cache entries before purging the
`asset-owner-p-<projectId>` or `asset-owner-cms-<databaseId>` CDN tag.

Responses send `X-Content-Type-Options: nosniff`. HTML, XML and SVG get
`Content-Security-Policy: sandbox`.

## Setup

- Apply `private-site-assets` and run the WAB migrations.
- Cloud Armor and Media CDN share `cdn_secret` in the encrypted `media-cdn/secrets.yaml`.
  Apply Armor before exposing the origin. It requires `x-plasmic-cdn-secret`.
- Deploy img-optimizer, assets and mini-cache, then the load balancer and Media CDN.
- To rotate the secret, move the old value to `cdn_secret_previous`, apply
  Cloud Armor, then Media CDN, then remove `cdn_secret_previous` and reapply Armor.

## Local development

Set `SITE_ASSETS_BUCKET2` on both services. Start WAB with `PM2_WITH_ASSETS=1`
and `IMG_OPTIMIZER_INTERNAL_ORIGIN=http://localhost:3012`. Assets listens on port 3011.
