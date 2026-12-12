// Sistema de sugerencias: cualquier mensaje en el canal configurado se convierte
// en una tarjeta del bot con votación ✅ / ❌, y el mensaje original se borra.
import {
  AttachmentBuilder,
  EmbedBuilder,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { guildState, saveState } from "./store.js";
import { silenciarBorrados } from "./logs.js";
import { LINK, detectDox, motivoDeTexto } from "./security/patterns.js";

const COLOR = 0x3498db;
const MAX_FILES = 3;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const UP = process.env.SUGGESTION_UP_EMOJI || "✅";
const DOWN = process.env.SUGGESTION_DOWN_EMOJI || "❌";

const pad = (n) => String(n ?? 0).padStart(4, "0");

function tabla(guildId) {
  const g = guildState(guildId);
  g.suggestions ??= {};
  g.suggestionCounter ??= 0;
  g.suggestionStats ??= { created: 0 };
  g.suggestionStats.created ??= 0;
  return g;
}

export async function canalSugerencias(guild) {
  const g = guildState(guild.id);
  const id = g.suggestionChannelId || process.env.SUGGESTION_CHANNEL_ID;

  if (id) {
    const ch =
      guild.channels.cache.get(id) ??
      (await guild.channels.fetch(id).catch(() => null));
    if (ch?.isTextBased()) return ch;
  }

  const ch = guild.channels.cache.find(
    (c) =>
      c.isTextBased() &&
      (c.name.includes("ꜱᴜɢᴇʀᴇɴᴄɪᴀꜱ") || c.name.includes("sugerencias"))
  );
  if (ch) {
    g.suggestionChannelId = ch.id;
    saveState();
    return ch;
  }
  return null;
}

async function prepararAdjuntos(adjuntos) {
  const files = [];
  const links = [];
  let total = 0;
  let imageFile = null;
  let imageUrl = null;

  for (const [i, a] of adjuntos.entries()) {
    const name =
      `${i}-${(a.name ?? "archivo").replace(/[^\w.-]/g, "_")}`.slice(-90);
    if (
      i >= MAX_FILES ||
      !a.size ||
      a.size > MAX_FILE_BYTES ||
      total + a.size > MAX_TOTAL_BYTES
    ) {
      links.push(a.url);
      if (!imageUrl && a.contentType?.startsWith("image/")) imageUrl = a.url;
      continue;
    }
    try {
      const res = await fetch(a.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      total += buf.length;
      files.push(new AttachmentBuilder(buf, { name }));
      if (!imageFile && a.contentType?.startsWith("image/")) imageFile = name;
    } catch {
      links.push(a.url);
      if (!imageUrl && a.contentType?.startsWith("image/")) imageUrl = a.url;
    }
  }

  return { files, links, imageFile, imageUrl };
}

async function procesar(message) {
  if (!message.guild || !message.author || message.author.bot || message.system) return;

  const canal = await canalSugerencias(message.guild);
  if (!canal || message.channelId !== canal.id) return;

  const texto = message.content?.trim() ?? "";
  const adjuntos = [...message.attachments.values()];
  if (!texto && !adjuntos.length) return;

  // Si es dox o estafa, no se replica: lo maneja la seguridad.
  if (detectDox(texto)) return;
  if (
    motivoDeTexto(
      texto,
      LINK.test(texto),
      adjuntos.some((a) => a.contentType?.startsWith("image/"))
    )
  ) {
    return;
  }

  const g = tabla(message.guild.id);
  const number = g.suggestionCounter + 1;
  g.suggestionCounter = number;

  const { files, links, imageFile, imageUrl } = await prepararAdjuntos(adjuntos);

  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setAuthor({
      name: message.author.tag,
      iconURL: message.author.displayAvatarURL({ size: 128 }),
    })
    .setTitle(`💡 Sugerencia #${pad(number)}`)
    .setDescription(texto ? texto.slice(0, 4000) : "*(sugerencia con adjuntos)*")
    .addFields(
      { name: "👤 Autor", value: `<@${message.author.id}>`, inline: true },
      {
        name: "📅 Publicada",
        value: `<t:${Math.floor(Date.now() / 1000)}:R>`,
        inline: true,
      },
      {
        name: "🗳️ Votación",
        value: `${UP} a favor · ${DOWN} en contra`,
        inline: true,
      }
    )
    .setFooter({ text: "Votá con ✅ o ❌ · Una sugerencia por mensaje" })
    .setTimestamp();

  if (links.length) {
    embed.addFields({
      name: "📎 Adjuntos",
      value: links.join("\n").slice(0, 1000),
    });
  }

  if (imageFile) embed.setImage(`attachment://${imageFile}`);
  else if (imageUrl) embed.setImage(imageUrl);

  const enviado = await canal.send({
    embeds: [embed],
    files: files.length ? files : undefined,
    allowedMentions: { parse: [] },
  });

  await enviado.react(UP).catch(() => enviado.react("✅").catch(() => {}));
  await enviado.react(DOWN).catch(() => enviado.react("❌").catch(() => {}));

  silenciarBorrados([message.id]);
  const borrado = await message.delete().then(
    () => true,
    () => false
  );
  if (!borrado) {
    await canal
      .send({
        content: `⚠️ No pude borrar el mensaje original de <@${message.author.id}>.`,
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
  }

  g.suggestions[enviado.id] = {
    number,
    authorId: message.author.id,
    content: texto.slice(0, 1000),
    createdAt: Date.now(),
    channelId: canal.id,
  };
  g.suggestionStats.created++;
  if (Object.keys(g.suggestions).length > 500) {
    const viejos = Object.entries(g.suggestions).sort(
      (a, b) => a[1].createdAt - b[1].createdAt
    );
    for (const [key] of viejos.slice(0, 100)) delete g.suggestions[key];
  }
  saveState();
}

export function initSuggestions(client) {
  client.on(Events.MessageCreate, (m) => {
    procesar(m).catch((e) => console.error("Error en sugerencias:", e));
  });
  console.log("💡 Sistema de sugerencias iniciado.");
}

export const suggestionCommand = {
  data: new SlashCommandBuilder()
    .setName("sugerencias")
    .setDescription("Configura el canal de sugerencias y la votación automática")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("canal")
        .setDescription("Elige el canal donde los mensajes se convierten en sugerencias")
        .addChannelOption((o) =>
          o
            .setName("canal")
            .setDescription("Canal de sugerencias (vacío = ver el actual)")
            .addChannelTypes(0, 5)
            .setRequired(false)
        )
    )
    .addSubcommand((s) =>
      s.setName("stats").setDescription("Muestra cuántas sugerencias se publicaron")
    ),
  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    const sub = interaction.options.getSubcommand();
    const g = guildState(interaction.guildId);

    if (sub === "canal") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return interaction.reply({
          content: "Necesitás el permiso **Gestionar servidor**.",
          ...eph,
        });
      }

      const canal = interaction.options.getChannel("canal");
      const actual = await canalSugerencias(interaction.guild);

      if (!canal) {
        return interaction.reply({
          content: actual
            ? `💡 Canal de sugerencias actual: ${actual}`
            : "⚠️ No hay canal de sugerencias configurado.",
          ...eph,
        });
      }

      const permisos = canal.permissionsFor(interaction.guild.members.me);
      const faltan = [
        [PermissionFlagsBits.ViewChannel, "Ver canal"],
        [PermissionFlagsBits.SendMessages, "Enviar mensajes"],
        [PermissionFlagsBits.ManageMessages, "Gestionar mensajes (para borrar el original)"],
        [PermissionFlagsBits.EmbedLinks, "Insertar enlaces"],
        [PermissionFlagsBits.AddReactions, "Añadir reacciones"],
      ]
        .filter(([f]) => !permisos?.has(f))
        .map(([, n]) => n);

      if (faltan.length) {
        return interaction.reply({
          content: `❌ Al bot le falta en ${canal}: **${faltan.join(", ")}**.`,
          ...eph,
        });
      }

      g.suggestionChannelId = canal.id;
      saveState();

      return interaction.reply({
        content:
          `✅ Canal de sugerencias: ${canal}.\n` +
          "Cada mensaje que escriba un usuario se va a convertir en una tarjeta con votación ✅ / ❌, y su mensaje original se borra.\n" +
          "⚠️ No uses este canal para conversar: todo mensaje se convierte en sugerencia.",
        ...eph,
      });
    }

    const stats = tabla(interaction.guildId);
    const actual = await canalSugerencias(interaction.guild);
    const ultimas = Object.values(stats.suggestions)
      .sort((a, b) => b.number - a.number)
      .slice(0, 5)
      .map(
        (s) =>
          `#${pad(s.number)} · <@${s.authorId}> · <t:${Math.floor(
            s.createdAt / 1000
          )}:R>`
      )
      .join("\n");

    return interaction.reply({
      content:
        `**Canal:** ${actual ?? "⚠️ sin configurar"}\n` +
        `**Sugerencias creadas:** ${stats.suggestionStats.created}\n\n` +
        `**Últimas:**\n${ultimas || "Todavía no hay sugerencias."}`,
      ...eph,
    });
  },
};
