import "dotenv/config";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { initDatabase } from "./db/sqlite";
import authRouter from "./routes/auth";
import orderRouter from "./routes/orders";
import productRouter from "./routes/products";
import webhookRouter from "./routes/webhooks";

const app = express();
const port = Number(process.env.PORT ?? 3001);

app.use(cors());
app.use("/api/webhooks", express.raw({ type: "application/json" }), webhookRouter);
app.use(express.json({ limit: "10mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/api/auth", authRouter);
app.use("/api/products", productRouter);
app.use("/api/orders", orderRouter);

app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(error);
  res.status(500).json({ error: "Internal server error." });
});

async function bootstrap(): Promise<void> {
  await initDatabase();
  app.listen(port, () => {
    console.log(`Server started on http://localhost:${port}`);
  });
}

bootstrap().catch((error) => {
  console.error("Unable to start server:", error);
  process.exit(1);
});
