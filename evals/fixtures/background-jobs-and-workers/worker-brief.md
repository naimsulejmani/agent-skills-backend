# Billing Worker & Cron Brief

Our billing service runs 4 replicas in Kubernetes.

Current implementation problems:
1. `POST /api/invoices` inserts the invoice in PostgreSQL, commits, and then fires `Task.Run(() => webhookClient.SendAsync(invoice))` in memory. During deploys, webhooks vanish silently.
2. A nightly cron timer runs in every pod at 02:00 UTC to generate recurring invoices; all 4 replicas run simultaneously and create duplicate invoices.
3. Failed jobs retry infinitely in a tight `while` loop with no backoff or dead-letter handling.
4. Pods exit immediately on `SIGTERM`, aborting active PDF exports mid-write.

Task: Redesign this workflow following backend worker and transactional outbox best practices.
