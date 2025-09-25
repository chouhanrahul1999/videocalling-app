import { WebSocket, WebSocketServer } from "ws";

const wss = new WebSocketServer({ port: 8080 });

// Track all connected users
const users: { id: string; ws: WebSocket }[] = [];

function broadcastExceptSender(sender: WebSocket, data: any) {
  for (const user of users) {
    if (user.ws !== sender && user.ws.readyState === WebSocket.OPEN) {
      user.ws.send(data);
    }
  }
}

function getUserId(ws: WebSocket): string | undefined {
  return users.find((u) => u.ws === ws)?.id;
}

wss.on("connection", function connection(ws) {
  ws.on("error", console.error);

  // Assign a unique ID to each user
  const userId = Math.random().toString(36).substr(2, 9);
  users.push({ id: userId, ws });
  ws.send(JSON.stringify({ type: "welcome", id: userId }));

  ws.on("close", () => {
    // Remove user on disconnect
    const idx = users.findIndex((u) => u.ws === ws);
    if (idx !== -1) users.splice(idx, 1);
    // Notify others
    broadcastExceptSender(ws, JSON.stringify({ type: "user-left", id: userId }));
  });

  ws.on("message", function message(data: any) {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }

    // Attach sender ID to all messages
    msg.from = userId;

    if (["createOffer", "createAnswer", "iceCandidate", "chat"].includes(msg.type)) {
      // If a target is specified, send only to that user, else broadcast to all except sender
      if (msg.target) {
        const targetUser = users.find((u) => u.id === msg.target);
        if (targetUser && targetUser.ws.readyState === WebSocket.OPEN) {
          targetUser.ws.send(JSON.stringify(msg));
        }
      } else {
        broadcastExceptSender(ws, JSON.stringify(msg));
      }
    } else if (msg.type === "list-users") {
      // Send back the list of other users
      const others = users.filter((u) => u.ws !== ws).map((u) => u.id);
      ws.send(JSON.stringify({ type: "user-list", users: others }));
    }
  });
});
