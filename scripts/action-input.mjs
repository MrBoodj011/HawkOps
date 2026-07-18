export function readActionInput(name, { env = process.env, required = false } = {}) {
  const exactKey = `INPUT_${name.replaceAll(" ", "_").toUpperCase()}`;
  const normalizedKey = exactKey.replaceAll("-", "_");
  const value = String(env[exactKey] ?? env[normalizedKey] ?? "").trim();

  if (required && !value) {
    throw new Error(`Hawk Action input "${name}" is required.`);
  }

  return value;
}
