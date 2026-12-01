// Plantillas de mensajes (message_templates). Variables entre llaves: {nombre}, {pedido}, {negocio}.

export function renderTemplate(body: string, variables: Record<string, string>): string {
  return body.replace(/\{(\w+)\}/g, (match, key: string) => variables[key] ?? match);
}

/** Primer nombre para saludar (ignora prefijos como "[DEMO]"). */
export function firstName(fullName: string): string {
  return fullName.split(/\s+/).find((word) => /^\p{L}/u.test(word)) ?? fullName;
}
