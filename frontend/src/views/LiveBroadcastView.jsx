import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  ExternalLink,
  Eye,
  Lock,
  Mic,
  MicOff,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  SwitchCamera,
  Video,
  VideoOff,
  AlertTriangle,
} from "lucide-react";
import { Room, createLocalTracks } from "livekit-client";
import { api, getAuthToken } from "../api";
import StudentAvatar from "../components/StudentAvatar";
import { formatDateNice } from "../utils/format";

const QUALITY_MAP = {
  "480p": { width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  "720p": { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  "1080p": { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
};

function explainCameraError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera/microphone permission was denied. Allow camera access in your browser site settings and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera device was detected on this device.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera is currently in use by another application or browser tab.";
  }
  if (!window.isSecureContext) {
    return "Camera access requires a secure HTTPS connection (or localhost). Open this app over HTTPS to stream.";
  }
  return err?.message || "Unable to access device camera.";
}

export default function LiveBroadcastView({ currentUser, notify }) {
  const isMaster = currentUser?.role === "master_admin";

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState({
    streaming_provider: "webrtc_signaling",
    livekit_configured: false,
    ice_servers: [{ urls: "stun:stun.l.google.com:19302" }],
    active_broadcasts: [],
    history: [],
    tournaments: [],
  });

  // Selection controls
  const [selectedTournamentId, setSelectedTournamentId] = useState("");
  const [selectedMatchId, setSelectedMatchId] = useState("");
  const [quality, setQuality] = useState("720p");

  // Camera & hardware state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [facingMode, setFacingMode] = useState("environment"); // environment | user
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [micEnabled, setMicEnabled] = useState(true);

  // Active Publisher session state
  const [publishingBroadcast, setPublishingBroadcast] = useState(null);
  const [viewerCount, setViewerCount] = useState(0);
  const [busyAction, setBusyAction] = useState(false);

  const previewVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const wsRef = useRef(null);
  const wsReconnectTimerRef = useRef(null);
  const publishingRef = useRef(null);
  const peersRef = useRef({});
  const candidateQueueRef = useRef({});
  const livekitRoomRef = useRef(null);
  const livekitTracksRef = useRef([]);

  useEffect(() => {
    publishingRef.current = publishingBroadcast;
  }, [publishingBroadcast]);

  const refreshBroadcasts = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getBroadcasts();
      setData(res);

      // Keep active selection aligned cleanly
      if (res.tournaments?.length > 0) {
        setSelectedTournamentId((prev) => {
          if (prev && res.tournaments.some((t) => String(t.id) === String(prev))) {
            return prev;
          }
          const activeT = res.tournaments.find((t) => t.matches?.length > 0) || res.tournaments[0];
          return activeT ? String(activeT.id) : "";
        });
      } else {
        setSelectedTournamentId("");
      }

      // Sync publisher session viewer count & status if currently publishing
      setPublishingBroadcast((curr) => {
        if (!curr) return null;
        const fresh = (res.active_broadcasts || []).find((b) => b.id === curr.id);
        if (!fresh) return null;
        setViewerCount(Number(fresh.viewer_count || 0));
        return fresh;
      });
    } catch (err) {
      if (!silent) notify(err.message, "error");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    refreshBroadcasts();
    const iv = setInterval(() => refreshBroadcasts(true), 6000);
    return () => clearInterval(iv);
  }, [refreshBroadcasts]);

  const selectedTournament = useMemo(() => {
    return (data.tournaments || []).find((t) => String(t.id) === String(selectedTournamentId)) || null;
  }, [data.tournaments, selectedTournamentId]);

  const eligibleMatches = useMemo(() => {
    return selectedTournament?.matches || [];
  }, [selectedTournament]);

  useEffect(() => {
    if (eligibleMatches.length === 0) {
      setSelectedMatchId("");
      return;
    }
    setSelectedMatchId((prev) => {
      if (prev && eligibleMatches.some((m) => String(m.id) === String(prev))) return prev;
      const liveM = eligibleMatches.find((m) => m.status === "Live" || m.status === "Paused");
      return String((liveM || eligibleMatches[0]).id);
    });
  }, [eligibleMatches]);

  const selectedMatch = useMemo(() => {
    return eligibleMatches.find((m) => String(m.id) === String(selectedMatchId)) || null;
  }, [eligibleMatches, selectedMatchId]);

  const cleanupStreamingConnections = useCallback(async () => {
    if (wsReconnectTimerRef.current) {
      clearTimeout(wsReconnectTimerRef.current);
      wsReconnectTimerRef.current = null;
    }
    Object.values(peersRef.current).forEach((pc) => {
      try {
        pc.close();
      } catch {
        // ignore
      }
    });
    peersRef.current = {};
    candidateQueueRef.current = {};

    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    if (livekitRoomRef.current) {
      try {
        await livekitRoomRef.current.disconnect();
      } catch {
        // ignore
      }
      livekitRoomRef.current = null;
    }
    livekitTracksRef.current.forEach((tr) => {
      try {
        tr.stop();
      } catch {
        // ignore
      }
    });
    livekitTracksRef.current = [];
  }, []);

  const stopCameraTracks = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      localStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  }, []);

  // Release camera tracks & cleanly end active broadcast when leaving broadcast studio
  useEffect(() => {
    const sendKeepaliveStop = () => {
      const active = publishingRef.current;
      const token = getAuthToken();
      if (active?.id && token) {
        fetch(`/api/broadcasts/${active.id}/stop`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          keepalive: true,
        }).catch(() => {});
      }
    };
    window.addEventListener("pagehide", sendKeepaliveStop);
    return () => {
      window.removeEventListener("pagehide", sendKeepaliveStop);
      sendKeepaliveStop();
      cleanupStreamingConnections();
      stopCameraTracks();
    };
  }, [cleanupStreamingConnections, stopCameraTracks]);

  const attachPreviewStream = useCallback((stream) => {
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = stream;
      previewVideoRef.current.play().catch(() => {});
    }
  }, []);

  const refreshVideoDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === "videoinput");
      setDevices(cams);
    } catch {
      // ignore enumeration errors
    }
  }, []);

  const openCamera = useCallback(
    async ({ targetFacing = facingMode, targetDeviceId = selectedDeviceId, targetQuality = quality } = {}) => {
      setCameraError("");
      if (!window.isSecureContext) {
        const msg = "Camera requires HTTPS (or localhost). Open this page over HTTPS.";
        setCameraError(msg);
        throw new Error(msg);
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        const msg = "Browser MediaDevices API is unavailable on this browser.";
        setCameraError(msg);
        throw new Error(msg);
      }

      const q = QUALITY_MAP[targetQuality] || QUALITY_MAP["720p"];
      const videoConstraint = targetDeviceId
        ? { deviceId: { exact: targetDeviceId }, ...q }
        : { facingMode: { ideal: targetFacing }, ...q };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: true,
        });
        stream.getAudioTracks().forEach((tr) => {
          tr.enabled = micEnabled;
        });

        // Swap track seamlessly in active peer connections if replacing camera live
        const oldStream = localStreamRef.current;
        const newVideoTrack = stream.getVideoTracks()[0];
        const newAudioTrack = stream.getAudioTracks()[0];

        if (oldStream) {
          Object.values(peersRef.current).forEach((pc) => {
            pc.getSenders().forEach((sender) => {
              if (sender.track?.kind === "video" && newVideoTrack) {
                sender.replaceTrack(newVideoTrack).catch(() => {});
              } else if (sender.track?.kind === "audio" && newAudioTrack) {
                sender.replaceTrack(newAudioTrack).catch(() => {});
              }
            });
          });
          oldStream.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch {
              // ignore
            }
          });
        }

        localStreamRef.current = stream;
        attachPreviewStream(stream);
        setCameraOpen(true);
        await refreshVideoDevices();
        return stream;
      } catch (err) {
        const friendly = explainCameraError(err);
        setCameraError(friendly);
        throw new Error(friendly);
      }
    },
    [facingMode, selectedDeviceId, quality, micEnabled, attachPreviewStream, refreshVideoDevices]
  );

  const handleToggleCamera = async () => {
    if (cameraOpen) {
      if (publishingBroadcast) {
        notify("Stop the live broadcast before closing the camera.", "error");
        return;
      }
      stopCameraTracks();
      return;
    }
    try {
      await openCamera();
      notify("Camera ready");
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleSwitchCamera = async () => {
    const nextFacing = facingMode === "environment" ? "user" : "environment";
    let nextDevice = "";
    if (devices.length > 1 && selectedDeviceId) {
      const idx = devices.findIndex((d) => d.deviceId === selectedDeviceId);
      nextDevice = devices[(idx + 1) % devices.length]?.deviceId || "";
    }
    setFacingMode(nextFacing);
    setSelectedDeviceId(nextDevice);
    if (cameraOpen) {
      try {
        await openCamera({ targetFacing: nextFacing, targetDeviceId: nextDevice });
        notify(`Switched to ${nextFacing === "user" ? "Front" : "Rear"} camera`);
      } catch (err) {
        notify(err.message, "error");
      }
    }
  };

  const handleSelectDevice = async (devId) => {
    setSelectedDeviceId(devId);
    if (cameraOpen) {
      try {
        await openCamera({ targetDeviceId: devId });
      } catch (err) {
        notify(err.message, "error");
      }
    }
  };

  const handleQualityChange = async (newQ) => {
    setQuality(newQ);
    if (cameraOpen) {
      try {
        await openCamera({ targetQuality: newQ });
        notify(`Camera quality set to ${newQ}`);
      } catch (err) {
        notify(err.message, "error");
      }
    }
  };

  const handleToggleMic = () => {
    const next = !micEnabled;
    setMicEnabled(next);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((tr) => {
        tr.enabled = next;
      });
    }
    if (livekitRoomRef.current?.localParticipant) {
      livekitRoomRef.current.localParticipant.setMicrophoneEnabled(next).catch(() => {});
    }
  };

  const connectWebRtcPublisher = useCallback(
    async ({ streamRoomId, iceServers }) => {
      if (wsReconnectTimerRef.current) {
        clearTimeout(wsReconnectTimerRef.current);
        wsReconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const jwtToken = getAuthToken();
      const wsUrl = `${wsProto}//${window.location.host}/api/ws/broadcast/${encodeURIComponent(
        streamRoomId
      )}?role=publisher&token=${encodeURIComponent(jwtToken)}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      const createOfferForViewer = async (viewerId) => {
        const stream = localStreamRef.current;
        if (!stream || ws.readyState !== WebSocket.OPEN) return;

        if (peersRef.current[viewerId]) {
          try {
            peersRef.current[viewerId].close();
          } catch {
            // ignore
          }
        }

        const pc = new RTCPeerConnection({ iceServers: iceServers || data.ice_servers });
        peersRef.current[viewerId] = pc;
        candidateQueueRef.current[viewerId] = [];

        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        pc.onicecandidate = (ev) => {
          if (ev.candidate && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: "ice-candidate",
                viewer_id: viewerId,
                candidate: ev.candidate,
              })
            );
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ws.send(
          JSON.stringify({
            type: "offer",
            viewer_id: viewerId,
            sdp: pc.localDescription,
          })
        );
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "viewer_count") {
            setViewerCount(Number(msg.viewer_count || 0));
          } else if ((msg.type === "viewer_joined" || msg.type === "request_offer") && msg.viewer_id) {
            await createOfferForViewer(msg.viewer_id);
          } else if (msg.type === "viewer_left" && msg.viewer_id) {
            if (peersRef.current[msg.viewer_id]) {
              peersRef.current[msg.viewer_id].close();
              delete peersRef.current[msg.viewer_id];
            }
            delete candidateQueueRef.current[msg.viewer_id];
          } else if (msg.type === "answer" && msg.viewer_id && msg.sdp) {
            const pc = peersRef.current[msg.viewer_id];
            if (pc) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
              const queued = candidateQueueRef.current[msg.viewer_id] || [];
              for (const cand of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
              }
              candidateQueueRef.current[msg.viewer_id] = [];
            }
          } else if (msg.type === "ice-candidate" && msg.viewer_id && msg.candidate) {
            const pc = peersRef.current[msg.viewer_id];
            if (pc && pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
            } else {
              candidateQueueRef.current[msg.viewer_id] = [
                ...(candidateQueueRef.current[msg.viewer_id] || []),
                msg.candidate,
              ];
            }
          } else if (msg.type === "broadcast_ended") {
            cleanupStreamingConnections();
          }
        } catch {
          // ignore malformed signaling packet
        }
      };

      ws.onclose = () => {
        if (publishingRef.current?.stream_room_id === streamRoomId && localStreamRef.current) {
          wsReconnectTimerRef.current = setTimeout(() => {
            if (publishingRef.current?.stream_room_id === streamRoomId && localStreamRef.current) {
              connectWebRtcPublisher({ streamRoomId, iceServers });
            }
          }, 2000);
        }
      };
    },
    [cleanupStreamingConnections, data.ice_servers]
  );

  const connectLiveKitPublisher = useCallback(
    async ({ livekitUrl, publisherToken }) => {
      const room = new Room();
      livekitRoomRef.current = room;
      await room.connect(livekitUrl, publisherToken);

      const tracks = await createLocalTracks({
        audio: micEnabled,
        video: QUALITY_MAP[quality] || QUALITY_MAP["720p"],
      });
      livekitTracksRef.current = tracks;
      for (const t of tracks) {
        await room.localParticipant.publishTrack(t);
      }
    },
    [micEnabled, quality]
  );

  const handleStartLiveBroadcast = async () => {
    if (!selectedTournament || !selectedMatch) {
      notify("Select an active tournament and Kumite match first.", "error");
      return;
    }
    setBusyAction(true);
    try {
      if (!localStreamRef.current) {
        await openCamera();
      }
      await cleanupStreamingConnections();

      const res = await api.startLiveBroadcast({
        tournament_id: Number(selectedTournament.id),
        match_id: Number(selectedMatch.id),
        camera_quality: quality,
      });

      const b = res.broadcast;
      publishingRef.current = b;
      setPublishingBroadcast(b);
      setViewerCount(Number(b.viewer_count || 0));

      if (res.streaming_provider === "livekit" && res.livekit_url && res.publisher_token) {
        await connectLiveKitPublisher({
          livekitUrl: res.livekit_url,
          publisherToken: res.publisher_token,
        });
      } else {
        await connectWebRtcPublisher({
          streamRoomId: res.stream_room_id,
          iceServers: res.ice_servers,
        });
      }

      await refreshBroadcasts(true);
      notify("LIVE BROADCAST STARTED! Camera video & scoreboard are now live on the public homepage.");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handlePauseOrResume = async (broadcastObj) => {
    if (!broadcastObj) return;
    setBusyAction(true);
    try {
      const nextPaused = broadcastObj.broadcast_status === "LIVE";
      const res = nextPaused
        ? await api.pauseLiveBroadcast(broadcastObj.id)
        : await api.resumeLiveBroadcast(broadcastObj.id);
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((tr) => {
          tr.enabled = !nextPaused;
        });
        localStreamRef.current.getAudioTracks().forEach((tr) => {
          tr.enabled = !nextPaused && micEnabled;
        });
      }
      if (publishingBroadcast?.id === broadcastObj.id) {
        setPublishingBroadcast(res.broadcast);
      }
      await refreshBroadcasts(true);
      notify(nextPaused ? "Broadcast paused" : "Broadcast resumed LIVE");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleStopBroadcast = async (broadcastId) => {
    setBusyAction(true);
    try {
      await api.stopLiveBroadcast(broadcastId);
      if (publishingBroadcast?.id === broadcastId) {
        publishingRef.current = null;
        await cleanupStreamingConnections();
        stopCameraTracks();
        setPublishingBroadcast(null);
        setViewerCount(0);
      }
      await refreshBroadcasts(true);
      notify("Live broadcast ended and camera tracks released");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setBusyAction(false);
    }
  };

  const activeForMatch = useMemo(() => {
    if (!selectedMatch) return null;
    return (data.active_broadcasts || []).find((b) => b.match_id === selectedMatch.id) || null;
  }, [data.active_broadcasts, selectedMatch]);

  const masterLockedForSelected =
    activeForMatch &&
    activeForMatch.started_by_role === "master_admin" &&
    !isMaster;

  return (
    <div className="space-y-6 animate-fade-slide">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-zinc-950 tracking-tight flex items-center gap-2">
            <Radio className="w-5 h-5 text-red-600" />
            Live Tournament Camera Broadcast
          </h2>
          <p className="text-xs text-zinc-500">
            Stream live Kumite matches directly from your device camera to the public homepage with real-time scoreboard sync
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border ${
              data.livekit_configured
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-zinc-100 border-zinc-300 text-zinc-700"
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            Engine: {data.livekit_configured ? "LiveKit SFU" : "WebRTC Multi-Viewer"}
          </span>
          <a
            href="/?view=public"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-red-600 text-white text-xs font-bold transition-colors"
            title="Open Public Homepage in a new browser tab without interrupting your camera"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Watch Public Homepage
          </a>
          <button
            type="button"
            onClick={() => refreshBroadcasts()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-zinc-300 text-xs font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Main Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Camera Preview & Hardware Controls */}
        <div className="lg:col-span-7 rounded-2xl bg-zinc-950 text-white border border-zinc-800 overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {publishingBroadcast?.broadcast_status === "LIVE" ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-600 text-white text-[11px] font-black uppercase">
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                  LIVE
                </span>
              ) : publishingBroadcast?.broadcast_status === "PAUSED" ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500 text-zinc-950 text-[11px] font-black uppercase">
                  <Pause className="w-3 h-3" />
                  PAUSED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-800 text-zinc-300 text-[11px] font-bold uppercase">
                  {cameraOpen ? "CAMERA PREVIEW READY" : "OFFLINE"}
                </span>
              )}

              <span className="text-xs font-semibold text-zinc-400">
                Quality: <b className="text-white">{quality}</b>
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-700 text-xs font-bold">
              <Eye className="w-3.5 h-3.5 text-red-400" />
              <span>{viewerCount} Viewers</span>
            </div>
          </div>

          {/* Live Camera Viewport */}
          <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
            <video
              ref={previewVideoRef}
              muted
              playsInline
              autoPlay
              className={`w-full h-full object-cover ${cameraOpen ? "block" : "hidden"}`}
            />
            {!cameraOpen && (
              <div className="text-center p-6 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto">
                  <Camera className="w-7 h-7 text-red-500" />
                </div>
                <p className="text-sm font-bold text-zinc-200">
                  Camera Preview Inactive
                </p>
                <p className="text-xs text-zinc-400 max-w-sm mx-auto">
                  Click <b>Open Camera</b> to grant permission and verify your framing before clicking Start Live Broadcast.
                </p>
              </div>
            )}

            {cameraError && (
              <div className="absolute bottom-3 left-3 right-3 rounded-xl bg-red-950/95 border border-red-500/60 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{cameraError}</span>
              </div>
            )}
          </div>

          {/* Hardware Toolbar */}
          <div className="p-4 bg-zinc-900/80 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleCamera}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  cameraOpen
                    ? "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                    : "bg-red-600 hover:bg-red-500 text-white"
                }`}
              >
                {cameraOpen ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                {cameraOpen ? "Close Camera" : "Open Camera"}
              </button>

              <button
                type="button"
                onClick={handleSwitchCamera}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold cursor-pointer"
                title="Switch Front / Rear Camera"
              >
                <SwitchCamera className="w-4 h-4 text-sky-400" />
                {facingMode === "user" ? "Front Cam" : "Rear Cam"}
              </button>

              <button
                type="button"
                onClick={handleToggleMic}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  micEnabled
                    ? "bg-zinc-800 hover:bg-zinc-700 text-emerald-400"
                    : "bg-red-950/80 border border-red-500/40 text-red-300"
                }`}
              >
                {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {micEnabled ? "Mic On" : "Mic Off"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {devices.length > 1 && (
                <select
                  value={selectedDeviceId}
                  onChange={(e) => handleSelectDevice(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-xs text-white max-w-[160px]"
                >
                  <option value="">Auto ({facingMode})</option>
                  {devices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={quality}
                onChange={(e) => handleQualityChange(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-xs font-bold text-white"
              >
                <option value="480p">480p SD</option>
                <option value="720p">720p HD</option>
                <option value="1080p">1080p Full HD</option>
              </select>
            </div>
          </div>
        </div>

        {/* Tournament & Match Selection + Broadcast Actions */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl bg-white border border-zinc-200 p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-900">
              Match &amp; Tournament Selection
            </h3>

            {loading ? (
              <p className="text-xs text-zinc-400 py-4">Loading tournaments...</p>
            ) : data.tournaments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 text-xs text-zinc-500">
                No active/scheduled tournaments with assigned matches found. Create a tournament and generate its knockout bracket first.
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-zinc-700">
                    Select Tournament (Weekly / Monthly)
                  </label>
                  <select
                    value={selectedTournamentId}
                    onChange={(e) => setSelectedTournamentId(e.target.value)}
                    disabled={Boolean(publishingBroadcast)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm bg-white disabled:bg-zinc-100"
                  >
                    {data.tournaments.map((t) => (
                      <option key={t.id} value={t.id}>
                        [{t.tournament_type}] {t.name} ({formatDateNice(t.scheduled_date)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-zinc-700">
                    Select Active / Ready Kumite Match
                  </label>
                  {eligibleMatches.length === 0 ? (
                    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
                      No uncompleted matches with both Red and Blue competitors assigned in this tournament yet.
                    </p>
                  ) : (
                    <select
                      value={selectedMatchId}
                      onChange={(e) => setSelectedMatchId(e.target.value)}
                      disabled={Boolean(publishingBroadcast)}
                      className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm bg-white disabled:bg-zinc-100"
                    >
                      {eligibleMatches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.round_name || `Round ${m.round_number}`} ({m.bracket_slot}): {m.red_name} vs {m.blue_name} [{m.status}]
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Selected Match Preview Card */}
                {selectedMatch && (
                  <div className="rounded-xl bg-zinc-950 text-white p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-zinc-400">
                      <span>
                        {selectedMatch.round_name} • {selectedMatch.bracket_slot}
                      </span>
                      <span className="text-red-400 uppercase">{selectedMatch.status}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <StudentAvatar
                          name={selectedMatch.red_name}
                          photoUrl={selectedMatch.red_photo}
                          size="sm"
                          bgClass="bg-red-600 text-white"
                        />
                        <div className="min-w-0">
                          <p className="text-[10px] font-black text-red-400 uppercase">AKA (Red)</p>
                          <p className="text-xs font-bold truncate">{selectedMatch.red_name}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 min-w-0">
                        <StudentAvatar
                          name={selectedMatch.blue_name}
                          photoUrl={selectedMatch.blue_photo}
                          size="sm"
                          bgClass="bg-sky-600 text-white"
                        />
                        <div className="min-w-0">
                          <p className="text-[10px] font-black text-sky-400 uppercase">AO (Blue)</p>
                          <p className="text-xs font-bold truncate">{selectedMatch.blue_name}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {masterLockedForSelected && (
                  <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800 flex items-center gap-2">
                    <Lock className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      This match broadcast is currently controlled by <b>Master Admin</b>. Admin cannot override it.
                    </span>
                  </div>
                )}

                {/* Broadcast Action Buttons */}
                <div className="pt-1 flex flex-wrap gap-2.5">
                  {!publishingBroadcast ? (
                    <button
                      type="button"
                      disabled={!selectedMatch || busyAction || Boolean(activeForMatch)}
                      onClick={handleStartLiveBroadcast}
                      className="w-full py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-red-600/25 disabled:opacity-50 cursor-pointer"
                    >
                      <Radio className="w-4 h-4" />
                      {activeForMatch ? "Broadcast Already Active" : "Start Live Broadcast"}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handlePauseOrResume(publishingBroadcast)}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-zinc-950 text-xs font-black uppercase flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {publishingBroadcast.broadcast_status === "LIVE" ? (
                          <>
                            <Pause className="w-4 h-4" /> Pause Broadcast
                          </>
                        ) : (
                          <>
                            <Play className="w-4 h-4" /> Resume Live
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleStopBroadcast(publishingBroadcast.id)}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-black uppercase flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Square className="w-4 h-4 text-red-500" />
                        Stop Live Broadcast
                      </button>
                    </>
                  )}
                </div>

                {publishingBroadcast && (
                  <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 font-medium">
                    Keep this Live Broadcast tab open while streaming. Use <b>Watch Public Homepage</b> above to open the public stream in a separate tab.
                  </p>
                )}
              </>
            )}
          </div>

          {/* Active Broadcast Monitor Card */}
          <div className="rounded-2xl bg-white border border-zinc-200 p-4 shadow-xs space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-700 flex items-center gap-1.5">
              {isMaster ? (
                <ShieldCheck className="w-4 h-4 text-red-600" />
              ) : (
                <VideoOff className="w-4 h-4 text-red-600" />
              )}
              {isMaster ? "Master Admin Live Monitor" : "Currently Active Broadcasts"} (
              {data.active_broadcasts.length})
            </h3>
            {data.active_broadcasts.length === 0 ? (
              <p className="text-xs text-zinc-500">No active camera broadcasts running right now.</p>
            ) : (
              <div className="space-y-2">
                {data.active_broadcasts.map((b) => {
                  const locked = b.started_by_role === "master_admin" && !isMaster;
                  return (
                    <div
                      key={b.id}
                      className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                              b.broadcast_status === "LIVE"
                                ? "bg-red-600 text-white"
                                : "bg-amber-400 text-zinc-950"
                            }`}
                          >
                            {b.broadcast_status}
                          </span>
                          <span className="text-xs font-bold text-zinc-900 truncate">
                            {b.tournament_name} • {b.bracket_slot}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-600 truncate mt-0.5">
                          {b.red_name} vs {b.blue_name} • By {b.started_by_name} •{" "}
                          <b>{b.viewer_count}</b> viewers
                        </p>
                      </div>

                      {locked ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-200 text-zinc-700 text-[10px] font-bold shrink-0">
                          <Lock className="w-3 h-3" /> Master Controlled
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStopBroadcast(b.id)}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                        >
                          Stop
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Broadcast History */}
      <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 bg-zinc-50">
          <h3 className="text-sm font-extrabold text-zinc-950">Broadcast History</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-950 text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Room ID</th>
                <th className="py-3 px-4">Tournament / Match</th>
                <th className="py-3 px-4">Started By</th>
                <th className="py-3 px-4">Quality</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-center">Viewers</th>
                <th className="py-3 px-4">Started At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {data.history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-zinc-500 text-xs">
                    No broadcasts recorded yet.
                  </td>
                </tr>
              ) : (
                data.history.map((h) => (
                  <tr key={h.id} className="hover:bg-zinc-50">
                    <td className="py-2.5 px-4 font-mono text-xs text-zinc-600">
                      {h.stream_room_id}
                    </td>
                    <td className="py-2.5 px-4">
                      <p className="font-bold text-xs text-zinc-950">
                        {h.tournament_name} ({h.bracket_slot})
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {h.red_name} vs {h.blue_name} ({h.red_score}-{h.blue_score})
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-zinc-700">{h.started_by_name}</td>
                    <td className="py-2.5 px-4 text-xs font-semibold">{h.camera_quality}</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          h.broadcast_status === "LIVE"
                            ? "bg-red-100 text-red-700"
                            : h.broadcast_status === "PAUSED"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-zinc-200 text-zinc-700"
                        }`}
                      >
                        {h.broadcast_status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-center font-bold">{h.viewer_count}</td>
                    <td className="py-2.5 px-4 text-xs text-zinc-500">
                      {h.started_at ? h.started_at.slice(0, 19).replace("T", " ") : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
