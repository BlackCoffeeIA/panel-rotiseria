import { describe, expect, it } from "vitest";
import { jidToPhone, normalizeChatJid, phoneToJid } from "./jid.js";

describe("JID de WhatsApp", () => {
  it("normaliza chats individuales y descarta grupos, estados y canales", () => {
    expect(normalizeChatJid("5491123456789@s.whatsapp.net")).toBe("5491123456789@s.whatsapp.net");
    expect(normalizeChatJid("5491123456789:12@s.whatsapp.net")).toBe("5491123456789@s.whatsapp.net");
    expect(normalizeChatJid("123456789012345@lid")).toBe("123456789012345@lid");
    for (const jid of ["120363025@g.us", "status@broadcast", "123@newsletter", "", null, undefined]) {
      expect(normalizeChatJid(jid)).toBeNull();
    }
  });

  it("solo deduce el número de JIDs con número visible (nunca de @lid)", () => {
    expect(jidToPhone("5491123456789@s.whatsapp.net")).toBe("+5491123456789");
    expect(jidToPhone("123456789012345@lid")).toBeNull();
    expect(jidToPhone("0123@s.whatsapp.net")).toBeNull();
  });

  it("convierte E.164 a JID", () => {
    expect(phoneToJid("+5491123456789")).toBe("5491123456789@s.whatsapp.net");
    expect(() => phoneToJid("11 2345-6789")).toThrow();
  });
});
