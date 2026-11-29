const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

const objectOf = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

export function baseOf(member) {
  const given = Object.values(objectOf(member.git)).map((entry) => text(objectOf(entry).base)).find(Boolean);
  if (given) return given;
  for (const run of [...(member.steps || [])].reverse()) {
    const output = objectOf(run.output);
    const prs = Array.isArray(output.prs) ? output.prs : [];
    const found = text(output.base) || prs.map((pr) => text(objectOf(pr).base)).find(Boolean);
    if (found) return found;
  }
  return null;
}

export function integrated(member) {
  const fallback = baseOf(member);
  const declared = objectOf(objectOf(member.input).git);
  return Object.entries(declared).some(([repo, entry]) => {
    const promote = Array.isArray(objectOf(entry).promote) ? entry.promote : [];
    const lane = text(objectOf(promote[0]).from);
    const base = text(objectOf(objectOf(member.git)[repo]).base) || fallback;
    return Boolean(lane) && base === lane;
  });
}

export function admitted(config, member) {
  const arrival = objectOf(objectOf(config).arrival);
  const lane = arrival.integrated === true;
  if (text(arrival.base)) return baseOf(member) === text(arrival.base) || (lane && integrated(member));
  return !lane || integrated(member);
}
