export function readActionInput(name, { env = process.env, required = false } = {}) {
  const exactKey = `INPUT_${name.replaceAll(" ", "_").toUpperCase()}`;
  const normalizedKey = exactKey.replaceAll("-", "_");
  const value = String(env[exactKey] ?? env[normalizedKey] ?? "").trim();

  if (required && !value) {
    throw new Error(`HawkOps Action input "${name}" is required.`);
  }

  return value;
}

export function readAppIdentifier({ env = process.env } = {}) {
  const clientId = readActionInput("client-id", { env });
  const legacyAppId = readActionInput("app-id", { env });
  const value = clientId || legacyAppId;

  if (!value) {
    throw new Error(
      'HawkOps Action input "client-id" is required (legacy "app-id" is also accepted).'
    );
  }

  return value;
}
