# Checkout Microservices Architecture Brief

We are splitting checkout into three services: `orders-service`, `payments-service`, and `inventory-service`.

Current draft proposal from the team:
- `inventory-service` reads directly from `orders-service`'s `orders` table to see pending orders.
- After `orders-service` saves an order to PostgreSQL, it immediately calls `kafkaProducer.send(...)` in the HTTP handler.
- Consumers run with Kafka `enable.auto.commit=true` so offsets advance automatically.
- If `inventory-service` runs out of stock after `payments-service` captured funds, the operator manually refunds the customer.
- `orders-service` calls `payments-service` with no timeout and retries up to 10 times immediately on any 5xx or 4xx error.

Task: Design a production-ready event-driven microservices architecture addressing every flaw in this draft.
