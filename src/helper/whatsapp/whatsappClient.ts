import { Client, LocalAuth } from "whatsapp-web.js";
import QRCode from "qrcode";
import Whatsapp from "../../models/whatsapp.model";

const DEFAULT_COUNTRY_CODE = process.env.DEFAULT_COUNTRY_CODE ?? "91";
const RECONNECT_DELAY_MS = 5000;

let client: Client | null = null;
let qrCode: string | null = null;
let connectedNumber: string | null = null;
let isReady = false;
let isInitializing = false;
let lastError: string | null = null;
let closing: Promise<void> = Promise.resolve();
let retryTimer: NodeJS.Timeout | undefined;

const saveStatus = async (data: { number?: string; connected: boolean }) => {
  try {
    await Whatsapp.findOneAndUpdate({}, data, { upsert: true, new: true });
  } catch (error) {
    console.error("Could not save WhatsApp status:", error);
  }
};

// Forget the current client and close its browser
const closeClient = (logout = false) => {
  const old = client;
  client = null;
  isReady = false;
  isInitializing = false;
  qrCode = null;
  connectedNumber = null;

  if (old) {
    closing = (async () => {
      if (logout) await old.logout().catch(() => {});
      await old.destroy().catch(() => {});
    })();
  }

  return closing;
};

// Does not wait for the QR scan: the frontend polls the status
export const connectWhatsApp = () => {
  if (isReady) return { status: "connected", number: connectedNumber };
  if (isInitializing) return { status: "connecting" };

  clearTimeout(retryTimer);
  isInitializing = true;
  lastError = null;
  void startClient();

  return { status: "connecting" };
};

const startClient = async () => {
  await closing; // the old browser must be closed first

  // Cancelled, or another start already took over
  if (!isInitializing || client) return;

  const instance = new Client({
    authStrategy: new LocalAuth({ clientId: "main-sender" }),
    puppeteer: {
      headless: true,
      // Set this only if the server uses its own installed Chrome
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage", // small /dev/shm in Docker and VPS
        "--disable-gpu",
      ],
    },
  });
  client = instance;

  instance.on("qr", async (qr) => {
    try {
      const image = await QRCode.toDataURL(qr);
      if (client === instance && !isReady) qrCode = image;
    } catch (error) {
      console.error("Could not create QR image:", error);
    }
  });

  instance.on("authenticated", () => {
    qrCode = null;
  });

  instance.on("ready", async () => {
    if (client !== instance) return;

    isReady = true;
    isInitializing = false;
    qrCode = null;
    connectedNumber = instance.info.wid.user;

    await saveStatus({ number: connectedNumber, connected: true });
    console.log("WhatsApp connected:", connectedNumber);
  });

  instance.on("auth_failure", async (error) => {
    if (client !== instance) return;

    console.error("WhatsApp authentication failed:", error);
    lastError = `Authentication failed: ${error}`;
    void closeClient();
    await saveStatus({ connected: false });
  });

  instance.on("disconnected", async (reason) => {
    if (client !== instance) return;

    console.log("WhatsApp disconnected:", reason);
    void closeClient();

    if (String(reason) === "LOGOUT") {
      await saveStatus({ connected: false });
    } else {
      retryTimer = setTimeout(connectWhatsApp, RECONNECT_DELAY_MS);
    }
  });

  try {
    await instance.initialize();
  } catch (error) {
    if (client !== instance) return;

    console.error("WhatsApp failed to start:", error);
    lastError = error instanceof Error ? error.message : String(error);
    void closeClient();
  }
};

// Admin removes the number so another one can be scanned
export const disconnectWhatsApp = async () => {
  clearTimeout(retryTimer);
  await closeClient(true);
  await saveStatus({ connected: false });
};

// Call once on server start, after MongoDB connects
export const restoreWhatsApp = async () => {
  const saved = await Whatsapp.findOne();
  if (saved?.connected) connectWhatsApp();
};

export const getWhatsAppStatus = () => ({
  status: isReady
    ? "connected"
    : qrCode
      ? "qr"
      : isInitializing
        ? "connecting"
        : "disconnected",
  number: connectedNumber,
  qr: qrCode,
  error: lastError,
});

const normalizeNumber = (value: string) => {
  let digits = value.replace(/\D/g, "").replace(/^0+/, "");

  if (digits.length === 10) digits = `${DEFAULT_COUNTRY_CODE}${digits}`;

  if (!/^\d{10,15}$/.test(digits)) {
    throw new Error(`Invalid WhatsApp number: ${value}`);
  }

  return digits;
};

export const sendAutoMesageWhatsapp = async (
  customerNumber: string,
  message: string
) => {
  if (!client || !isReady) throw new Error("WhatsApp is not connected");
  if (!message?.trim()) throw new Error("Message is empty");

  const receiver = normalizeNumber(customerNumber);
  const numberId = await client.getNumberId(receiver);

  if (!numberId) throw new Error(`${receiver} is not registered on WhatsApp`);

  const result = await client.sendMessage(numberId._serialized, message);

  return {
    success: true,
    receiver,
    messageId: result?.id?._serialized ?? null,
  };
};

// Close Chrome on exit without logging out
const shutdown = async () => {
  clearTimeout(retryTimer);
  await closeClient();
  process.exit(0);
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);