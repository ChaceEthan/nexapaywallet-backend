// @ts-nocheck
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const cors = require("cors");
const express = require("express");
const helmet = require("helmet");
const http = require("http");

const { getDbStatus, startDbConnection } = require("./src/utils/db");
const { globalErrorHandler, notFoundHandler } = require("./src/middlewares/errorHandler");
const { initializeBinanceSocket } = require("./src/sockets/binanceSocket");
const horizonClient = require("./src/utils/horizonClient");

const authRoutes = require("./src/routes/auth");
const walletRoutes = require("./src/routes/wallet");
const kvRoutes = require("./src/routes/kv");
const marketRoutes = require("./src/routes/market");
const transactionRoutes = require("./src/routes/transaction");
const qrRoutes = require("./src/routes/qr");
const userRoutes = require("./src/routes/user");

const app = express();

app.set("trust proxy", 1);
app.use(helmet());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

const configuredOrigins = [
  process.env.CORS_ORIGINS,
  process.env.CORS_ORIGIN,
  "https://nexapay-wallet-z45m.vercel.app",
  "http://localhost:3000",
  "http://localhost:5173",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:5173"
];

const allowedOrigins = configuredOrigins
  .filter(Boolean)
  .join(",")
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);
const allowAnyOrigin = allowedOrigins.includes("*");

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);

    const isAllowedOrigin = allowedOrigins.includes(origin);
    const isLocalDevOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

    if (allowAnyOrigin || isAllowedOrigin || isLocalDevOrigin) return callback(null, true);
    return callback(null, false);
  },
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "Accept", "Origin", "X-Requested-With"],
  credentials: true
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

app.use("/api", authRoutes);
app.use("/api", walletRoutes);
app.use("/api", kvRoutes);
app.use("/api", marketRoutes);
app.use("/api", transactionRoutes);
app.use("/api", qrRoutes);
app.use("/api", userRoutes);

async function sendHealth(req, res) {
  let horizon;
  try {
    horizon = await horizonClient.getHealthStatus();
  } catch (error) {
    console.error("Health endpoint error:", error);
    horizon = {
      success: false,
      online: false,
      mode: "error",
      error: error.message || "Internal server error"
    };
  }

  return res.status(200).json({
    success: true,
    status: "ok",
    uptime: process.uptime(),
    database: getDbStatus(),
    horizon,
    timestamp: new Date().toISOString()
  });
}

app.get("/health", sendHealth);
app.get("/api/health", sendHealth);
app.get("/api/health/horizon", async (req, res) => {
  try {
    const horizon = await horizonClient.getHealthStatus({
      network: req.query.network
    });
    return res.status(200).json(horizon);
  } catch (error) {
    console.error("GET /api/health/horizon error:", error);
    return res.status(200).json({
      success: true,
      online: false,
      mode: "error",
      error: error.message || "Health check failed"
    });
  }
});

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "NexaPay Backend Running",
    health: "/health"
  });
});

app.use(notFoundHandler);
app.use(globalErrorHandler);

const PORT = process.env.PORT || 10000;
const server = http.createServer(app);
let binanceSocket = null;

function startKeepAlive() {
  const url = process.env.KEEP_ALIVE_URL?.trim();
  const intervalMs = Math.max(Number(process.env.KEEP_ALIVE_INTERVAL_MS || 10 * 60 * 1000), 60 * 1000);
  if (!url || typeof fetch !== "function") return;
  setInterval(async () => {
    try {
      await fetch(url);
    } catch (e) {}
  }, intervalMs);
}

startDbConnection()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      try {
        binanceSocket = initializeBinanceSocket(server);
      } catch (e) {
        console.error("Failed to initialize Binance socket:", e);
      }
      startKeepAlive();
    });
  })
  .catch((err) => {
    console.error("Failed to start DB connection:", err);
    process.exit(1);
  });
