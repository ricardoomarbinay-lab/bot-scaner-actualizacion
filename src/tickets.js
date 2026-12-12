// Sistema de tickets avanzado:
// panel con categorías, formulario modal, numeración, reclamo, prioridad,
// usuarios adicionales, transcripción, logs y estadísticas.
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import { config, channelUrl } from "./config.js";
import { guildState, saveState } from "./store.js";
import { sendLog } from "./logs.js";

const COLOR = {
  azul: 0x3498db,
  verde: 0x2ecc71,
  rojo: 0xe74c3c,
  dorado: 0xf1c40f,
  gris: 0x95a5a6,
  violeta: 0x9b59b6,
  naranja: 0xe67e22,
};

export const TICKET_TYPES = {
  partner: {
    label: "Partner",
    emoji: "🤝",
    desc: "Alianzas, colaboraciones y partnerships.",
    color: COLOR.violeta,
    prefix: "partner",
    ping: ["admin", "support"],
    sla: "24 h",
  },
  enterprise: {
    label: "Enterprise",
    emoji: "🏢",
    desc: "Planes y licencias para empresas o servidores grandes.",
    color: COLOR.dorado,
    prefix: "enterprise",
    ping: ["admin"],
    sla: "12 h",
  },
  custom: {
    label: "Custom",
    emoji: "🛠️",
    desc: "Desarrollos, integraciones o configuraciones a medida.",
    color: COLOR.azul,
    prefix: "custom",
    ping: ["admin", "support"],
    sla: "24 h",
  },
  dudas: {
    label: "Dudas",
    emoji: "❓",
    desc: "Ayuda general con el escáner o la instalación.",
    color: COLOR.verde,
    prefix: "dudas",
    ping: ["support"],
    sla: "48 h",
  },
  otros: {
    label: "Otros",
    emoji: "📩",
    desc: "Cualquier otra consulta que no encaje arriba.",
    color: COLOR.gris,
    prefix: "otros",
    ping: ["support"],
    sla: "72 h",
  },
};

export const PRIORIDADES = {
  baja: { label: "🟢 Baja", color: COLOR.gris },
  media: { label: "🟡 Media", color: COLOR.azul },
  alta: { label: "🟠 Alta", color: COLOR.naranja },
  urgente: { label: "🔴 Urgente", color: COLOR.rojo },
};

const pad = (n) => String(n ?? 0).padStart(4, "0");

function tipoDe(key) {
  return TICKET_TYPES[key] ?? TICKET_TYPES.otros;
}

function rolIds(ticket) {
  return tipoDe(ticket.type).ping
    .map((k) => config.roles[k])
    .filter(Boolean);
}

export function esStaff(member) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageChannels) ||
    member.roles.cache.some((r) => config.roles.staff.includes(r.id))
  );
}

/* ------------------------------- persistencia ------------------------------ */

function tabla(guildId) {
  const g = guildState(guildId);
  g.tickets ??= {};
  g.ticketStats ??= { opened: 0, closed: 0, byType: {} };
  g.ticketStats.opened ??= 0;
  g.ticketStats.closed ??= 0;
  g.ticketStats.byType ??= {};
  return g;
}

function guardar(ticket) {
  const g = tabla(ticket.guildId);
  g.tickets[ticket.channelId] = ticket;
  if (Object.keys(g.tickets).length > 300) {
    const viejos = Object.values(g.tickets)
      .filter((t) => t.status === "closed")
      .sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
    for (const t of viejos.slice(0, 50)) delete g.tickets[t.channelId];
  }
  saveState();
}

function ticketGuardado(channel) {
  const g = tabla(channel.guild.id);
  const t = g.tickets[channel.id];
  return t ? { ...t, channelId: channel.id } : null;
}

function parseTopic(channel) {
  const topic = channel.topic ?? "";
  return {
    ownerId: topic.match(/owner:(\d+)/)?.[1] ?? null,
    type: topic.match(/type:([a-z]+)/)?.[1] ?? "otros",
    number: Number(topic.match(/ticket:(\d+)/)?.[1] ?? 0),
    claimedBy: topic.match(/claimed:(\d+)/)?.[1] ?? null,
    status: topic.match(/status:(\w+)/)?.[1] ?? "open",
  };
}

export function obtenerTicket(channel) {
  return (
    ticketGuardado(channel) ?? {
      ...parseTopic(channel),
      channelId: channel.id,
      guildId: channel.guild.id,
      priority: "media",
      subject: "(sin asunto)",
      details: "",
      contact: "",
      users: [],
      createdAt: channel.createdTimestamp ?? Date.now(),
    }
  );
}

function topicDe(t) {
  return (
    `owner:${t.ownerId} | type:${t.type} | ticket:${t.number} | status:${t.status}` +
    (t.claimedBy ? ` | claimed:${t.claimedBy}` : "")
  ).slice(0, 1024);
}

function siguienteNumero(guild) {
  const g = tabla(guild.id);
  if (!g.ticketCounter) {
    let max = 0;
    for (const c of guild.channels.cache.values()) {
      const n = Number(c.topic?.match(/ticket:(\d+)/)?.[1] ?? 0);
      if (n > max) max = n;
    }
    g.ticketCounter = max;
  }
  g.ticketCounter++;
  saveState();
  return g.ticketCounter;
}

function ticketAbiertoDe(guild, userId) {
  const g = tabla(guild.id);
  for (const t of Object.values(g.tickets)) {
    if (t.ownerId !== userId || t.status !== "open") continue;
    const ch = guild.channels.cache.get(t.channelId);
    if (ch) return ch;
    t.status = "closed";
  }
  return (
    guild.channels.cache.find(
      (c) =>
        c.parentId === config.channels.ticketCategory &&
        c.topic?.includes(`owner:${userId}`) &&
        !c.topic?.includes("status:closed")
    ) ?? null
  );
}

/* ---------------------------------- panel --------------------------------- */

export function ticketPanelPayload() {
  const embed = new EmbedBuilder()
    .setColor(COLOR.dorado)
    .setTitle("🎟️ Centro de Soporte · NovaCentinel")
    .setDescription(
      "Elegí la categoría que mejor describa tu consulta. Te vamos a responder en un **canal privado** con el staff.\n\n" +
        Object.values(TICKET_TYPES)
          .map(
            (t) =>
              `${t.emoji} **${t.label}** — ${t.desc}\n` +
              `-# Respuesta estimada: ${t.sla}`
          )
          .join("\n") +
        "\n\n> **Un ticket abierto por persona.** No abras tickets duplicados."
    )
    .setFooter({ text: "Cuanto más detalle des, más rápido te podemos ayudar." });

  const select = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("ticket:new")
      .setPlaceholder("Seleccioná el tipo de ticket…")
      .addOptions(
        Object.entries(TICKET_TYPES).map(([value, t]) => ({
          label: t.label,
          value,
          emoji: t.emoji,
          description: t.desc.slice(0, 100),
        }))
      )
  );

  const links = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel("Preguntas frecuentes")
      .setEmoji("❓")
      .setStyle(ButtonStyle.Link)
      .setURL(channelUrl(config.channels.faq)),
    new ButtonBuilder()
      .setLabel("Descargas")
      .setEmoji("📥")
      .setStyle(ButtonStyle.Link)
      .setURL(channelUrl(config.channels.downloads))
  );

  return { embeds: [embed], components: [select, links] };
}

function esPanel(m) {
  return (
    m.author.id === m.client.user.id &&
    m.components.some((row) =>
      row.components.some(
        (c) => c.customId === "ticket:new" || c.customId === "ticket:open"
      )
    )
  );
}

async function limpiarPaneles(canal, { todos = false } = {}) {
  const recientes = await canal.messages.fetch({ limit: 50 }).catch(() => null);
  if (!recientes) return false;
  let tieneNuevo = false;
  for (const m of recientes.values()) {
    if (!esPanel(m)) continue;
    const nuevo = m.components.some((row) =>
      row.components.some((c) => c.customId === "ticket:new")
    );
    if (nuevo) tieneNuevo = true;
    if (todos || !nuevo) await m.delete().catch(() => {});
  }
  return tieneNuevo;
}

export async function ensureTicketPanel(client) {
  const canal = await client.channels
    .fetch(config.channels.ticketPanel)
    .catch(() => null);
  if (!canal?.isTextBased()) {
    console.warn("⚠️  No encontré el canal del panel de tickets.");
    return;
  }

  const yaExiste = await limpiarPaneles(canal);
  if (yaExiste) {
    console.log("ℹ️  Panel de tickets ya publicado.");
    return;
  }

  await canal.send(ticketPanelPayload());
  console.log("✅ Panel de tickets publicado.");
}

export async function republishTicketPanel(client) {
  const canal = await client.channels
    .fetch(config.channels.ticketPanel)
    .catch(() => null);
  if (!canal?.isTextBased()) throw new Error("No encontré el canal del panel.");
  await limpiarPaneles(canal, { todos: true });
  await canal.send(ticketPanelPayload());
  return canal;
}

/* -------------------------------- embed ticket ----------------------------- */

function ticketEmbed(t) {
  const tipo = tipoDe(t.type);
  const prioridad = PRIORIDADES[t.priority] ?? PRIORIDADES.media;
  const embed = new EmbedBuilder()
    .setColor(prioridad.color)
    .setTitle(`${tipo.emoji} Ticket #${pad(t.number)} · ${tipo.label}`)
    .setDescription(
      t.details
        ? t.details.slice(0, 4000)
        : "El solicitante no agregó una descripción."
    )
    .addFields(
      { name: "📌 Asunto", value: t.subject?.slice(0, 1000) || "—" },
      { name: "👤 Solicitante", value: `<@${t.ownerId}>`, inline: true },
      { name: "🚦 Prioridad", value: prioridad.label, inline: true },
      {
        name: "🛡️ Atendido por",
        value: t.claimedBy ? `<@${t.claimedBy}>` : "Sin reclamar",
        inline: true,
      },
      { name: "📂 Categoría", value: tipo.label, inline: true },
      { name: "📅 Abierto", value: `<t:${Math.floor(t.createdAt / 1000)}:R>`, inline: true },
      { name: "⏱️ Respuesta estimada", value: tipo.sla, inline: true }
    );

  if (t.contact) {
    embed.addFields({ name: "📇 Contacto / referencia", value: t.contact.slice(0, 1000) });
  }
  if (t.users?.length) {
    embed.addFields({
      name: "👥 Usuarios añadidos",
      value: t.users.map((id) => `<@${id}>`).join(" ").slice(0, 1000),
    });
  }

  embed.setFooter({
    text: `Ticket #${pad(t.number)} · ${tipo.label} · NovaCentinel`,
  });
  return embed;
}

function ticketControls() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket:claim")
      .setLabel("Reclamar")
      .setEmoji("🙋")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("ticket:priority")
      .setLabel("Prioridad")
      .setEmoji("🚦")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("ticket:add-user")
      .setLabel("Añadir usuario")
      .setEmoji("➕")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("ticket:close")
      .setLabel("Cerrar ticket")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );
}

async function mensajeDelTicket(channel, t) {
  if (t.panelMessageId) {
    const m = await channel.messages.fetch(t.panelMessageId).catch(() => null);
    if (m) return m;
  }
  const recientes = await channel.messages.fetch({ limit: 20 }).catch(() => null);
  return (
    recientes?.find(
      (m) =>
        m.author.id === channel.client.user.id &&
        m.embeds[0]?.footer?.text?.includes(`Ticket #${pad(t.number)}`)
    ) ?? null
  );
}

async function refrescarTicket(channel, t) {
  const m = await mensajeDelTicket(channel, t);
  if (m) {
    await m.edit({ embeds: [ticketEmbed(t)], components: [ticketControls()] }).catch(() => {});
  }
  await channel.setTopic(topicDe(t)).catch(() => {});
}

/* ------------------------------- abrir ticket ------------------------------ */

function filaCategorias() {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("ticket:new")
      .setPlaceholder("Seleccioná el tipo de ticket…")
      .addOptions(
        Object.entries(TICKET_TYPES).map(([value, t]) => ({
          label: t.label,
          value,
          emoji: t.emoji,
          description: t.desc.slice(0, 100),
        }))
      )
  );
}

export async function handleTicketSelect(interaction) {
  const tipoKey = interaction.values?.[0];
  const tipo = TICKET_TYPES[tipoKey];
  if (!tipo) {
    return interaction.reply({
      content: "Ese tipo de ticket no existe.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const contactoLabel = {
    partner: "Empresa / proyecto (opcional)",
    enterprise: "Empresa / servidor (opcional)",
    custom: "Proyecto / referencia (opcional)",
    dudas: "Tu usuario o ID de FiveM (opcional)",
    otros: "Contacto (opcional)",
  }[tipoKey];

  const modal = new ModalBuilder()
    .setCustomId(`ticket:create:${tipoKey}`)
    .setTitle(`${tipo.emoji} Ticket ${tipo.label}`)
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("subject")
          .setLabel("Asunto")
          .setPlaceholder("Resumen en una línea")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(100)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("details")
          .setLabel("Contanos tu caso")
          .setPlaceholder("Qué necesitás, qué probaste y qué error aparece")
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(1000)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("contact")
          .setLabel(contactoLabel)
          .setStyle(TextInputStyle.Short)
          .setMaxLength(100)
          .setRequired(false)
      )
    );

  return interaction.showModal(modal);
}

export async function handleTicketModal(interaction) {
  const tipoKey = interaction.customId.split(":")[2];
  const tipo = TICKET_TYPES[tipoKey];
  const guild = interaction.guild;

  if (!tipo || !guild) {
    return interaction.reply({
      content: "No se pudo crear el ticket.",
      flags: MessageFlags.Ephemeral,
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const existente = ticketAbiertoDe(guild, interaction.user.id);
  if (existente) {
    return interaction.editReply({
      content: `🎟️ Ya tenés un ticket abierto: ${existente}\nCerralo antes de abrir otro.`,
    });
  }

  const subject = interaction.fields.getTextInputValue("subject").trim();
  const details = interaction.fields.getTextInputValue("details").trim();
  const contact = interaction.fields.getTextInputValue("contact").trim();

  const number = siguienteNumero(guild);
  const t = {
    guildId: guild.id,
    channelId: null,
    number,
    type: tipoKey,
    ownerId: interaction.user.id,
    claimedBy: null,
    priority: "media",
    status: "open",
    subject,
    details,
    contact,
    users: [],
    createdAt: Date.now(),
  };

  let channel;
  try {
    channel = await guild.channels.create({
      name: `🎫・${pad(number)}-${tipo.prefix}`,
      type: ChannelType.GuildText,
      parent: config.channels.ticketCategory,
      topic: topicDe(t),
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
          ],
        },
        ...config.roles.staff.map((id) => ({
          id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
          ],
        })),
      ],
    });
  } catch (e) {
    console.error("No se pudo crear el canal del ticket:", e);
    return interaction.editReply({
      content:
        "❌ No pude crear el canal del ticket. Revisá los permisos del bot (Gestionar canales).",
    });
  }

  t.channelId = channel.id;
  const g = tabla(guild.id);
  g.ticketStats.opened++;
  g.ticketStats.byType[tipoKey] = (g.ticketStats.byType[tipoKey] ?? 0) + 1;
  guardar(t);

  const rolesPing = rolIds(t);
  const msg = await channel
    .send({
      content: `<@${interaction.user.id}> ${
        rolesPing.length ? rolesPing.map((id) => `<@&${id}>`).join(" ") : ""
      }`,
      embeds: [ticketEmbed(t)],
      components: [ticketControls()],
      allowedMentions: { users: [interaction.user.id], roles: rolesPing },
    })
    .catch(() => null);

  if (msg) {
    t.panelMessageId = msg.id;
    guardar(t);
  }

  await channel
    .send(
      `📌 **Ticket #${pad(number)} abierto.**\n` +
        "El staff va a responder acá. Mientras esperás, agregá capturas o cualquier detalle útil.\n" +
        "> Para cerrarlo, usá el botón 🔒 o pedíselo al staff."
    )
    .catch(() => {});

  await logTicket(guild, t, "abierto", interaction.user);

  return interaction.editReply({
    content: `✅ Ticket **#${pad(number)}** creado: ${channel}\nEl staff te va a responder ahí.`,
  });
}

/* --------------------------------- acciones -------------------------------- */

export async function handleTicketButton(interaction) {
  switch (interaction.customId) {
    case "ticket:open":
      return interaction.reply({
        content: "Elegí el tipo de ticket:",
        components: [filaCategorias()],
        flags: MessageFlags.Ephemeral,
      });
    case "ticket:claim":
      return reclamar(interaction);
    case "ticket:priority":
      return pedirPrioridad(interaction);
    case "ticket:add-user":
      return pedirUsuario(interaction);
    case "ticket:close":
      return pedirCierre(interaction);
    case "ticket:confirm-close":
      return cerrar(interaction);
    case "ticket:cancel":
      return interaction.update({
        content: "Cancelado. El ticket sigue abierto.",
        components: [],
      });
    default:
      return interaction.reply({
        content: "Acción desconocida.",
        flags: MessageFlags.Ephemeral,
      });
  }
}

async function reclamar(interaction) {
  if (!esStaff(interaction.member)) {
    return interaction.reply({
      content: "Solo el staff puede reclamar tickets.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const t = obtenerTicket(interaction.channel);
  if (!t.ownerId) {
    return interaction.reply({
      content: "No pude leer la información de este ticket.",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (t.claimedBy && t.claimedBy !== interaction.user.id) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({
        content: `Este ticket ya lo está atendiendo <@${t.claimedBy}>.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  t.claimedBy = interaction.user.id;
  t.claimedAt = Date.now();
  t.guildId = interaction.guild.id;
  guardar(t);
  await refrescarTicket(interaction.channel, t);

  return interaction.reply({
    content: `🙋 Ticket reclamado por ${interaction.user}.`,
  });
}

async function pedirPrioridad(interaction) {
  if (!esStaff(interaction.member)) {
    return interaction.reply({
      content: "Solo el staff puede cambiar la prioridad.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const select = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("ticket:priority-set")
      .setPlaceholder("Elegí la prioridad")
      .addOptions(
        Object.entries(PRIORIDADES).map(([value, p]) => ({
          label: p.label.replace(/^\S+\s*/, ""),
          value,
          emoji: p.label.split(" ")[0],
        }))
      )
  );

  return interaction.reply({
    content: "🚦 Elegí la prioridad del ticket:",
    components: [select],
    flags: MessageFlags.Ephemeral,
  });
}

async function setPrioridad(interaction) {
  if (!esStaff(interaction.member)) {
    return interaction.reply({
      content: "Solo el staff puede cambiar la prioridad.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const prioridad = interaction.values?.[0];
  if (!PRIORIDADES[prioridad]) {
    return interaction.update({ content: "Prioridad inválida.", components: [] });
  }

  const t = obtenerTicket(interaction.channel);
  t.priority = prioridad;
  t.guildId = interaction.guild.id;
  guardar(t);
  await refrescarTicket(interaction.channel, t);

  return interaction.update({
    content: `🚦 Prioridad actualizada a **${PRIORIDADES[prioridad].label}**.`,
    components: [],
  });
}

export async function handleTicketPrioritySelect(interaction) {
  return setPrioridad(interaction);
}

async function pedirUsuario(interaction) {
  if (!esStaff(interaction.member)) {
    return interaction.reply({
      content: "Solo el staff puede añadir usuarios al ticket.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const select = new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId("ticket:add-user-set")
      .setPlaceholder("Elegí al usuario que querés añadir")
      .setMaxValues(1)
  );

  return interaction.reply({
    content: "➕ Elegí el usuario que va a poder ver y escribir en este ticket:",
    components: [select],
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleTicketUserSelect(interaction) {
  if (!esStaff(interaction.member)) {
    return interaction.reply({
      content: "Solo el staff puede añadir usuarios al ticket.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const target = interaction.users?.first();
  if (!target) {
    return interaction.update({ content: "No elegiste un usuario.", components: [] });
  }

  await interaction.channel.permissionOverwrites
    .edit(target.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
    })
    .catch(() => {});

  const t = obtenerTicket(interaction.channel);
  t.users ??= [];
  if (!t.users.includes(target.id)) t.users.push(target.id);
  t.guildId = interaction.guild.id;
  guardar(t);
  await refrescarTicket(interaction.channel, t);

  await interaction.channel
    .send(`➕ ${target} fue añadido al ticket por ${interaction.user}.`)
    .catch(() => {});

  return interaction.update({
    content: `✅ ${target} agregado al ticket.`,
    components: [],
  });
}

async function pedirCierre(interaction) {
  const t = obtenerTicket(interaction.channel);
  const permitido =
    esStaff(interaction.member) || interaction.user.id === t.ownerId;

  if (!permitido) {
    return interaction.reply({
      content: "Solo el creador del ticket o el staff pueden cerrarlo.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket:confirm-close")
      .setLabel("Sí, cerrar y archivar")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("ticket:cancel")
      .setLabel("Cancelar")
      .setStyle(ButtonStyle.Secondary)
  );

  return interaction.reply({
    content:
      "¿Seguro que querés cerrar este ticket? Se genera una transcripción y se borra el canal.",
    components: [row],
    flags: MessageFlags.Ephemeral,
  });
}

async function cerrar(interaction) {
  const channel = interaction.channel;
  const t = obtenerTicket(channel);

  if (
    !esStaff(interaction.member) &&
    interaction.user.id !== t.ownerId
  ) {
    return interaction.reply({
      content: "Solo el creador del ticket o el staff pueden cerrarlo.",
      flags: MessageFlags.Ephemeral,
    });
  }

  await interaction.update({
    content: "🔒 Cerrando ticket y guardando transcripción...",
    components: [],
  });

  const transcript = await construirTranscripcion(channel, t).catch(() => "");
  const staffLog = await interaction.client.channels
    .fetch(config.channels.staffLog)
    .catch(() => null);
  const transcriptId =
    guildState(interaction.guild.id).ticketTranscriptChannelId ||
    process.env.TICKET_TRANSCRIPT_CHANNEL_ID;
  const transcriptChannel = transcriptId
    ? await interaction.client.channels.fetch(transcriptId).catch(() => null)
    : null;

  const embed = new EmbedBuilder()
    .setColor(COLOR.rojo)
    .setTitle(`🔒 Ticket #${pad(t.number)} cerrado`)
    .addFields(
      { name: "Categoría", value: tipoDe(t.type).label, inline: true },
      { name: "Solicitante", value: `<@${t.ownerId}>`, inline: true },
      { name: "Cerrado por", value: `${interaction.user}`, inline: true },
      {
        name: "Atendido por",
        value: t.claimedBy ? `<@${t.claimedBy}>` : "Nadie",
        inline: true,
      },
      { name: "Prioridad", value: PRIORIDADES[t.priority]?.label ?? "Media", inline: true }
    )
    .setTimestamp();

  const files = transcript
    ? [
        new AttachmentBuilder(Buffer.from(transcript, "utf8"), {
          name: `ticket-${pad(t.number)}-${tipoDe(t.type).prefix}.txt`,
        }),
      ]
    : [];

  if (transcriptChannel?.isTextBased()) {
    const enviado = await transcriptChannel
      .send({ embeds: [embed], files })
      .then(() => true, () => false);
    if (enviado) {
      if (staffLog?.isTextBased() && staffLog.id !== transcriptChannel.id) {
        await staffLog.send({ embeds: [embed] }).catch(() => {});
      }
    } else if (staffLog?.isTextBased()) {
      await staffLog.send({ embeds: [embed], files }).catch(() => {});
    }
  } else if (staffLog?.isTextBased()) {
    await staffLog.send({ embeds: [embed], files }).catch(() => {});
  }

  t.status = "closed";
  t.closedAt = Date.now();
  t.closedBy = interaction.user.id;
  t.guildId = interaction.guild.id;
  guardar(t);

  const g = tabla(interaction.guild.id);
  g.ticketStats.closed++;
  saveState();

  await logTicket(interaction.guild, t, "cerrado", interaction.user).catch(() => {});
  await channel.delete(`Ticket cerrado por ${interaction.user.tag}`).catch(() => {});
}

async function construirTranscripcion(channel, t) {
  const todos = [];
  let antes;
  while (todos.length < 500) {
    const lote = await channel.messages.fetch({
      limit: 100,
      ...(antes ? { before: antes } : {}),
    });
    if (!lote.size) break;
    todos.push(...lote.values());
    antes = lote.last().id;
  }

  const encabezado = [
    `Ticket #${pad(t.number)} · ${tipoDe(t.type).label}`,
    `Solicitante: ${t.ownerId}`,
    `Atendido por: ${t.claimedBy ?? "nadie"}`,
    `Prioridad: ${PRIORIDADES[t.priority]?.label ?? "Media"}`,
    `Asunto: ${t.subject}`,
    `Abierto: ${new Date(t.createdAt).toISOString()}`,
    "=".repeat(60),
    "",
  ].join("\n");

  const cuerpo = todos
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((m) => {
      const fecha = new Date(m.createdTimestamp).toISOString();
      const adjuntos = m.attachments.size
        ? ` [adjuntos: ${[...m.attachments.values()].map((a) => a.url).join(", ")}]`
        : "";
      const contenido = m.content || (m.embeds.length ? "[embed]" : "(sin texto)");
      return `[${fecha}] ${m.author.tag}: ${contenido}${adjuntos}`;
    })
    .join("\n");

  return encabezado + cuerpo;
}

/* ---------------------------------- logs ---------------------------------- */

function canalTablero(guild) {
  return (
    guild.channels.cache.find(
      (c) =>
        c.name.includes("ᴛɪᴄᴋᴇᴛꜱ-ᴀʙɪᴇʀᴛᴏꜱ") ||
        c.name.includes("tickets-abiertos")
    ) ?? null
  );
}

async function logTicket(guild, t, accion, por) {
  const tipo = tipoDe(t.type);
  const embed = new EmbedBuilder()
    .setColor(accion === "abierto" ? COLOR.verde : COLOR.rojo)
    .setTitle(`${accion === "abierto" ? "🎫 Ticket abierto" : "🔒 Ticket cerrado"}`)
    .addFields(
      { name: "Ticket", value: `#${pad(t.number)}`, inline: true },
      { name: "Categoría", value: tipo.label, inline: true },
      { name: "Solicitante", value: t.ownerId ? `<@${t.ownerId}>` : "—", inline: true },
      { name: "Por", value: `${por}`, inline: true },
      { name: "Prioridad", value: PRIORIDADES[t.priority]?.label ?? "Media", inline: true },
      {
        name: "Atendido por",
        value: t.claimedBy ? `<@${t.claimedBy}>` : "Sin reclamar",
        inline: true,
      },
      { name: "Canal", value: `<#${t.channelId}>`, inline: true }
    )
    .setTimestamp();

  await sendLog(guild, embed, { force: true });

  const tablero = canalTablero(guild);
  if (tablero?.isTextBased()) {
    await tablero.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

export function ticketPanelLink() {
  return channelUrl(config.channels.ticketPanel);
}
