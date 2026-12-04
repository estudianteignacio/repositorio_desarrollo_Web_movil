async function cargarSecretosDesdeVault() {
  const vaultAddr = process.env.VAULT_ADDR || 'http://127.0.0.1:8200';
  const vaultToken = process.env.VAULT_TOKEN;

  if (!vaultToken) {
    console.error('[Vault Error] La variable de entorno VAULT_TOKEN no está definida.');
    process.exit(1);
  }

  try {
    const res = await fetch(`${vaultAddr}/v1/secret/data/pasteleria`, {
      headers: { 'X-Vault-Token': vaultToken }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} desde Vault`);
    const json = await res.json();
    const secrets = json.data.data;

    process.env.INTERNAL_GATEWAY_SECRET = secrets.internal_gateway_secret;
    process.env.JWT_SECRET = secrets.jwt_secret;
    process.env.WEBPAY_SECRET = secrets.webpay_secret;
    console.log('[Vault] Secretos cargados dinámicamente desde HashiCorp Vault');
    return secrets;
  } catch (err) {
    console.error('[Vault Error] No se pudo conectar a Vault:', err.message);
    process.exit(1);
  }
}

module.exports = { cargarSecretosDesdeVault };