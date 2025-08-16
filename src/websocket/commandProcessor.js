const User = require('../models/userModel');
const { activeConnections } = require('./authHandler');
async function processCommand(ws, msg) {
    const { command, target } = msg || {};
    try {
        switch (command) {
            case 'online':
                ws.send(JSON.stringify({
                    type: 'COMMAND_RESPONSE',
                    command,
                    success: true,
                    data: { 
                        onlineUsers: Array.from(activeConnections.values())
                            .filter(c => c.user) // only authenticated users
                            .map(c => c.user.username) 
                    }
                }));
                break;

            case 'email': {
                const user = await User.findOne({ username: target });
                ws.send(JSON.stringify({
                    type: 'COMMAND_RESPONSE',
                    command,
                    success: !!user,
                    data: user ? { email: user.email } : {},
                    error: user ? null : 'User not found'
                }));
                break;
            }

            case 'connect': {
                const targetUser = await User.findOne({ username: target });
                if (!targetUser) {
                    return ws.send(JSON.stringify({
                        type: 'COMMAND_RESPONSE',
                        command,
                        target,
                        success: false,
                        error: 'User not found'
                    }));
                }

                // find their ws connection
                let targetWs = null;
                for (const client of activeConnections.values()) {
                    if (client.user && client.user.username === target) {
                        targetWs = client;
                        break;
                    }
                }

                if (ws.chatPartner) {
                    ws.send(JSON.stringify({
                        type: 'COMMAND_RESPONSE',
                        command,
                        success: false,
                        error: 'You are already connected to someone else. Use /disconnect first.'
                    }));
                    return;
                }

                if (targetWs) {
                    ws.chatPartner = targetWs;
                    targetWs.chatPartner = ws;

                    // notify both sides
                    //initiator
                    ws.send(JSON.stringify({
                        type: 'COMMAND_RESPONSE',
                        command,
                        target,
                        success: true,
                        data: { message: `Key Exchange to ${target} is Initiated` }
                    }));

                    // targetWs.send(JSON.stringify({
                    //     type: 'COMMAND_RESPONSE',
                    //     command,
                    //     target: ws.user.username, // The initiator is the target for the recipient
                    //     success: true,
                    //     data: { message: `${ws.user.username} is trying to connect with you.` }
                    // }));
                } else {
                    // User is offline, but allow connection for offline messaging
                    ws.chatPartner = { user: targetUser }; // Not a ws, just user info
                    ws.send(JSON.stringify({
                        type: 'COMMAND_RESPONSE',
                        offlineTexts:true,
                        command,
                        target,
                        success: true,
                        data: { message: `Connected to ${target} (offline user, messages will be delivered when they come online)` }
                    }));
                }
                break;
            }

            case 'disconnect':
                if (ws.chatPartner && ws.chatPartner.send) { // Check if chatPartner is a ws connection
                    ws.chatPartner.send(JSON.stringify({
                        type: 'COMMAND_RESPONSE',
                        command,
                        success: true,
                        data: { message: `Disconnected from ${ws.user.username}` }
                    }));
                    ws.chatPartner.chatPartner = null; // Clear partner's partner
                }
                ws.chatPartner = null; // Clear own partner state

                ws.send(JSON.stringify({
                    type: 'COMMAND_RESPONSE',
                    command,
                    success: true,
                    data: { message: 'You have been disconnected.' }
                }));
                break;

            default:
                ws.send(JSON.stringify({
                    type: 'COMMAND_RESPONSE',
                    command,
                    success: false,
                    error: 'Unknown command'
                }));
        }
    } catch (err) {
        ws.send(JSON.stringify({
            type: 'COMMAND_RESPONSE',
            command,
            success: false,
            error: err.message
        }));
    }
}

module.exports = { processCommand };
