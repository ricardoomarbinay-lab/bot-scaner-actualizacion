import "dotenv/config";

const splitIds = (value, fallback) => {
  const ids = (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length ? ids : fallback;
};

export const config = {
  token: process.env.DISCORD_TOKEN ?? "",
  guildId: process.env.GUILD_ID ?? "1581173428768219277",
  ownerId: (process.env.OWNER_ID ?? "").replace(/[^0-9]/g, ""),

  security: {
    ocr: process.env.OCR_ENABLED !== "false",
    scanOnStart: process.env.SECURITY_SCAN_ON_START === "true",
    debug: process.env.SECURITY_DEBUG === "true",
  },

  channels: {
    welcome: process.env.WELCOME_CHANNEL_ID ?? "1581177905202073752",
    rules: "1581177847358160938",
    general: "1581177909198987264",
    downloads: "1581177874319282258",
    updates: "1581177855927259320",
    changelog: "1581177860285272084",
    status: "1581177868833263827",
    faq: "1581177899443294218",
    ticketPanel: process.env.TICKET_PANEL_CHANNEL_ID ?? "1581177896532189334",
    ticketCategory: process.env.TICKET_CATEGORY_ID ?? "1581177895223697438",
    staffLog: process.env.STAFF_LOG_CHANNEL_ID ?? "1581177953549557821",
  },

  roles: {
    member: process.env.MEMBER_ROLE_ID ?? "1581177840634826834",
    admin: process.env.ADMIN_ROLE_ID ?? "1581177833080889484",
    moderator: process.env.MODERATOR_ROLE_ID ?? "1581177835026915448",
    support: process.env.SUPPORT_ROLE_ID ?? "1581177837816385576",
    staff: splitIds(process.env.STAFF_ROLE_IDS, [
      "1581177833080889484", // 🛡️ Administrador
      "1581177835026915448", // 🔨 Moderador
      "1581177837816385576", // 🎫 Soporte
    ]),
  },

  scanner: {
    name: "NovaCentinel",
    version: process.env.SCANNER_VERSION ?? "1.0.0",
    downloadUrl: process.env.SCANNER_DOWNLOAD_URL ?? "",
    statusUrl: process.env.SCANNER_STATUS_URL ?? "",
    commands: [
      { name: "/escanear <id>", description: "Inicia un escaneo sobre un servidor o jugador." },
      { name: "/historial", description: "Muestra los últimos escaneos realizados." },
      { name: "/config", description: "Abre la configuración del escáner." },
      { name: "/estado", description: "Consulta el estado de la API desde Discord." },
    ],
  },
};

export const channelUrl = (id) =>
  `https://discord.com/channels/${config.guildId}/${id}`;
