const bcrypt = require("bcrypt");
const User = require("../models/userModel");
const Msg = require("../models/msgModel"); // Add this at the top

const activeConnections = new Map(); // userId → ws

async function handleAuth(ws, message) {
  try {
    let user;

    if (message.type === "SIGNUP") {
      const { email, password, username } = message.msg;

      const existingEmail = await User.findOne({ email });
      const existingUsername = await User.findOne({ username });

      if (existingEmail || existingUsername) {
        ws.send(
          JSON.stringify({
            msg: "Email or Username already exists",
            type: "AUTH_RESPONSE",
            action: "signup",
          })
        );
        return;
      }

      const hashedPass = await bcrypt.hash(password, 10);
      user = new User({
        username,
        email,
        password: hashedPass,
        isOnline: true,
      });
      await user.save();

      const userObj = user.toObject();
      delete userObj.password;

      // store connection
      activeConnections.set(user._id.toString(), ws);
      ws.user = user;

      ws.send(
        JSON.stringify({
          msg: "positive",
          type: "AUTH_RESPONSE",
          action: "signup",
          user: userObj,
        })
      );
    } else if (message.type === "LOGIN") {
      const { usernameOrEmail, password } = message.msg;

      const query = {
        $or: [{ username: usernameOrEmail }, { email: usernameOrEmail }],
      };

      user = await User.findOne(query).select("+password");
      if (!user) throw new Error("No User found");

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) throw new Error("Invalid Password");

      user.isOnline = true;
      await user.save();

      const userObj = user.toObject();
      delete userObj.password;

      // store connection
      activeConnections.set(user._id.toString(), ws);
      ws.user = user;

      ws.send(
        JSON.stringify({
          msg: "positive",
          type: "AUTH_RESPONSE",
          action: "login",
          user: userObj,
        })
      );

      const unreadMsgs = await Msg.find({
        toUserId: user._id,
        isDelivered: false,
      }).populate("fromUserId", "username");
      console.log(unreadMsgs);
      if (unreadMsgs.length > 0) {
        ws.send(
          JSON.stringify({
            type: "UNREAD_MESSAGES",
            messages: unreadMsgs.map((msg) => ({
              from: msg.fromUserId.username,
              text: msg.content || msg.encryptedContent, // ✅ fixed here
              sentAt: msg.createdAt, //format it better
            })),
          })
        );

        // Mark as delivered
        await Msg.updateMany(
          { _id: { $in: unreadMsgs.map((m) => m._id) } },
          { $set: { isDelivered: true } }
        );
      }
    }

    // Broadcast user online
    broadcastAll(ws.user.username,`user '${ws.user.username}' just came online`);
  } catch (err) {
    ws.send(JSON.stringify({ type: "AUTH_ERROR", error: err.message }));
  }
}

function broadcastAll(user,data) {
  activeConnections.forEach((client) => {
    if (client.readyState === 1 && client.user.username!==user) {
      client.send(JSON.stringify(data));
    }
  });
}

function handleDisconnect(ws) {
  if (ws.user) {
    ws.user.isOnline = false;
    ws.user
      .save()
      .then(() => {
        activeConnections.delete(ws.user._id.toString());
        console.log(`${ws.user.username} disconnected`);
        broadcastAll(ws.user.username,`user ${ws.user.username} just went offline`);
      })
      .catch((err) => console.error("Error saving user status:", err));
  }
}

module.exports = {
  handleAuth,
  activeConnections,
  broadcastAll,
  handleDisconnect,
};
