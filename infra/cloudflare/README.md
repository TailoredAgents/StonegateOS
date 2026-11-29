# Retired Cloudflare migration

StonegateOS application hosting returned to Render on November 28, 2026.
These files are historical migration and recovery evidence. Do not deploy these
Workers, Containers, tunnels, or database trials. Active application deployment
is defined in `render.yaml`; website compatibility assets are in `infra/render`.

Cloudflare DNS and the pre-existing `stonegate` and `stonegate-appointment-media`
R2 buckets remain application dependencies. They are not migration resources.
