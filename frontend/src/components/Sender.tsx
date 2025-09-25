import { useEffect, useRef, useState } from "react";

export const Sender = () => {
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [userId, setUserId] = useState<string>("");
  const [userList, setUserList] = useState<string[]>([]);
  const [targetId, setTargetId] = useState<string>("");
  const [, setPc] = useState<RTCPeerConnection | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [status, setStatus] = useState<"disconnected" | "connected">(
    "disconnected"
  );
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCamOn, setIsCamOn] = useState(true);
  const [bitrateKbps, setBitrateKbps] = useState<number | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [resolution, setResolution] = useState<string>("—");
  const lastStatsRef = useRef<{ bytes: number; ts: number } | null>(null);
  const statsTimerRef = useRef<number | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>("");
  const [selectedMicId, setSelectedMicId] = useState<string>("");
  type ChatMessage = {
    id: string;
    author: string;
    text: string;
    time: string;
    me?: boolean;
  };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const sendMessage = () => {
    const text = draft.trim();
    if (!text) return;
    const now = new Date();
    const time = now.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    setMessages((prev) => [
      ...prev,
      { id: String(now.getTime()), author: "You", text, time, me: true },
    ]);
    if (socket) {
      socket.send(
        JSON.stringify({ type: "chat", author: "Sender", text, time })
      );
    }
    setDraft("");
  };

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:8080");
    ws.onopen = () => {
      setStatus("connected");
    };
    ws.onclose = () => setStatus("disconnected");
    setSocket(ws);

    // Unified message handler for chat and signaling
    const handleMessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "welcome") {
          setUserId(data.id);
          // Request user list after getting our ID
          ws.send(JSON.stringify({ type: "list-users" }));
        } else if (data.type === "user-list") {
          setUserList(data.users);
          if (data.users.length > 0 && !targetId) setTargetId(data.users[0]);
        } else if (data.type === "user-left") {
          setUserList((prev) => prev.filter((id) => id !== data.id));
          if (targetId === data.id) setTargetId("");
        } else if (data.type === "chat") {
          setMessages((prev) => [
            ...prev,
            {
              id: String(Date.now()),
              author: data.author || "Peer",
              text: data.text,
              time: data.time,
            },
          ]);
        } else if (data.type === "createAnswer") {
          peerRef.current?.setRemoteDescription(data.sdp);
        } else if (data.type === "iceCandidate") {
          peerRef.current?.addIceCandidate(data.candidate);
        }
      } catch {}
    };
    ws.addEventListener("message", handleMessage);
    return () => {
      ws.removeEventListener("message", handleMessage);
      ws.close();
    };
  }, [targetId]);

  useEffect(() => {
    // Preload device lists
    const loadDevices = async () => {
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      } catch {}
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all.filter((d) => d.kind === "videoinput");
      const mics = all.filter((d) => d.kind === "audioinput");
      setCameras(cams);
      setMicrophones(mics);
      if (!selectedCameraId && cams[0]?.deviceId)
        setSelectedCameraId(cams[0].deviceId);
      if (!selectedMicId && mics[0]?.deviceId)
        setSelectedMicId(mics[0].deviceId);
    };
    loadDevices();
  }, []);

  const startSendingVideo = async () => {
    if (!socket) {
      alert("socket not found");
      return;
    }
    if (!targetId) {
      alert("No user to call");
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: selectedCameraId
        ? { deviceId: { exact: selectedCameraId } }
        : true,
      audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true,
    });
    console.log('[Sender] Got local stream:', stream);
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
      localVideoRef.current.muted = true;
      await localVideoRef.current.play();
      const v = localVideoRef.current as HTMLVideoElement;
      const updateRes = () => setResolution(`${v.videoWidth}x${v.videoHeight}`);
      v.onloadedmetadata = updateRes;
      v.onresize = updateRes as any;
    }

    const peer = new RTCPeerConnection();
    setPc(peer);
    peerRef.current = peer;
    // Add all video tracks to the peer connection
    stream.getTracks().forEach((track) => {
      peer.addTrack(track, stream);
      console.log('[Sender] Added track:', track, 'to peer:', peer);
    });

    peer.onicecandidate = (event) => {
      if (event.candidate) {
        console.log('[Sender] Sending ICE candidate:', event.candidate);
        socket.send(
          JSON.stringify({ type: "iceCandidate", candidate: event.candidate, target: targetId })
        );
      }
    };

    const offer = await peer.createOffer();
    console.log('[Sender] Created offer:', offer);
    await peer.setLocalDescription(offer);
    console.log('[Sender] Set local description:', peer.localDescription);
    socket.send(
      JSON.stringify({ type: "createOffer", sdp: peer.localDescription, target: targetId })
    );
    console.log('[Sender] Sent offer to target:', targetId);

    setIsStreaming(true);
  };

  const stopStreaming = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    peerRef.current?.getSenders().forEach((s) => {
      try {
        s.replaceTrack(null);
      } catch {}
    });
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setIsStreaming(false);
    setIsMicOn(true);
    setIsCamOn(true);
    setBitrateKbps(null);
    setFps(null);
    setResolution("—");
    if (statsTimerRef.current) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
  };

  const toggleMic = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    stream
      .getAudioTracks()
      .forEach((track) => (track.enabled = !track.enabled));
    setIsMicOn(stream.getAudioTracks().some((t) => t.enabled));
  };

  const toggleCam = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    stream
      .getVideoTracks()
      .forEach((track) => (track.enabled = !track.enabled));
    setIsCamOn(stream.getVideoTracks().some((t) => t.enabled));
  };

  const startScreenShare = async () => {
    try {
      const displayStream: MediaStream = await (
        navigator.mediaDevices as any
      ).getDisplayMedia({ video: true, audio: false });
      screenStreamRef.current = displayStream;
      const screenTrack = displayStream.getVideoTracks()[0];
      const sender = peerRef.current
        ?.getSenders()
        .find((s) => s.track && s.track.kind === "video");
      if (sender && screenTrack) {
        await sender.replaceTrack(screenTrack);
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
      }
      screenTrack.addEventListener("ended", () => {
        const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
        if (sender) sender.replaceTrack(camTrack);
        if (localVideoRef.current && localStreamRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current;
        }
      });
    } catch {}
  };

  useEffect(() => {
    // Keyboard shortcuts for desktop
    const handler = (e: KeyboardEvent) => {
      if (e.target && (e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key === "m" || e.key === "M") toggleMic();
      if (e.key === "c" || e.key === "C") toggleCam();
      if (e.key === "s" || e.key === "S") startScreenShare();
      if (e.key === "f" || e.key === "F") enterFullscreen();
      if (e.key === "p" || e.key === "P") enterPip();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isStreaming, isMicOn, isCamOn]);

  useEffect(() => {
    // Stats polling while streaming
    if (!isStreaming || !peerRef.current) return;
    if (statsTimerRef.current) window.clearInterval(statsTimerRef.current);
    lastStatsRef.current = null;
    statsTimerRef.current = window.setInterval(async () => {
      const pc = peerRef.current;
      if (!pc) return;
      try {
        const report = await pc.getStats();
        let bytes = 0;
        let frames = 0;
        report.forEach((s) => {
          // outbound-rtp for video
          if (
            s.type === "outbound-rtp" &&
            (s as any).kind === "video" &&
            !(s as any).isRemote
          ) {
            bytes += (s as any).bytesSent || 0;
          }
          if (
            s.type === "track" &&
            (s as any).kind === "video" &&
            (s as any).framesPerSecond
          ) {
            frames = (s as any).framesPerSecond;
          }
        });
        const now = performance.now();
        if (lastStatsRef.current) {
          const dt = now - lastStatsRef.current.ts;
          const dbytes = Math.max(0, bytes - lastStatsRef.current.bytes);
          const kbps = (dbytes * 8) / dt; // kbits per ms
          setBitrateKbps(Math.round(kbps * 1000)); // to kbps
        }
        lastStatsRef.current = { bytes, ts: now };
        setFps(frames || null);
      } catch {}
    }, 1000);
    return () => {
      if (statsTimerRef.current) window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    };
  }, [isStreaming]);

  const switchCamera = async (deviceId: string) => {
    setSelectedCameraId(deviceId);
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId } },
      });
      const newTrack = newStream.getVideoTracks()[0];
      const sender = peerRef.current
        ?.getSenders()
        .find((s) => s.track && s.track.kind === "video");
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t) => t.stop());
        localStreamRef.current.addTrack(newTrack);
      }
      if (localVideoRef.current)
        localVideoRef.current.srcObject = localStreamRef.current || newStream;
    } catch {}
  };

  const switchMic = async (deviceId: string) => {
    setSelectedMicId(deviceId);
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId } },
      });
      const newTrack = newStream.getAudioTracks()[0];
      const sender = peerRef.current
        ?.getSenders()
        .find((s) => s.track && s.track.kind === "audio");
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((t) => t.stop());
        localStreamRef.current.addTrack(newTrack);
      }
    } catch {}
  };

  const enterPip = async () => {
    try {
      if (localVideoRef.current && (document as any).pictureInPictureEnabled) {
        if ((document as any).pictureInPictureElement) {
          await (document as any).exitPictureInPicture();
        } else {
          await (localVideoRef.current as any).requestPictureInPicture();
        }
      }
    } catch {}
  };

  const enterFullscreen = async () => {
    const container = localVideoRef.current?.parentElement;
    try {
      if (!container) return;
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if ((container as any).requestFullscreen) {
        await (container as any).requestFullscreen();
      }
    } catch {}
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-100">
      {/* Removed max-w-7xl and centering from header/main */}
      <header className="sticky top-0 z-10 border-b border-white/10 bg-black/20 backdrop-blur w-full">
        <div className="flex items-center justify-between px-8 py-4 w-full">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded bg-gradient-to-br from-indigo-500 to-purple-500" />
            <span className="text-lg font-semibold tracking-tight">
              Nebula Meet
            </span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm">
            <span
              className={`h-2 w-2 rounded-full ${status === "connected" ? "bg-green-500" : "bg-red-500"}`}
            ></span>
            {status === "connected" ? "Signaling connected" : "Disconnected"}
          </div>
        </div>
      </header>
      <main className="w-full h-full grid grid-cols-1 gap-6 p-8 lg:grid-cols-[1fr_360px]">
        <section className="rounded-2xl border border-white/10 bg-white/5 shadow-2xl shadow-black/40">
          <div className="relative overflow-hidden rounded-2xl bg-black">
            <div className="relative w-full pt-[56.25%]">
              <video
                ref={localVideoRef}
                className="absolute left-0 top-0 h-full w-full object-cover"
                playsInline
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-white/10 bg-black/30/80 px-4 py-3 backdrop-blur">
              <button
                className="rounded-md bg-gradient-to-br from-indigo-500 to-purple-500 px-4 py-2 text-white disabled:cursor-not-allowed disabled:opacity-60"
                onClick={startSendingVideo}
                disabled={isStreaming}
              >
                {isStreaming ? "Streaming..." : "Start"}
              </button>
              <button
                className="rounded-md border border-white/15 bg-white/5 px-4 py-2 disabled:opacity-60"
                onClick={stopStreaming}
                disabled={!isStreaming}
              >
                Stop
              </button>
              <button
                className={`rounded-md border px-4 py-2 ${
                  isMicOn
                    ? "border-white/15 bg-white/5"
                    : "border-red-500/30 bg-red-500/10"
                }`}
                onClick={toggleMic}
                disabled={!isStreaming}
              >
                {isMicOn ? "Mute Mic" : "Unmute Mic"}
              </button>
              <button
                className={`rounded-md border px-4 py-2 ${
                  isCamOn
                    ? "border-white/15 bg-white/5"
                    : "border-red-500/30 bg-red-500/10"
                }`}
                onClick={toggleCam}
                disabled={!isStreaming}
              >
                {isCamOn ? "Turn Camera Off" : "Turn Camera On"}
              </button>
              <button
                className="rounded-md border border-white/15 bg-white/5 px-4 py-2 disabled:opacity-60"
                onClick={startScreenShare}
                disabled={!isStreaming}
              >
                Share Screen
              </button>
              <button
                className="rounded-md border border-white/15 bg-white/5 px-3 py-2"
                onClick={enterPip}
              >
                PiP
              </button>
              <button
                className="rounded-md border border-white/15 bg-white/5 px-3 py-2"
                onClick={enterFullscreen}
              >
                Fullscreen
              </button>
              <div className="ml-auto flex items-center gap-3 text-xs">
                <div className="inline-flex items-center gap-2 rounded-md border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Live
                </div>
                <div className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/30 px-3 py-1">
                  <span className="opacity-70">Bitrate</span>
                  <span className="font-medium">
                    {bitrateKbps ? `${bitrateKbps} kbps` : "—"}
                  </span>
                </div>
                <div className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/30 px-3 py-1">
                  <span className="opacity-70">FPS</span>
                  <span className="font-medium">{fps ?? "—"}</span>
                </div>
                <div className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/30 px-3 py-1">
                  <span className="opacity-70">Res</span>
                  <span className="font-medium">{resolution}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          {/* Chat section moved to top */}
          <div className="rounded-2xl border border-white/10 bg-white/5">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="text-sm font-semibold tracking-wide text-white/90">
                Chat
              </h2>
              <div className="rounded-full bg-blue-500/20 px-2 py-0.5 text-xs text-blue-300">
                All Chat
              </div>
            </div>
            <div className="max-h-[360px] space-y-3 overflow-y-auto px-4 py-3">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.me ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`${
                      m.me ? "bg-blue-600 text-white" : "bg-white/10 text-white"
                    } max-w-[80%] rounded-xl px-3 py-2 text-sm`}
                  >
                    <div className="mb-1 text-[11px] opacity-80">
                      {m.me ? "You" : m.author} • {m.time}
                    </div>
                    <div>{m.text}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 border-t border-white/10 p-3">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => (e.key === "Enter" ? sendMessage() : null)}
                placeholder="Write your message..."
                className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-blue-500"
              />
              <button
                onClick={sendMessage}
                className="rounded-lg bg-blue-600 px-3 py-2 text-sm text-white hover:bg-blue-500"
              >
                Send
              </button>
            </div>
          </div>
          {/* Session section */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-white/90">
              Session
            </h2>
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="opacity-70">Signaling</span>
                <span
                  className={`inline-flex items-center gap-2 rounded-full px-2 py-0.5 ${
                    status === "connected"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-red-500/15 text-red-300"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      status === "connected" ? "bg-emerald-400" : "bg-red-400"
                    }`}
                  />
                  {status}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="opacity-70">Server</span>
                <code className="rounded bg-black/30 px-2 py-0.5">
                  ws://localhost:8080
                </code>
              </div>
            </div>
          </div>
          {/* Devices section */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-white/90">
              Devices
            </h2>
            <div className="space-y-3 text-sm">
              <div className="space-y-1">
                <label className="text-xs opacity-80">Camera</label>
                <select
                  className="w-full rounded-md border border-white/15 bg-white/5 px-3 py-2"
                  value={selectedCameraId}
                  onChange={(e) => switchCamera(e.target.value)}
                  disabled={!isStreaming && !cameras.length}
                >
                  {cameras.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs opacity-80">Microphone</label>
                <select
                  className="w-full rounded-md border border-white/15 bg-white/5 px-3 py-2"
                  value={selectedMicId}
                  onChange={(e) => switchMic(e.target.value)}
                  disabled={!isStreaming && !microphones.length}
                >
                  {microphones.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          {/* Tips section */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-white/90">
              Tips
            </h2>
            <ul className="list-disc space-y-1 pl-5 text-sm text-white/70">
              <li>Start first, then share your screen if needed.</li>
              <li>Mute mic/camera to save bandwidth.</li>
            </ul>
          </div>
        </aside>
      </main>
    </div>
  );
};
