// Identificadores de WhatsApp (JID). Módulo puro.
//   Persona con número visible: 5491123456789@s.whatsapp.net
//   Persona con número oculto:  123456789012345@lid   (no se deduce el número)

const CHAT_JID = /^(\d{5,20})(?::\d+)?@(s\.whatsapp\.net|lid)$/;

/** Normaliza un JID de chat individual (quita el sufijo de dispositivo ":12"). null si es grupo, estado, canal, etc. */
export function normalizeChatJid(jid: string | null | undefined): string | null {
  const match = jid ? CHAT_JID.exec(jid) : null;
  return match ? `${match[1]}@${match[2]}` : null;
}

/** Número E.164 de un JID con número visible; null para "@lid" u otros. */
export function jidToPhone(jid: string | null | undefined): string | null {
  const normalized = normalizeChatJid(jid);
  if (!normalized?.endsWith("@s.whatsapp.net")) return null;
  const digits = normalized.split("@")[0]!;
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0") ? `+${digits}` : null;
}

/** "+5491123456789" → "5491123456789@s.whatsapp.net". */
export function phoneToJid(phoneE164: string): string {
  if (!/^\+[1-9][0-9]{7,14}$/.test(phoneE164)) throw new Error("Teléfono no está en formato E.164");
  return `${phoneE164.slice(1)}@s.whatsapp.net`;
}
