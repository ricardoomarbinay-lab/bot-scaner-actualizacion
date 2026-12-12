import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { config } from "./config.js";
import { guildState, saveState } from "./store.js";
import {
  PRIORIDADES,
  TICKET_TYPES,
  esStaff,
  obtenerTicket,
  republishTicketPanel,
} from "./tickets.js";

const COLOR = 0x5865f2;

function esAdmin(interaction) {
  const uid = interaction.user.id;
  if (config.ownerId && uid === config.ownerId) return true;
  if (interaction.guild?.ownerId === uid) return true;
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false;
}

const ticket = {
  data: new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Administración del sistema de tickets")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName("panel").setDescription("Republica el panel de tickets")
    )
    .addSubcommand((s) =>
      s.setName("stats").setDescription("Estadísticas de tickets")
    )
    .addSubcommand((s) =>
      s.setName("info").setDescription("Muestra la información del ticket actual")
    )
    .addSubcommand((s) =>
      s
        .setName("transcript")
        .setDescription("Elige el canal donde se guardan las transcripciones al cerrar")
        .addChannelOption((o) =>
          o
            .setName("canal")
            .setDescription("Canal de transcripciones (vacío = ver el actual)")
            .addChannelTypes(0, 5)
            .setRequired(false)
        )
    ),
  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    const sub = interaction.options.getSubcommand();

    if (!esAdmin(interaction) && !(sub === "info" && esStaff(interaction.member))) {
      return interaction.reply({
        content: "Solo el staff puede usar este comando.",
        ...eph,
      });
    }

    if (sub === "panel") {
      await republishTicketPanel(interaction.client);
      return interaction.reply({
        content: `✅ Panel de tickets republicado en <#${config.channels.ticketPanel}>.`,
        ...eph,
      });
    }

    if (sub === "info") {
      const t = obtenerTicket(interaction.channel);
      if (!t.ownerId) {
        return interaction.reply({
          content: "Este canal no es un ticket.",
          ...eph,
        });
      }
      const tipo = TICKET_TYPES[t.type] ?? TICKET_TYPES.otros;
      const prioridad = PRIORIDADES[t.priority] ?? PRIORIDADES.media;

      const embed = new EmbedBuilder()
        .setColor(prioridad.color)
        .setTitle(`${tipo.emoji} Ticket #${String(t.number).padStart(4, "0")} · ${tipo.label}`)
        .addFields(
          { name: "📌 Asunto", value: t.subject?.slice(0, 1000) || "—" },
          { name: "👤 Solicitante", value: `<@${t.ownerId}>`, inline: true },
          { name: "🛡️ Atendido por", value: t.claimedBy ? `<@${t.claimedBy}>` : "Sin reclamar", inline: true },
          { name: "🚦 Prioridad", value: prioridad.label, inline: true },
          { name: "📂 Categoría", value: tipo.label, inline: true },
          { name: "📅 Abierto", value: `<t:${Math.floor((t.createdAt ?? Date.now()) / 1000)}:R>`, inline: true },
          { name: "🔖 Estado", value: t.status === "open" ? "🟢 Abierto" : "🔴 Cerrado", inline: true }
        )
        .setTimestamp();

      if (t.details) embed.addFields({ name: "📝 Detalles", value: t.details.slice(0, 1024) });
      if (t.contact) embed.addFields({ name: "📇 Contacto", value: t.contact.slice(0, 1024) });
      if (t.users?.length) {
        embed.addFields({ name: "👥 Añadidos", value: t.users.map((id) => `<@${id}>`).join(" ") });
      }

      return interaction.reply({ embeds: [embed], ...eph });
    }

    if (sub === "transcript") {
      const canal = interaction.options.getChannel("canal");
      const actualId =
        guildState(interaction.guildId).ticketTranscriptChannelId ||
        process.env.TICKET_TRANSCRIPT_CHANNEL_ID;

      if (!canal) {
        return interaction.reply({
          content: actualId
            ? `📄 Las transcripciones se guardan en <#${actualId}>.\nSi ese canal ya no existe, elegí uno nuevo con \`/ticket transcript canal:#canal\`.`
            : "⚠️ No hay canal de transcripciones configurado. Se usa el canal de logs del staff.",
          ...eph,
        });
      }

      const permisos = canal.permissionsFor(interaction.guild.members.me);
      const faltan = [
        [PermissionFlagsBits.ViewChannel, "Ver canal"],
        [PermissionFlagsBits.SendMessages, "Enviar mensajes"],
        [PermissionFlagsBits.EmbedLinks, "Insertar enlaces"],
        [PermissionFlagsBits.AttachFiles, "Adjuntar archivos"],
      ]
        .filter(([f]) => !permisos?.has(f))
        .map(([, n]) => n);

      if (faltan.length) {
        return interaction.reply({
          content: `❌ Al bot le falta en ${canal}: **${faltan.join(", ")}**.`,
          ...eph,
        });
      }

      guildState(interaction.guildId).ticketTranscriptChannelId = canal.id;
      saveState();

      return interaction.reply({
        content:
          `✅ Las transcripciones de tickets cerrados se van a guardar en ${canal}.\n` +
          "También queda un resumen en el canal de logs del staff.",
        ...eph,
      });
    }

    // stats
    const g = guildState(interaction.guildId);
    const tickets = Object.values(g.tickets ?? {});
    const abiertos = tickets.filter(
      (t) => t.status === "open" && interaction.guild.channels.cache.has(t.channelId)
    );
    const stats = g.ticketStats ?? { opened: 0, closed: 0, byType: {} };

    const porTipo = Object.entries(TICKET_TYPES)
      .map(([key, tipo]) => {
        const abiertosTipo = abiertos.filter((t) => t.type === key).length;
        const historicos = stats.byType?.[key] ?? 0;
        return `${tipo.emoji} **${tipo.label}**: ${abiertosTipo} abiertos · ${historicos} históricos`;
      })
      .join("\n");

    const ultimos = tickets
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, 5)
      .map(
        (t) =>
          `#${String(t.number).padStart(4, "0")} · ${
            TICKET_TYPES[t.type]?.label ?? t.type
          } · <@${t.ownerId}> · ${t.status === "open" ? "🟢" : "🔴"} <t:${Math.floor(
            (t.createdAt ?? Date.now()) / 1000
          )}:R>`
      )
      .join("\n") || "Todavía no hay tickets.";

    const embed = new EmbedBuilder()
      .setColor(COLOR)
      .setTitle("📊 Estadísticas de tickets")
      .addFields(
        {
          name: "Estado actual",
          value:
            `🟢 Abiertos: **${abiertos.length}**\n` +
            `📨 Abiertos históricos: **${stats.opened ?? 0}**\n` +
            `🔒 Cerrados: **${stats.closed ?? 0}**`,
          inline: true,
        },
        {
          name: "Por categoría",
          value: porTipo,
        },
        {
          name: "Últimos tickets",
          value: ultimos,
        }
      )
      .setTimestamp();

    return interaction.reply({ embeds: [embed], ...eph });
  },
};

export const ticketCommands = [ticket];
