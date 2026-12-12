// Bienvenida avanzada: tarjeta moderna con Components V2 (o embed si falla),
// avatar, contador de miembros, antigüedad de cuenta y botones útiles.
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  EmbedBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from "discord.js";
import { config, channelUrl } from "./config.js";
import { guildState } from "./store.js";

const VERDE = 0x2ecc71;

function nombreSeguro(member) {
  return String(member.displayName ?? member.user.username)
    .replace(/[*_~`|\\]/g, "")
    .slice(0, 40);
}

export async function resolverCanalBienvenida(guild) {
  const g = guildState(guild.id);
  const id =
    g.welcomeChannelId ||
    process.env.WELCOME_CHANNEL_ID ||
    config.channels.welcome;
  if (!id) return null;
  const ch =
    guild.channels.cache.get(id) ??
    (await guild.channels.fetch(id).catch(() => null));
  return ch?.isTextBased() ? ch : null;
}

export function bienvenidaActiva(guildId) {
  const g = guildState(guildId);
  return g.welcomeEnabled ?? process.env.WELCOME_ENABLED !== "false";
}

function botones() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel("Reglas")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Link)
      .setURL(channelUrl(config.channels.rules)),
    new ButtonBuilder()
      .setLabel("Abrir ticket")
      .setEmoji("🎟️")
      .setStyle(ButtonStyle.Link)
      .setURL(channelUrl(config.channels.ticketPanel)),
    new ButtonBuilder()
      .setLabel("Descargas")
      .setEmoji("📥")
      .setStyle(ButtonStyle.Link)
      .setURL(channelUrl(config.channels.downloads))
  );
}

function tarjeta(member, { test = false } = {}) {
  const guild = member.guild;
  const nombre = nombreSeguro(member);
  const creada = Math.floor(member.user.createdTimestamp / 1000);
  const ahora = Math.floor(Date.now() / 1000);

  const container = new ContainerBuilder()
    .setAccentColor(VERDE)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `## 👋 ¡Bienvenido/a, **${nombre}**!\n` +
              `-# Sos el miembro **#${guild.memberCount}** de **${guild.name}**`
          )
        )
        .setThumbnailAccessory(
          new ThumbnailBuilder()
            .setURL(member.user.displayAvatarURL({ size: 256 }))
            .setDescription(`Avatar de ${nombre}`)
        )
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `📜 Leé las **reglas** antes de participar.\n` +
          `🎟️ Si necesitás ayuda, abrí un **ticket**.\n` +
          `📥 Descargá la última versión en **descargas**.\n\n` +
          `-# Cuenta creada <t:${creada}:R> · Se unió <t:${ahora}:R>`
      )
    )
    .addActionRowComponents(botones());

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: test ? { parse: [] } : { users: [member.id] },
  };
}

function embedClasico(member, { test = false } = {}) {
  const guild = member.guild;
  const embed = new EmbedBuilder()
    .setColor(VERDE)
    .setAuthor({
      name: guild.name,
      iconURL: guild.iconURL() ?? undefined,
    })
    .setTitle("👋 ¡Bienvenido/a!")
    .setDescription(
      `${test ? "" : `<@${member.id}> `}¡Ya sos parte de **${guild.name}**!\n\n` +
        "📜 Leé las **reglas** antes de participar.\n" +
        "🎟️ Si necesitás ayuda, abrí un **ticket**.\n" +
        "📥 Descargá la última versión en **descargas**."
    )
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .addFields(
      {
        name: "👥 Miembro",
        value: `#${guild.memberCount}`,
        inline: true,
      },
      {
        name: "📅 Cuenta creada",
        value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`,
        inline: true,
      },
      {
        name: "🕒 Se unió",
        value: `<t:${Math.floor(Date.now() / 1000)}:R>`,
        inline: true,
      }
    )
    .setFooter({ text: `${guild.name} · Bienvenida` })
    .setTimestamp();

  if (guild.bannerURL()) embed.setImage(guild.bannerURL({ size: 1024 }));

  return {
    embeds: [embed],
    components: [botones()],
    allowedMentions: test ? { parse: [] } : { users: [member.id] },
  };
}

export async function enviarBienvenida(member, opciones = {}) {
  const canal = await resolverCanalBienvenida(member.guild);
  if (!canal) {
    console.warn("⚠️  No encontré el canal de bienvenida.");
    return null;
  }

  try {
    return await canal.send(tarjeta(member, opciones));
  } catch (e) {
    console.warn("Bienvenida V2 falló, usando embed clásico:", e.message);
    return canal.send(embedClasico(member, opciones)).catch((err) => {
      console.error("No se pudo enviar la bienvenida:", err.message);
      return null;
    });
  }
}

export async function onMemberAdd(member) {
  if (member.user.bot) return;

  const role = member.guild.roles.cache.get(config.roles.member);
  if (role) {
    await member.roles
      .add(role, "Autorole al entrar al servidor")
      .catch((e) => console.error("No se pudo asignar el rol Miembro:", e.message));
  }

  if (!bienvenidaActiva(member.guild.id)) return;
  await enviarBienvenida(member);
}
