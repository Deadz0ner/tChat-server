const {
  handleAuth,
  handleDisconnect,
  activeConnections,
} = require("./authHandler");
const { processCommand } = require("./commandProcessor");
const Msg = require("../models/msgModel"); // Add this at the top

async function handleMessage(ws, message) {
  console.log("Received:", message);
  switch (message.type) {
    case "LOGIN":
      // console.log('forwarded to handleAuth')
      await handleAuth(ws, message);
      break;
    case "SIGNUP":
      // console.log('forwarded to handleAuth')
      await handleAuth(ws, message);
      break;
    case "COMMAND":
      await processCommand(ws, message.msg);
      break;

    case "KEY_EXCHANGE_INIT": {
      let toWs = [...activeConnections.values()].find(
        (val) => val.user.username === message.to
      );

      if (!toWs) {
        console.error(`User ${message.to} not found for key exchange`);
        return;
      }

      toWs.send(
        JSON.stringify({
          type: "KEY_EXCHANGE_INIT",
          from: ws.user.username,
          salt: message.salt,
          pubKey: message.pubKey,
        })
      );
      break;
    }

    case "KEY_EXCHANGE_RESP": {
      const toWs = [...activeConnections.values()].find(
        (val) => val.user.username === message.to
      );

      if (!toWs) {
        console.error(`User ${message.to} not found for key exchange response`);
        return;
      }

      // Correctly relay the response to the original initiator
      toWs.send(
        JSON.stringify({
          type: "KEY_EXCHANGE_RESP", // Correct type
          from: ws.user.username,
          pubKey: message.pubKey, // Forward the public key
        })
      );
      break;
    }

    case "ENCRYPTED_MESSAGE": {
      if (!ws.chatPartner) {
        return ws.send(
          JSON.stringify({
            type: "ERROR",
            message: "You are not connected to anyone.",
          })
        );
      }

      const recipientUsername = message.to;
      // User must be in an active chat, so we can trust ws.chatPartner.user
      const recipient = ws.chatPartner.user;

      // Find the recipient's WebSocket connection from the active list
      const recipientWs = activeConnections.get(recipient._id.toString());

      if (recipientWs && recipientWs.readyState === 1) {
        // --- Recipient is ONLINE ---
        recipientWs.send(
          JSON.stringify({
            type: "ENCRYPTED_MESSAGE",
            from: ws.user.username,
            payload: message.payload,
          })
        );
      } else {
        // --- Recipient is OFFLINE ---
        await Msg.create({
          fromUserId: ws.user._id,
          toUserId: recipient._id,
          encryptedContent: message.payload.ciphertext,
          nonce: message.payload.nonce,
          authTag: message.payload.tag,
          messageType: "text",
          isDelivered: false, // Mark as not delivered
        });
        console.log(message.msg);

        ws.send(
          JSON.stringify({
            type: "INFO",
            message: `User ${recipient.username} is offline. Message will be delivered upon their next login.`,
          })
        );
      }
      break;
    }
    case "OFFLINE_MESSAGE": {
      if (!ws.chatPartner) {
        return ws.send(
          JSON.stringify({
            type: "ERROR",
            message: "No active chat partner.",
          })
        );
      }

      const recipient = ws.chatPartner.user;
      const recipientWs = activeConnections.get(recipient._id.toString());

      if (recipientWs && recipientWs.readyState === 1) {
        // Recipient is online — just send as a normal CHAT
        recipientWs.send(
          JSON.stringify({
            type: "CHAT",
            from: ws.user.username,
            text: message.msg,
          })
        );
      } else {
        // Recipient is offline — save as unencrypted
        await Msg.create({
          fromUserId: ws.user._id,
          toUserId: recipient._id,
          sessionId: "someSessionId",
          encryptedContent: message.msg, // store plain text here
          nonce: "",
          authTag: "",
          messageType: "text",
          isDelivered: false,
          isRead: false,
        });
        console.log(`Saved offline message for ${recipient.username}:`, message.msg);

        // ws.send(
        //   JSON.stringify({
        //     type: "INFO",
        //     message: `User ${recipient.username} is offline. Message saved without encryption.`,
        //   })
        // );
      }
      break;
    }

    case "CHAT":
      if (!ws.chatPartner) {
        ws.send(
          JSON.stringify({
            type: "WARNING",
            message:
              "You are not connected to anyone. msg is being Broadcasted to every Online user.",
          })
        );
        // Broadcast
        for (let [_, client] of activeConnections) {
          if (client !== ws) {
            client.send(
              JSON.stringify({
                type: "CHAT",
                from: ws.user?.username,
                text: message.msg,
              })
            );
          }
        }
      } else {
        // Direct message
        const target = activeConnections.get(
          ws.chatPartner.user._id.toString()
        );
        if (target && target.readyState === 1) {
          // Recipient is online, send directly
          target.send(
            JSON.stringify({
              type: "CHAT",
              from: ws.user?.username,
              text: message.msg,
            })
          );
          // Optionally, save to DB as delivered
          await Msg.create({
            fromUserId: ws.user._id,
            toUserId: ws.chatPartner.user._id,
            sessionId: "someSessionId", // Replace with actual session logic if needed
            encryptedContent: message.msg.text || message.msg, // Adjust as per your encryption logic
            nonce: "", // Fill if using encryption
            authTag: "", // Fill if using encryption
            messageType: "text",
            isDelivered: true,
            isRead: false,
          });
        } else {
          // Recipient is offline, save to DB as undelivered
          await Msg.create({
            fromUserId: ws.user._id,
            toUserId: ws.chatPartner.user._id,
            sessionId: "someSessionId", // Replace with actual session logic if needed
            encryptedContent: message.msg.text || message.msg, // Adjust as per your encryption logic
            nonce: "", // Fill if using encryption
            authTag: "", // Fill if using encryption
            messageType: "text",
            isDelivered: false,
            isRead: false,
          });
          ws.send(
            JSON.stringify({
              type: "INFO",
              message:
                "User is offline. Message will be delivered when they come online.",
            })
          );
        }
      }
      break;
    case "DISCONNECT":
      handleDisconnect(ws);
      break;
    default:
      ws.send(JSON.stringify({ type: "ERROR", error: "Unknown message type" }));
  }
}

module.exports = { handleMessage, handleDisconnect };
