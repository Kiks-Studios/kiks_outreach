import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SERVER_FILE = path.join(__dirname, 'index.js');
const LOG_FILE = path.join(ROOT, 'kiks_outreach.log');
const PORT = Number(process.env.PORT || 4010);

function logLine(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line);
  } catch {
    // ignore log write errors
  }
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function launchLoop() {
  if (await isPortOpen(PORT)) {
    logLine(`Kiks Outreach already running on port ${PORT}; watchdog exiting cleanly.`);
    process.exit(0);
  }

  const startChild = () => {
    logLine('Starting Kiks Outreach autonomous engine...');
    const logStream = fs.openSync(LOG_FILE, 'a');
    const child = spawn(process.execPath, [SERVER_FILE], {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['ignore', logStream, logStream],
    });

    child.on('exit', (code, signal) => {
      logLine(`Server exited (code=${code}, signal=${signal}). Restarting in 5s...`);
      setTimeout(startChild, 5000);
    });
  };

  startChild();
}

launchLoop();
