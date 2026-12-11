import { Router, Request, Response, NextFunction } from "express";
import { OrderRepository } from "./orderRepository";
import { requireAuth, AuthenticatedRequest } from "../auth/middleware";

export function orderRoutes(repo: OrderRepository): Router {
  const router = Router();

  router.get("/orders", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user } = req as AuthenticatedRequest;
      const orders = await repo.listForCustomer(user.customerId);
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  router.get("/orders/:id", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user } = req as AuthenticatedRequest;
      const order = await repo.findById(req.params.id);
      if (!order || order.customerId !== user.customerId) {
        res.status(404).json({ error: "order_not_found" });
        return;
      }
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post("/orders/:id/cancel", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user } = req as AuthenticatedRequest;
      const order = await repo.findById(req.params.id);
      if (!order || order.customerId !== user.customerId) {
        res.status(404).json({ error: "order_not_found" });
        return;
      }
      if (order.status !== "pending") {
        res.status(409).json({ error: "order_not_cancellable", status: order.status });
        return;
      }
      await repo.updateStatus(order.id, "cancelled");
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
