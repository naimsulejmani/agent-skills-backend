# Scale-Up Brief: Media Sharing & Ticketing Backend

Our startup currently runs a single API server + single PostgreSQL instance serving 5,000 DAU. Next quarter we expect growth to 500,000 DAU with 20 reads and 2 writes per user per day, plus 2 MB image uploads and periodic flash ticket drops (10x spike for 5 minutes).

Current issues:
- Sessions are stored in server memory with sticky load balancer cookies.
- 2 MB image uploads stream through the Node/Go API server before being copied to disk.
- Rate limiting uses an in-memory map per instance.
- Primary keys use random UUIDv4 and the team wants to immediately jump to 16 database shards across 3 active-active regions.

Task: Estimate capacity, pick the right scaling tier, design the LB/CDN/upload/rate-limit/ID architecture, and audit single points of failure.
