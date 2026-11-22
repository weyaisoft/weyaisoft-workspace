import { Pool } from "pg";

export type OrderStatus = "pending" | "paid" | "shipped" | "cancelled" | "refunded";

export interface Order {
  id: string;
  customerId: string;
  status: OrderStatus;
  totalCents: number;
  currency: string;
  createdAt: Date;
}

interface OrderRow {
  id: string;
  customer_id: string;
  status: OrderStatus;
  total_cents: string;
  currency: string;
  created_at: Date;
}

function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    customerId: row.customer_id,
    status: row.status,
    totalCents: Number(row.total_cents),
    currency: row.currency,
    createdAt: row.created_at,
  };
}

export class OrderRepository {
  constructor(private readonly pool: Pool) {}

  async findById(id: string): Promise<Order | null> {
    const result = await this.pool.query<OrderRow>(
      "SELECT id, customer_id, status, total_cents, currency, created_at FROM orders WHERE id = $1",
      [id],
    );
    return result.rows.length > 0 ? toOrder(result.rows[0]) : null;
  }

  async listForCustomer(customerId: string): Promise<Order[]> {
    const result = await this.pool.query<OrderRow>(
      `SELECT id, customer_id, status, total_cents, currency, created_at
         FROM orders
        WHERE customer_id = $1
        ORDER BY created_at DESC`,
      [customerId],
    );
    return result.rows.map(toOrder);
  }

  async updateStatus(id: string, status: OrderStatus): Promise<boolean> {
    const result = await this.pool.query(
      "UPDATE orders SET status = $1, updated_at = now() WHERE id = $2",
      [status, id],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
