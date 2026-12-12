import http from "node:http";
import {
  ActivityType,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
} from "discord.js";
import { config } from "./config.js";
import { commands } from "./commands.js";
import {
  ensureTicketPanel,
  handleTicketButton,
  handleTicketModal,
  handleTicketPrioritySelect,
  handleTicketSelect,
  handleTicketUserSelect,
} from "./tickets.js";
import { onMemberAdd } from "./welcome.js";
import { initLogs } from "./logs.js";
import { initAntihack } from "./security/antihack.js";
import { initAntiDox } from "./security/antidox.js";
import { initSuggestions } from "./suggestions.js";

if (!config.token) {
  console.error(
    "❌ Falta DISCORD_TOKEN.\n" +
      "   Local: creá un archivo .env con DISCORD_TOKEN=tu_token\n" +
      "   Railway/Render: agregalo en las variables de entorno."
  );
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.GuildMember,
    Partials.User,
  ],
});

initLogs(client);
initAntihack(client);
initAntiDox(client);
initSuggestions(client);

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ Conectado como ${c.user.tag} (${c.user.id})`);
  console.log(
    `👑 Owner configurado: ${config.ownerId || "(no definido, manda el dueño del servidor)"}`
  );

  try {
    await c.application.commands.set(
      commands.map((cmd) => cmd.data.toJSON()),
      config.guildId
    );
    console.log(
      `✅ ${commands.length} comandos registrados en el servidor ${config.guildId}`
    );
  } catch (e) {
    console.error("❌ No se pudieron registrar los comandos:", e.message);
  }

  await ensureTicketPanel(c).catch((e) =>
    console.error("❌ Error publicando el panel de tickets:", e.message)
  );

  c.user.setPresence({
    status: "online",
    activities: [
      { name: "🛰️ NovaCentinel | /ayuda", type: ActivityType.Watching },
    ],
  });

  console.log("🟢 Bot listo.");
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = commands.find(
        (cmd) => cmd.data.name === interaction.commandName
      );
      if (command) await command.execute(interaction);
      return;
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === "ticket:new") {
        await handleTicketSelect(interaction);
      } else if (interaction.customId === "ticket:priority-set") {
        await handleTicketPrioritySelect(interaction);
      }
      return;
    }

    if (interaction.isUserSelectMenu()) {
      if (interaction.customId === "ticket:add-user-set") {
        await handleTicketUserSelect(interaction);
      }
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith("ticket:create:")) {
        await handleTicketModal(interaction);
      }
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("ticket:")) {
      await handleTicketButton(interaction);
    }
  } catch (e) {
    console.error(
      `❌ Error en ${interaction.commandName ?? interaction.customId}:`,
      e
    );

    if (!interaction.isRepliable()) return;

    const payload = {
      content: "❌ Ocurrió un error al ejecutar la acción.",
      flags: MessageFlags.Ephemeral,
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(payload).catch(() => {});
    } else {
      await interaction.reply(payload).catch(() => {});
    }
  }
});

client.on(Events.GuildMemberAdd, (member) => {
  onMemberAdd(member).catch((e) =>
    console.error("❌ Error en la bienvenida:", e)
  );
});

client.on(Events.Error, (e) => console.error("❌ Error del cliente:", e));

process.on("unhandledRejection", (e) => console.error("Unhandled rejection:", e));
process.on("uncaughtException", (e) => console.error("Uncaught exception:", e));

/* Health check opcional para Render / uptime monitors */
if (process.env.PORT) {
  const port = Number(process.env.PORT);
  http
    .createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("NovaCentinel bot online");
    })
    .listen(port, () => console.log(`🌐 Health check en http://localhost:${port}`));
}

client.login(config.token).catch((e) => {
  console.error("❌ No se pudo iniciar sesión:", e.message);
  if (/disallowed intents/i.test(e.message)) {
    console.error(
      "   Activá 'Server Members Intent' y 'Message Content Intent' en el Developer Portal → Bot."
    );
  }
  process.exit(1);
});
