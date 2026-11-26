---
description: Run a backend system design and scaling review via the system-architect persona
disable-model-invocation: true
---

Invoke the `agent-skills-backend:system-design-and-scaling`, `agent-skills-backend:redis-and-distributed-caching`, and `agent-skills-backend:data-storage-sharding-and-nosql` skills as needed via the `system-architect` persona.

`/design` helps you plan scalable backend architectures **before** writing code — covering capacity math, load balancers, CDN, Redis caching defenses, SQL/NoSQL/Time-Series storage selection, partitioning, sharding, messaging, and single-point-of-failure audits.

## Inputs to Pass

Spawn the `system-architect` subagent and pass it explicitly:
- The feature/system brief, spec (`SPEC.md`), or architecture proposal under review
- Target scale assumptions (DAU, read/write ratio, payload sizes, peak spikes, SLA/latency targets) if known
- Current backend stack (C#/.NET, Java/Spring, Go, Node.js/TypeScript/JavaScript) and existing infrastructure

## Output

Return the full **System Design & Scaling Review** report (capacity estimates, recommended scaling tier & ASCII topology, component decisions across LB/CDN/Redis/Storage/Messaging, SPOF & risk table, and explicit next-tier upgrade triggers). Offer to record major trade-offs as an ADR using `documentation-and-adrs`.
