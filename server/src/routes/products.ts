import { Router } from "express";
import {
  createProductHandler,
  deleteProductHandler,
  getProductsHandler,
  syncProductsHandler,
  updateProductHandler
} from "../controllers/product.controller";

const productRouter = Router();

productRouter.get("/", getProductsHandler);
productRouter.post("/", createProductHandler);
productRouter.post("/sync", syncProductsHandler);
productRouter.put("/:id", updateProductHandler);
productRouter.delete("/:id", deleteProductHandler);

export default productRouter;
