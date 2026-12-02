export function planTecnico(item, ctx) {
  const base = ctx.output("plan-negocio");
  const text = base?.plan ?? base?.text ?? "";
  return `Continue the delivery plan for ${item.title ?? ""} with the technical reference. Keep what was agreed in the business reference and add architecture, interfaces, risks and implementation notes.\n\n## Business reference\n\n${text}`;
}