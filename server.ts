// Local development server for راصد.
// In production the same API routes run as Vercel serverless functions (see /api).
import express from "express";
import { createServer as createHttpServer } from "http";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import {
  handleGenerateInsights,
  handleProcessText,
  healthPayload,
} from "./server/rased-core";

dotenv.config();

process.on("uncaughtException", (err) => {
  console.error("[Server Guard] Uncaught exception:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Server Guard] Unhandled rejection:", reason);
});

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json({ limit: "5mb" }));

app.get("/api/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(healthPayload());
});

app.post("/api/process-text", async (req, res) => {
  const result = await handleProcessText(req.body);
  res.status(result.status).json(result.json);
});

app.post("/api/generate-insights", async (req, res) => {
  const result = await handleGenerateInsights(req.body);
  res.status(result.status).json(result.json);
});

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Express error caught:", err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({
    error: err?.message || "حدث خطأ غير متوقع في الخادم.",
  });
});

async function startServer() {
  const httpServer = createHttpServer(app);

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === "sw.js" ||
            base === "registerSW.js" ||
            base === "index.html" ||
            base === "manifest.webmanifest"
          ) {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`);
  });
}

startServer();
