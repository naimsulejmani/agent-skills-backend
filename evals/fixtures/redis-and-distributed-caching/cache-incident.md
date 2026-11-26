# Redis Production Incident Brief

Our e-commerce backend uses a single shared Redis node for product caching, user sessions, and BullMQ queues (`maxmemory-policy allkeys-lru`):
- At midnight, a cron job pre-warms 500,000 product keys all with `EX 3600`. At 01:00 every night, PostgreSQL CPU spikes to 100%.
- Bots probing random non-existent `/api/products/{random-id}` hit PostgreSQL on every request.
- When a flash-sale item's cache entry expires, 4,000 concurrent requests run the same SQL query simultaneously.
- Admin cache invalidation runs `KEYS catalog:*` and stalls checkout for 3 seconds.
- A distributed lock uses `SET lock:payout 1 EX 10` and `DEL lock:payout` in `finally`; after a 12-second GC pause, two workers processed the same payout.

Task: Diagnose every failure mode and specify the hardened Redis architecture and code patterns.
