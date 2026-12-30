/**
 * Lightweight local MQTT 3.1.1 dev broker (Aedes) for Windows development.
 * On Raspberry Pi 5 production, Eclipse Mosquitto runs on port 1883 using mosquitto.conf.
 */
const net = require("net");
const Aedes = require("aedes");

const PORT = Number(process.env.MQTT_PORT || 1883);
const HOST = process.env.MQTT_HOST || "0.0.0.0";

const aedes = new Aedes();
const server = net.createServer(aedes.handle);

aedes.on("client", (client) => {
  console.log(`[MQTT] Client connected: ${client ? client.id : "unknown"}`);
});

aedes.on("clientDisconnect", (client) => {
  console.log(`[MQTT] Client disconnected: ${client ? client.id : "unknown"}`);
});

aedes.on("clientError", (client, err) => {
  console.warn(`[MQTT] Client error (${client ? client.id : "unknown"}): ${err.message}`);
});

server.listen(PORT, HOST, () => {
  console.log(`[MQTT] Dev broker listening on mqtt://${HOST}:${PORT}`);
});

function shutdown() {
  console.log("[MQTT] Shutting down dev broker...");
  server.close(() => {
    aedes.close(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
