const express = require('express');
const http = require('http');
const WebSocket = require('ws');
require('dotenv').config();

const dbConnect = require('./src/db-connect');
const { handleMessage, handleDisconnect } = require('./src/websocket/messageHandler');
const { activeConnections } = require('./src/websocket/authHandler');

const app = express();
const port = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// app.use('/api/v1/user', userRouter);

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

wss.on('connection', (ws) => {
    console.log('New WebSocket connection');
    ws.serverActiveConnections = activeConnections;

    ws.on('message', (rawBuffer) => {
        const str = rawBuffer.toString().trim();
        let obj = JSON.parse(str);// this object have [type, msg]
        // console.log('received on server.js:', obj);
        handleMessage(ws, obj);
    });

    ws.on('close', () => handleDisconnect(ws, activeConnections));

});

dbConnect.then(() => console.log('DB connected'));

server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
});
