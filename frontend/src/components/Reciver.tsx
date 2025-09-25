import { useEffect, useRef, useState } from "react";

export const Reciver = () => {
  const [status, setStatus] = useState<"disconnected" | "connected">("disconnected");
  const [userId, setUserId] = useState<string>("");
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [iceBuffer, setIceBuffer] = useState<RTCIceCandidateInit[]>([]);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(true);
  type ChatMessage = { id: string; author: string; text: string; time: string; me?: boolean };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");

  // Ensure remote video element is updated when remoteStream changes
  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      // Try to force playback in case autoplay is blocked
      remoteVideoRef.current.play().catch((e) => {
        console.warn('[Reciver] Video play() failed:', e);
      });
    }
    if (remoteVideoRef.current && !remoteStream) {
      remoteVideoRef.current.srcObject = null;
    }
  }, [remoteStream]);

  useEffect(() => {
    const socket = new WebSocket("ws://localhost:8080");
    socket.onopen = () => {
      setStatus("connected");
    };
    socket.onclose = () => setStatus("disconnected");
    (window as any).receiverSocket = socket;

    // Unified message handler for chat and signaling (one-to-one)
    const handleMessage = async (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        console.log('[Reciver] WS message:', data);
        if (data.type === "welcome") {
          setUserId(data.id);
          console.log('[Reciver] My userId:', data.id);
        } else if (data.type === "chat") {
          setMessages((prev) => [...prev, { id: String(Date.now()), author: data.author || "Peer", text: data.text, time: data.time }]);
        } else if (data.type === "createOffer") {
          console.log('[Reciver] Received offer:', data);
          let pc = pcRef.current;
          if (!pc) {
            pc = new RTCPeerConnection();
            pcRef.current = pc;
            pc.ontrack = (event) => {
              console.log('[Reciver] ontrack event:', event);
              if (event.streams && event.streams[0]) {
                setRemoteStream(event.streams[0]);
                console.log('[Reciver] Set remote stream in state');
              } else {
                console.warn('[Reciver] ontrack event but no streams:', event);
              }
            };
            pc.oniceconnectionstatechange = () => {
              if (pc) {
                console.log('[Reciver] ICE state:', pc.iceConnectionState);
              }
            };
            pc.onconnectionstatechange = () => {
              if (pc) {
                console.log('[Reciver] Connection state:', pc.connectionState);
              }
            };
          }
          try {
            await pc.setRemoteDescription(data.sdp);
            console.log('[Reciver] Set remote description:', data.sdp);
            // Add any buffered ICE candidates
            for (const candidate of iceBuffer) {
              try {
                await pc.addIceCandidate(candidate);
                console.log('[Reciver] Added buffered ICE candidate:', candidate);
              } catch (err) {
                console.error('[Reciver] Error adding buffered ICE:', err);
              }
            }
            setIceBuffer([]);
          } catch (err) {
            console.error('[Reciver] Error setting remote description:', err);
          }
          try {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            console.log('[Reciver] Created and set local answer:', answer);
            socket.send(
              JSON.stringify({
                type: "createAnswer",
                sdp: pc.localDescription,
                target: data.from,
              })
            );
            console.log('[Reciver] Sent answer to sender:', data.from);
          } catch (err) {
            console.error('[Reciver] Error creating/sending answer:', err);
          }
        } else if (data.type === "iceCandidate") {
          let pc = pcRef.current;
          if (pc && pc.remoteDescription && pc.remoteDescription.type) {
            try {
              await pc.addIceCandidate(data.candidate);
              console.log('[Reciver] Added ICE candidate:', data.candidate);
            } catch (err) {
              console.error('[Reciver] Error adding ICE candidate:', err);
            }
          } else {
            setIceBuffer((prev) => [...prev, data.candidate]);
            console.log('[Reciver] Buffered ICE candidate:', data.candidate);
          }
        } else if (data.type === "user-left") {
          if (pcRef.current) pcRef.current.close();
          pcRef.current = null;
          setRemoteStream(null);
          setIceBuffer([]);
          console.log('[Reciver] User left');
        }
      } catch (err) {
        console.error('[Reciver] Error handling WS message:', err);
      }
    };
    socket.addEventListener("message", handleMessage);
    return () => {
      socket.removeEventListener("message", handleMessage);
      (window as any).receiverSocket = undefined;
      if (pcRef.current) pcRef.current.close();
      pcRef.current = null;
      setRemoteStream(null);
      setIceBuffer([]);
    };
    // eslint-disable-next-line
  }, []);

  // No need for createPeerConnection helper in one-to-one mode

  const setVol = (v: number) => {
    setVolume(v);
    if (remoteVideoRef.current) remoteVideoRef.current.volume = v;
  };

  const enterPip = async () => {
    try {
      const video = remoteVideoRef.current;
      if (video && (document as any).pictureInPictureEnabled) {
        if ((document as any).pictureInPictureElement) {
          await (document as any).exitPictureInPicture();
        } else {
          await (video as any).requestPictureInPicture();
        }
      }
    } catch {}
  };

 const enterFullscreen = async () => {
  const video = remoteVideoRef.current;
  if (video) {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (video.requestFullscreen) {
      await video.requestFullscreen();
    }
  }
};

  const sendMessage = (socket?: WebSocket) => {
    const text = draft.trim();
    if (!text) return;
    const now = new Date();
    const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [...prev, { id: String(now.getTime()), author: 'You', text, time, me: true }]);
    if (socket) socket.send(JSON.stringify({ type: 'chat', author: 'Receiver', text, time }));
    setDraft('');
  };

  // removed duplicate mock state

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-100">
      <header className="sticky top-0 z-10 border-b border-white/10 bg-black/20 backdrop-blur w-full">
        <div className="flex items-center justify-between px-6 py-4 w-full">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded bg-gradient-to-br from-blue-500 to-sky-500" />
            <span className="text-lg font-semibold tracking-tight">Nebula Meet</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm">
            <span className={`h-2 w-2 rounded-full ${status === "connected" ? "bg-green-500" : "bg-red-500"}`}></span>
            {status === "connected" ? "Signaling connected" : "Disconnected"}
          </div>
        </div>
      </header>
      <main className="w-fit h-full grid grid-cols-1 gap-6 p-6 lg:grid-cols-[1fr_320px]">
        <section className="rounded-2xl border border-white/10 bg-white/5 shadow-2xl shadow-black/40">
          <div className="relative overflow-hidden rounded-2xl bg-black p-4 flex flex-wrap gap-4 justify-center items-center min-h-[350px]">
            {!remoteStream && (
              <div className="text-center text-white/60 w-full">No remote video stream</div>
            )}
            {remoteStream && (
              <video
                ref={remoteVideoRef}
                className="rounded-lg shadow-lg bg-black"
                style={{ width: "100%", maxWidth: 600, }}
                playsInline
                autoPlay
                muted={isMuted}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-white/10 bg-black/40 px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="opacity-70">Volume</span>
              <input className="w-40" type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVol(parseFloat(e.target.value))} />
            </div>
            <button
              className="rounded-md border border-white/15 bg-white/5 px-3 py-2"
              onClick={() => setIsMuted((m) => !m)}
              disabled={!remoteStream}
            >
              {isMuted ? 'Unmute' : 'Mute'}
            </button>
            <button className="rounded-md border border-white/15 bg-white/5 px-3 py-2" onClick={enterPip}>
              PiP
            </button>
            <button className="rounded-md border border-white/15 bg-white/5 px-3 py-2" onClick={enterFullscreen}>
              Fullscreen
            </button>
            <div className="ml-auto inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/30 px-3 py-1 text-xs">
              <span className="opacity-70">Latency</span>
              <span className="font-medium">—</span>
            </div>
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl border border-white/10 bg-white/5">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="text-sm font-semibold tracking-wide text-white/90">Chat</h2>
              <div className="rounded-full bg-blue-500/20 px-2 py-0.5 text-xs text-blue-300">All Chat</div>
            </div>
            <div className="max-h-[360px] space-y-3 overflow-y-auto px-4 py-3">
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.me ? 'justify-end' : 'justify-start'}`}>
                  <div className={`${m.me ? 'bg-blue-600 text-white' : 'bg-white/10 text-white'} max-w-[80%] rounded-xl px-3 py-2 text-sm`}>
                    <div className="mb-1 text-[11px] opacity-80">{m.me ? 'You' : m.author} • {m.time}</div>
                    <div>{m.text}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 border-t border-white/10 p-3">
              <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' ? sendMessage((window as any).receiverSocket) : null} placeholder="Write your message..." className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-blue-500" />
              <button onClick={() => sendMessage((window as any).receiverSocket)} className="rounded-lg bg-blue-600 px-3 py-2 text-sm text-white hover:bg-blue-500">Send</button>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}
