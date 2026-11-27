---
description: Run a backend system design and scaling review via the system-architect persona
disable-model-invocation: true
---

Use the `system-design-and-scaling`, `redis-and-distributed-caching`, and `data-storage-sharding-and-nosql` skills as needed via the `agent-skills-backend:system-architect` custom agent persona.

`/design` helps you plan scalable backend architectures **before** writing code — covering capacity math, load balancers, CDN, Redis caching defenses, SQL/NoSQL/Time-Series storage selection, partitioning, sharding, messaging, and single-point-of-failure audits.

## Inputs to Pass

Delegate to the `agent-skills-backend:system-architect` agent and pass it explicitly:
- The feature/system brief, spec (`SPEC.md`), or architecture proposal under review
- Target scale assumptions (DAU, read/write ratio, payload sizes, peak spikes, SLA/latency targets) if known
- Current backend stack (C#/.NET, Java/Spring, Go, Node.js/TypeScript/JavaScript) and existing infrastructure

## Output

Return the full **System Design & Scaling Review** report (capacity estimates, recommended scaling tier & ASCII topology, component decisions across LB/CDN/Redis/Storage/Messaging, SPOF & risk table, and explicit next-tier upgrade triggers). Offer to record major trade-offs as an ADR using `documentation-and-adrs`.
