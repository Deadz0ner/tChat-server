// client.js
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");
const readline = require("readline");
const crypto = require("crypto");
const chalk = require("chalk"); // <-- ADDED for colors

// ---- Load DH parameters (p, g)
let dhParamsPem;
try {
  const pemPath = path.resolve(__dirname, "dhparam4096.pem");
  dhParamsPem = fs.readFileSync(pemPath, "utf8").trim();
} catch (e) {
  console.error(
    chalk.red.bold(
      "Missing dhparam4096.pem. Generate it with:\n  openssl dhparam -out dhparam4096.pem 4096\nPlace it next to client.js."
    )
  );
  process.exit(1);
}

const ws = new WebSocket("ws://localhost:3000");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: chalk.cyan("> "), // Prompt in cyan
});

let isAuthenticated = false;
let chatPartner = null;
let dh = null;
let sessionKey = null;
let lastKeyExchangeSalt = null;
let sendCounter = 0;
let seenNonces = new Set();
let offlineMsgs = false;

// ---------- Crypto helpers ----------
function genDH() {
  const d = crypto.createDiffieHellman(dhParamsPem);
  d.generateKeys();
  return { dh: d, publicKey: d.getPublicKey("base64") };
}
function computeSharedSecret(ourDH, peerPubKey) {
  return ourDH.computeSecret(Buffer.from(peerPubKey, "base64"));
}
function deriveKey(sharedSecretBuf, saltB64, info = "tchat-session") {
  const salt = Buffer.from(saltB64, "base64");
  return crypto.hkdfSync("sha256", sharedSecretBuf, salt, Buffer.from(info), 32);
}
function aesGcmEncrypt(keyBuf, plaintext, aad = null) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, nonce);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([
    cipher.update(Buffer.from(plaintext, "utf8")),
    cipher.final(),
  ]);
  return {
    nonce: nonce.toString("base64"),
    ciphertext: ct.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}
function aesGcmDecrypt(keyBuf, payload, aad = null) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    keyBuf,
    Buffer.from(payload.nonce, "base64")
  );
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

// ---------------------- WS message handling ----------------------
ws.on("message", (data) => {
  try {
    const msg = JSON.parse(data.toString());

    switch (msg.type) {
      case "AUTH_RESPONSE":
        if (msg.msg === "positive") {
          console.clear();
          console.log(chalk.green.bold(`\nHi, ${msg.user.username}! You are authenticated.\n`));
          isAuthenticated = true;
          showCommands();
        } else {
          console.log(chalk.red("Wrong credentials:"), msg.msg);
          if (msg.action === "login") handleLogin();
          if (msg.action === "signup") handleSignup();
          else showAuthMenu();
          rl.prompt();
        }
        break;

      case "CHAT":
        console.log(chalk.yellow(`${msg.from}: ${msg.text}`));
        rl.prompt();
        break;

      case "COMMAND_RESPONSE":
        if (msg.success) {
          if (msg.offlineTexts) {
            offlineMsgs = true;
            chatPartner = msg.target;
            console.log(chalk.magenta(`Connected to ${msg.target} (offline)`));
          }
          if (msg.command === "connect" && msg.data?.message) {
            chatPartner = msg.target;
            console.log(chalk.green(msg.data.message));
            startKeyExchange(chatPartner);
          } else if (msg.command === "disconnect") {
            resetSecureState();
            console.log(chalk.blue(msg.data?.message || "Disconnected"));
            rl.prompt();
          } else if (msg.data) {
            console.log(chalk.cyan(JSON.stringify(msg.data)));
          }
        } else {
          console.log(chalk.red(`Command failed: ${msg.error || "Unknown error"}`));
        }
        rl.prompt();
        break;

      case "KEY_EXCHANGE_INIT":
        chatPartner = msg.from;
        {
          const kp = genDH();
          dh = kp.dh;
          const shared = computeSharedSecret(dh, msg.pubKey);
          sessionKey = Buffer.from(deriveKey(shared, msg.salt));
          sendCounter = 0;
          seenNonces.clear();
          ws.send(JSON.stringify({ type: "KEY_EXCHANGE_RESP", to: msg.from, pubKey: kp.publicKey }));
          console.log(chalk.green.bold("🔒 Secure Channel Established (Responder)"));
          rl.prompt();
        }
        break;

      case "KEY_EXCHANGE_RESP":
        {
          const shared = computeSharedSecret(dh, msg.pubKey);
          sessionKey = Buffer.from(deriveKey(shared, lastKeyExchangeSalt));
          sendCounter = 0;
          seenNonces.clear();
          console.log(chalk.green.bold("🔒 Secure Channel Established (Initiator)"));
          rl.prompt();
        }
        break;

      case "ENCRYPTED_MESSAGE":
        try {
          const plaintext = aesGcmDecrypt(sessionKey, msg.payload, null);
          if (msg.payload?.nonce) seenNonces.add(msg.payload.nonce);
          console.log(chalk.yellow(`${msg.from}: ${plaintext}`));
        } catch {
          console.log(chalk.red("❌ Decryption failed"));
        }
        rl.prompt();
        break;

      default:
        console.log(chalk.gray(JSON.stringify(msg)));
        rl.prompt();
    }
  } catch (err) {
    console.error(chalk.red("❌ Error processing message:"), err);
    console.log("Original message:", data.toString());
  }
});

ws.on("open", () => {
  console.log(chalk.bold.cyan("=== Utmost Secured Chat ==="));
  showAuthMenu();
});

// ---------------------- AUTH FLOW ----------------------
function showAuthMenu() {
  console.log(chalk.cyan.bold("Please Authenticate Yourself"));
  rl.question("New User? (yes/no): ", (ans) => {
    if (ans.toLowerCase().trim().startsWith("y")) {
      handleSignup();
    } else if (ans.toLowerCase().trim().startsWith("n")) {
      handleLogin();
    } else {
      showAuthMenu();
    }
  });
}

function handleSignup() {
  rl.question("Enter email: ", (email) => {
    rl.question("Password: ", (password) => {
      rl.question("Choose a username: ", (username) => {
        ws.send(JSON.stringify({ type: "SIGNUP", action: "signup", msg: { email, password, username } }));
        rl.prompt();
      });
    });
  });
}

function handleLogin() {
  rl.question("Username or Email: ", (u) => {
    rl.question("Password: ", (password) => {
      ws.send(JSON.stringify({ type: "LOGIN", action: "login", msg: { usernameOrEmail: u, password } }));
      rl.prompt();
    });
  });
}

function showCommands() {
  console.log(chalk.bold("Available commands:"));
  console.log(chalk.cyan("/connect <username>") + " - Connect to a specific user (secure chat)");
  console.log(chalk.cyan("/disconnect") + " - Disconnect from current chat");
  console.log(chalk.cyan("/online") + " - See online users");
  console.log(chalk.cyan("/email <username>") + " - Get a user's email");
  rl.prompt();
}

function startKeyExchange(targetUsername) {
  const kp = genDH();
  dh = kp.dh;
  lastKeyExchangeSalt = crypto.randomBytes(16).toString("base64");
  ws.send(JSON.stringify({ type: "KEY_EXCHANGE_INIT", to: targetUsername, pubKey: kp.publicKey, salt: lastKeyExchangeSalt }));
}

function resetChatState() {
  chatPartner = null;
  sessionKey = null;
  offlineMsgs = false;
}
function resetSecureState() {
  chatPartner = null;
  dh = null;
  sessionKey = null;
  lastKeyExchangeSalt = null;
  sendCounter = 0;
  seenNonces.clear();
}

rl.on("line", (line) => {
  if (!isAuthenticated) {
    console.log(chalk.red("⚠ Please login/signup first."));
    showAuthMenu();
    return;
  }
  if (chatPartner) {
    if (line.startsWith("/")) {
      const arr = line.split(" ");
      const command = arr[0].substring(1).toLowerCase();
      const target = arr[1] || null;
      if (command === "disconnect") {
        ws.send(JSON.stringify({ type: "COMMAND", msg: { command, target } }));
        resetSecureState();
        offlineMsgs = false;
        rl.prompt();
        return;
      }
      ws.send(JSON.stringify({ type: "COMMAND", msg: { command, target } }));
      rl.prompt();
      return;
    }
    if (!sessionKey && !offlineMsgs) {
      console.log(chalk.yellow("⏳ Key exchange in progress… please wait."));
      rl.prompt();
      return;
    }
    if (offlineMsgs) {
      ws.send(JSON.stringify({ type: "OFFLINE_MESSAGE", to: chatPartner, msg: line.trim() }));
      rl.prompt();
      return;
    }
    const payload = aesGcmEncrypt(sessionKey, line.trim(), null);
    payload.counter = sendCounter++;
    ws.send(JSON.stringify({ type: "ENCRYPTED_MESSAGE", to: chatPartner, payload }));
    rl.prompt();
    return;
  }
  if (line.startsWith("/")) {
    const arr = line.split(" ");
    const command = arr[0].substring(1).toLowerCase();
    const target = arr[1] || null;
    ws.send(JSON.stringify({ type: "COMMAND", msg: { command, target } }));
  } else {
    ws.send(JSON.stringify({ type: "CHAT", msg: line }));
  }
  rl.prompt();
});

ws.on("close", () => {
  console.log(chalk.red("🔌 Server disconnected. Exiting..."));
  resetChatState();
  process.exit(0);
});
ws.on("error", (err) => {
  console.error(chalk.red("❌ WebSocket error:"), err);
  resetChatState();
});
rl.on("close", () => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "DISCONNECT" }));
    ws.close();
  }
  process.exit(0);
});
