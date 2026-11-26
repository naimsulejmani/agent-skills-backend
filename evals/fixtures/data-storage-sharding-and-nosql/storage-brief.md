# Multi-Tenant SaaS & IoT Storage Brief

We are designing storage for a fleet-tracking platform:
1. Billing & fleet metadata: 50K tenants, strong transactional consistency required; 90% reads, 10% writes.
2. Vehicle GPS telemetry: 200K vehicles reporting every 5 seconds (~40K writes/sec), dashboards query 1-minute averages over the past year, raw points needed for 14 days.
3. Full-text search across vehicle notes and dispatch logs.

Current draft proposal:
- Use Elasticsearch as the primary database for both billing and search.
- Shard the billing database by `created_at` timestamp across 8 shards immediately.
- Send all `GET` queries blindly to async read replicas.
- Store all GPS telemetry forever in one unpartitioned PostgreSQL table and run nightly `DELETE WHERE ts < NOW() - INTERVAL '14 days'`.

Task: Critique every decision and design the proper storage, replication, partitioning/sharding, and time-series architecture.
