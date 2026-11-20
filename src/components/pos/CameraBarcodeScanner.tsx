import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Flashlight,
  RefreshCw,
  ScanBarcode,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

interface CameraBarcodeScannerProps {
  active: boolean;
  onScan: (barcode: string, formatName: string) => void;
  onClose?: () => void;
  lastScannedCode?: string | null;
  lastMatchLabel?: string | null;
  lastScanStatus?: 'idle' | 'matched' | 'not_found' | 'loading';
}

function playScannerBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.095);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 150);
  } catch {
    // Ignore audio context restriction errors
  }
}

export const CameraBarcodeScanner: React.FC<CameraBarcodeScannerProps> = ({
  active,
  onScan,
  onClose,
  lastScannedCode,
  lastMatchLabel,
  lastScanStatus = 'idle',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'starting' | 'streaming' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [flashHighlight, setFlashHighlight] = useState(false);
  const [restartCounter, setRestartCounter] = useState(0);

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const stopCamera = useCallback(() => {
    try {
      controlsRef.current?.stop();
    } catch {
      // Ignore stop errors
    }
    controlsRef.current = null;

    const video = videoRef.current;
    if (video && video.srcObject) {
      const stream = video.srcObject as MediaStream;
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track cleanup error
        }
      });
      video.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  useEffect(() => {
    if (!active) {
      stopCamera();
      setStatus('idle');
      return;
    }

    let cancelled = false;

    async function startScanning() {
      setStatus('starting');
      setErrorMessage(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('error');
        setErrorMessage(
          'Camera access is unavailable in this browser context. Use HTTPS or enter/scan barcodes via the input bar below.'
        );
        return;
      }

      try {
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.ITF,
          BarcodeFormat.CODABAR,
          BarcodeFormat.QR_CODE,
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);

        const reader = new BrowserMultiFormatReader(hints, {
          delayBetweenScanAttempts: 180,
          delayBetweenScanSuccess: 600,
        });

        const constraints: MediaStreamConstraints = {
          audio: false,
          video: selectedDeviceId
            ? {
                deviceId: { exact: selectedDeviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              }
            : {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
        };

        if (!videoRef.current || cancelled) return;

        const controls = await reader.decodeFromConstraints(
          constraints,
          videoRef.current,
          (result) => {
            if (cancelled || !result) return;
            const decodedText = result.getText().trim();
            if (!decodedText) return;

            const now = Date.now();
            // 1.5s debounce for identical consecutive barcode to prevent duplicate adds
            if (
              lastScanRef.current.code === decodedText &&
              now - lastScanRef.current.at < 1500
            ) {
              return;
            }
            lastScanRef.current = { code: decodedText, at: now };

            if (soundEnabledRef.current) {
              playScannerBeep();
            }
            setFlashHighlight(true);
            window.setTimeout(() => setFlashHighlight(false), 380);

            const formatEnum = result.getBarcodeFormat();
            const formatName = BarcodeFormat[formatEnum] ?? 'BARCODE';
            onScanRef.current(decodedText, formatName);
          }
        );

        if (cancelled) {
          controls.stop();
          return;
        }

        controlsRef.current = controls;
        setStatus('streaming');

        // Inspect available video devices once permission has been granted
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
          if (!cancelled) {
            setCameras(videoInputs);
            if (!selectedDeviceId && videoInputs.length > 0) {
              const stream = videoRef.current?.srcObject as MediaStream | null;
              const activeTrackId = stream?.getVideoTracks()[0]?.getSettings()?.deviceId;
              if (activeTrackId) {
                setSelectedDeviceId(activeTrackId);
              }
            }
          }
        } catch {
          // Device enumeration optional
        }

        // Check flashlight / torch capability on active track
        try {
          const stream = videoRef.current?.srcObject as MediaStream | null;
          const track = stream?.getVideoTracks()[0];
          const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
          if (!cancelled && caps?.torch) {
            setTorchSupported(true);
          }
        } catch {
          // Torch not supported
        }
      } catch (err: unknown) {
        if (cancelled) return;
        stopCamera();
        setStatus('error');

        const rawName = err instanceof Error ? err.name : '';
        const rawMsg = err instanceof Error ? err.message : 'Unable to start device camera.';

        if (rawName === 'NotAllowedError' || rawName === 'PermissionDeniedError') {
          setErrorMessage(
            'Camera permission was denied. Allow camera access in your browser site settings, then click Retry Camera.'
          );
        } else if (rawName === 'NotFoundError' || rawName === 'DevicesNotFoundError') {
          setErrorMessage(
            'No camera device was detected on this machine. Connect a webcam or use the barcode input / quick-scan catalog below.'
          );
        } else if (rawName === 'NotReadableError') {
          setErrorMessage(
            'The device camera is currently in use by another application. Close the other app and click Retry Camera.'
          );
        } else {
          setErrorMessage(rawMsg);
        }
      }
    }

    startScanning();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [active, selectedDeviceId, restartCounter, stopCamera]);

  const toggleTorch = async () => {
    try {
      const stream = videoRef.current?.srcObject as MediaStream | null;
      const track = stream?.getVideoTracks()[0];
      if (!track) return;
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  if (!active) return null;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Scanner Control Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
          <span className="font-display text-xs font-semibold text-slate-900 dark:text-white">
            Live Camera Barcode Scanner
          </span>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hidden sm:inline">
            · EAN-13 · UPC · Code-128 · QR
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {cameras.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="max-w-[170px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
              aria-label="Select camera"
            >
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          {torchSupported && status === 'streaming' && (
            <button
              type="button"
              onClick={toggleTorch}
              className={`p-1.5 rounded-md border text-xs transition-colors cursor-pointer ${
                torchOn
                  ? 'border-amber-400 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
              title="Toggle flashlight"
              aria-label="Toggle flashlight"
            >
              <Flashlight className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title={soundEnabled ? 'Mute scan beep' : 'Enable scan beep'}
            aria-label={soundEnabled ? 'Mute scan beep' : 'Enable scan beep'}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Stop</span>
            </button>
          )}
        </div>
      </div>

      {/* Viewfinder Surface */}
      <div className="relative bg-slate-950 aspect-[16/9] max-h-[300px] w-full overflow-hidden flex items-center justify-center">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className={`w-full h-full object-cover ${status === 'streaming' ? 'opacity-100' : 'opacity-0'}`}
        />

        {/* Targeting Reticle Overlay when streaming */}
        {status === 'streaming' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`relative w-[72%] max-w-[340px] h-[52%] rounded-lg transition-colors duration-200 ${
                flashHighlight
                  ? 'border-2 border-emerald-400 bg-emerald-400/15'
                  : 'border border-white/40'
              }`}
            >
              {/* Corner brackets */}
              <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-2 border-l-2 border-teal-400 rounded-tl-md" />
              <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-2 border-r-2 border-teal-400 rounded-tr-md" />
              <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-2 border-l-2 border-teal-400 rounded-bl-md" />
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-2 border-r-2 border-teal-400 rounded-br-md" />

              {/* Center laser guide line */}
              <div className="absolute left-3 right-3 top-1/2 -translate-y-1/2 h-[1.5px] bg-teal-400/80" />
            </div>

            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 text-[11px] font-mono text-white/90">
              <span className="rounded bg-slate-950/75 px-2 py-1 backdrop-blur-xs">
                Align barcode inside frame
              </span>
              {lastScannedCode && (
                <span
                  className={`rounded px-2 py-1 backdrop-blur-xs truncate max-w-[230px] ${
                    lastScanStatus === 'not_found'
                      ? 'bg-amber-950/85 text-amber-200'
                      : 'bg-teal-950/85 text-teal-200'
                  }`}
                >
                  {lastScannedCode}
                  {lastMatchLabel ? ` · ${lastMatchLabel}` : ''}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Starting State */}
        {status === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 px-6 text-center">
            <ScanBarcode className="h-7 w-7 text-teal-400" />
            <div className="text-xs font-medium">Requesting device camera access...</div>
            <div className="text-[11px] text-slate-400">
              Approve the browser camera prompt to begin scanning barcodes.
            </div>
          </div>
        )}

        {/* Error / No Camera Fallback State */}
        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center bg-slate-950/95">
            <CameraOff className="h-7 w-7 text-amber-400" />
            <div className="max-w-md space-y-1">
              <div className="text-xs font-semibold text-white flex items-center justify-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                <span>Camera Scanner Unavailable</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => setRestartCounter((c) => c + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Camera</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
