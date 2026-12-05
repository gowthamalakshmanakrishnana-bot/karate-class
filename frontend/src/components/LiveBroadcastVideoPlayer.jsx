import React, { useEffect, useRef, useState } from "react";
import {
  Eye,
  Maximize2,
  Minimize2,
  Pause,
  Radio,
  Volume2,
  VolumeX,
  Video,
} from "lucide-react";
import { Room, RoomEvent, Track } from "livekit-client";
import { api } from "../api";

export default function LiveBroadcastVideoPlayer({
  broadcast,
  onStatusSignal,
  onViewerCountSignal,
}) {
  const broadcastId = broadcast?.id;
  const roomId = broadcast?.stream_room_id;
  const broadcastStatus = broadcast?.broadcast_status || "LIVE";

  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  const [muted, setMuted] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const [connState, setConnState] = useState("connecting"); // connecting | live | reconnecting | ended
  const [liveViewers, setLiveViewers] = useState(Number(broadcast?.viewer_count || 0));

  useEffect(() => {
    setLiveViewers(Number(broadcast?.viewer_count || 0));
  }, [broadcast?.viewer_count]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!broadcastId || !roomId || broadcastStatus === "ENDED") return;

    let cancelled = false;
    let ws = null;
    let pc = null;
    let lkRoom = null;
    let heartbeat = null;
    let currentViewerId = "";
    const pendingCandidates = [];
    const remoteMediaStream = new MediaStream();

    const cleanup = () => {
      if (heartbeat) clearInterval(heartbeat);
      if (pc) {
        try {
          pc.close();
        } catch {
          // ignore
        }
        pc = null;
      }
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      if (lkRoom) {
        try {
          lkRoom.disconnect();
        } catch {
          // ignore
        }
        lkRoom = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      if (currentViewerId) {
        api.leaveBroadcastViewer(broadcastId, currentViewerId).catch(() => {});
      }
    };

    const startViewer = async () => {
      setConnState("connecting");
      setStreamReady(false);
      try {
        const cfg = await api.getPublicBroadcastViewerConfig(broadcastId);
        if (cancelled) return;
        currentViewerId = cfg.viewer_id || "";

        if (cfg.streaming_provider === "livekit" && cfg.livekit_url && cfg.viewer_token) {
          lkRoom = new Room();
          lkRoom.on(RoomEvent.TrackSubscribed, (track) => {
            if (cancelled) return;
            if (track.kind === Track.Kind.Video && videoRef.current) {
              track.attach(videoRef.current);
              setStreamReady(true);
              setConnState("live");
            } else if (track.kind === Track.Kind.Audio && audioRef.current) {
              track.attach(audioRef.current);
            }
          });
          lkRoom.on(RoomEvent.Disconnected, () => {
            if (!cancelled) setConnState("ended");
          });

          await lkRoom.connect(cfg.livekit_url, cfg.viewer_token);
          if (currentViewerId) {
            api
              .pingBroadcastViewer(broadcastId, currentViewerId)
              .then((r) => {
                if (!cancelled && r?.viewer_count !== undefined) {
                  setLiveViewers(Number(r.viewer_count));
                }
              })
              .catch(() => {});
            heartbeat = setInterval(() => {
              api
                .pingBroadcastViewer(broadcastId, currentViewerId)
                .then((r) => {
                  if (!cancelled && r?.viewer_count !== undefined) {
                    setLiveViewers(Number(r.viewer_count));
                  }
                })
                .catch(() => {});
            }, 12000);
          }
          return;
        }

        // Built-in WebRTC multi-viewer signaling
        const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
        const wsUrl = `${wsProto}//${window.location.host}/api/ws/broadcast/${encodeURIComponent(
          cfg.stream_room_id
        )}?role=viewer&viewer_id=${encodeURIComponent(currentViewerId)}`;

        ws = new WebSocket(wsUrl);
        pc = new RTCPeerConnection({
          iceServers: cfg.ice_servers || [{ urls: "stun:stun.l.google.com:19302" }],
        });

        pc.ontrack = (ev) => {
          if (cancelled) return;
          if (ev.streams && ev.streams[0]) {
            if (videoRef.current && videoRef.current.srcObject !== ev.streams[0]) {
              videoRef.current.srcObject = ev.streams[0];
              videoRef.current.play().catch(() => {});
            }
          } else {
            remoteMediaStream.addTrack(ev.track);
            if (videoRef.current && videoRef.current.srcObject !== remoteMediaStream) {
              videoRef.current.srcObject = remoteMediaStream;
              videoRef.current.play().catch(() => {});
            }
          }
          setStreamReady(true);
          setConnState("live");
        };

        pc.onicecandidate = (ev) => {
          if (ev.candidate && ws && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: "ice-candidate",
                viewer_id: currentViewerId,
                candidate: ev.candidate,
              })
            );
          }
        };

        ws.onmessage = async (event) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === "welcome") {
              if (msg.viewer_count !== undefined) {
                setLiveViewers(Number(msg.viewer_count));
              }
            } else if (msg.type === "offer" && msg.sdp) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
              while (pendingCandidates.length > 0) {
                const c = pendingCandidates.shift();
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
              const ans = await pc.createAnswer();
              await pc.setLocalDescription(ans);
              ws.send(
                JSON.stringify({
                  type: "answer",
                  viewer_id: currentViewerId,
                  sdp: pc.localDescription,
                })
              );
            } else if (msg.type === "ice-candidate" && msg.candidate) {
              if (pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
              } else {
                pendingCandidates.push(msg.candidate);
              }
            } else if (msg.type === "broadcast_status" && msg.status) {
              onStatusSignal?.(msg.status);
            } else if (msg.type === "viewer_count" && msg.viewer_count !== undefined) {
              setLiveViewers(Number(msg.viewer_count));
              onViewerCountSignal?.(Number(msg.viewer_count));
            } else if (msg.type === "broadcast_ended") {
              setConnState("ended");
              onStatusSignal?.("ENDED");
              cleanup();
            }
          } catch {
            // ignore signaling parse error
          }
        };

        ws.onclose = () => {
          if (!cancelled) setConnState("reconnecting");
        };
      } catch {
        if (!cancelled) setConnState("reconnecting");
      }
    };

    startViewer();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [broadcastId, roomId]);

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
    if (audioRef.current) {
      audioRef.current.muted = next;
    }
  };

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      containerRef.current.requestFullscreen?.().catch(() => {});
    }
  };

  const isPaused = broadcastStatus === "PAUSED";

  return (
    <div
      ref={containerRef}
      className="relative w-full aspect-video bg-black rounded-2xl overflow-hidden border border-zinc-800 shadow-2xl"
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className="w-full h-full object-cover"
      />
      <audio ref={audioRef} autoPlay muted={muted} className="hidden" />

      {/* Connecting state before first frame arrives */}
      {!streamReady && !isPaused && (
        <div className="absolute inset-0 bg-zinc-950/90 flex flex-col items-center justify-center p-4 text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-red-600/20 border border-red-500/40 flex items-center justify-center">
            <Video className="w-6 h-6 text-red-400 animate-pulse" />
          </div>
          <p className="text-xs sm:text-sm font-extrabold text-white">
            {connState === "reconnecting"
              ? "Waiting for broadcaster camera stream..."
              : "Connecting to live tournament camera..."}
          </p>
          <p className="text-[11px] text-zinc-400">
            WebRTC Stream Room: {roomId}
          </p>
        </div>
      )}

      {/* Paused Overlay */}
      {isPaused && (
        <div className="absolute inset-0 bg-black/75 backdrop-blur-xs flex flex-col items-center justify-center p-4 text-center space-y-2">
          <span className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-amber-500 text-zinc-950 text-xs font-black uppercase">
            <Pause className="w-4 h-4" />
            BROADCAST PAUSED BY ADMIN
          </span>
          <p className="text-xs text-zinc-300">
            Live stream will resume momentarily.
          </p>
        </div>
      )}

      {/* Top Overlay Badges */}
      <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-2">
          {isPaused ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500 text-zinc-950 text-[11px] font-black uppercase shadow-md">
              <Pause className="w-3 h-3" />
              PAUSED
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600 text-white text-[11px] font-black uppercase shadow-lg shadow-red-600/40">
              <Radio className="w-3 h-3 animate-pulse" />
              LIVE
            </span>
          )}
          <span className="px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-xs text-zinc-200 text-[10px] font-bold uppercase border border-white/15">
            {broadcast?.camera_quality || "HD"}
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-xs text-white text-[11px] font-bold border border-white/15">
          <Eye className="w-3.5 h-3.5 text-red-400" />
          {liveViewers} watching
        </span>
      </div>

      {/* Bottom Video Controls (Mute/Unmute & Fullscreen) */}
      <div className="absolute bottom-3 right-3 flex items-center gap-2">
        <button
          type="button"
          onClick={handleToggleMute}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/80 hover:bg-black text-white text-xs font-bold border border-white/20 cursor-pointer backdrop-blur-xs"
          title={muted ? "Unmute Audio" : "Mute Audio"}
        >
          {muted ? (
            <>
              <VolumeX className="w-4 h-4 text-red-400" />
              <span>Unmute</span>
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4 text-emerald-400" />
              <span>Mute</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleToggleFullscreen}
          className="p-2 rounded-xl bg-black/80 hover:bg-black text-white border border-white/20 cursor-pointer backdrop-blur-xs"
          title={isFullscreen ? "Exit Fullscreen" : "Fullscreen Video"}
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}
