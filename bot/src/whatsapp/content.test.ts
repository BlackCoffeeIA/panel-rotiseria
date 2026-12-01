import { describe, expect, it } from "vitest";
import { extractContent } from "./content.js";

describe("contenido de mensajes", () => {
  it("texto simple y extendido", () => {
    expect(extractContent({ conversation: "Hola" })).toEqual({ type: "TEXT", body: "Hola" });
    expect(extractContent({ extendedTextMessage: { text: "Quiero una muzza" } })).toEqual({ type: "TEXT", body: "Quiero una muzza" });
  });

  it("desenvuelve mensajes temporales y de una sola vista", () => {
    expect(extractContent({ ephemeralMessage: { message: { conversation: "efímero" } } })).toEqual({ type: "TEXT", body: "efímero" });
    expect(extractContent({ viewOnceMessageV2: { message: { imageMessage: {} } } })).toEqual({ type: "IMAGE", body: "[Imagen]" });
  });

  it("registra tipos no soportados con una descripción", () => {
    expect(extractContent({ imageMessage: { caption: "menú" } })).toEqual({ type: "IMAGE", body: "[Imagen] menú" });
    expect(extractContent({ audioMessage: {} })).toEqual({ type: "AUDIO", body: "[Audio]" });
    expect(extractContent({ locationMessage: {} })).toEqual({ type: "LOCATION", body: "[Ubicación]" });
    expect(extractContent({ pollCreationMessage: {} })).toEqual({ type: "OTHER", body: "[Mensaje no soportado]" });
  });

  it("ignora mensajes de protocolo, reacciones y distribución de claves", () => {
    expect(extractContent({ protocolMessage: {} })).toBeNull();
    expect(extractContent({ reactionMessage: {} })).toBeNull();
    expect(extractContent({ senderKeyDistributionMessage: {} })).toBeNull();
    expect(extractContent(null)).toBeNull();
  });
});
