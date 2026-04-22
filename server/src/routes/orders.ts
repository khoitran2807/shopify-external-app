import { Router } from "express";
import { createDraftOrderHandler, getOrdersHandler, syncOrdersHandler } from "../controllers/order.controller";

const orderRouter = Router();

orderRouter.get("/", getOrdersHandler);
orderRouter.post("/sync", syncOrdersHandler);
orderRouter.post("/", createDraftOrderHandler);

export default orderRouter;

