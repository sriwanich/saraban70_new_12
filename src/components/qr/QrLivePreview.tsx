import React, { useState } from 'react';
import {
  Eye, Download, FileDown, Printer, Copy, Check, Sparkles, Wand2,
  Scan, Bookmark, RefreshCw, Info, ChevronDown, ChevronUp, CheckCircle2,
  Share2, ShieldCheck
} from 'lucide-react';
import { DocumentItem } from '../../types';
import { sanitizeUrl } from '../../utils/sanitize';

interface QrLivePreviewProps {
  canvasRef: React.RefObject<HTMLCanvasElement>;
  isGenerating: boolean;
  generatedDataUrl: string;
  downloadPNG: () => void;
  downloadSVG: () => void;
  generationMode: 'static' | 'dynamic';
  registeredSlug: string;
  selectedDoc: DocumentItem | null;
  selectedDocId: string;
  isSavingToDoc: boolean;
  stampSuccess: boolean;
  handleQuickAiStamp: () => void;
  setIsAiStamperOpen: (open: boolean) => void;
  handleStampToDocument: () => void;
  rawQrPayload: string;
  showToast: (type: 'success' | 'error' | 'info', message: string) => void;
  setQrType: (type: any) => void;
  contrastInfo: {
    ratio: number;
    score: string;
    label: string;
    isGood: boolean;
  };
}

export default function QrLivePreview({
  canvasRef,
  isGenerating,
  generatedDataUrl,
  downloadPNG,
  downloadSVG,
  generationMode,
  registeredSlug,
  selectedDoc,
  selectedDocId,
  isSavingToDoc,
  stampSuccess,
  handleQuickAiStamp,
  setIsAiStamperOpen,
  handleStampToDocument,
  rawQrPayload,
  showToast,
  setQrType,
  contrastInfo
}: QrLivePreviewProps) {
  const [isCopiedPayload, setIsCopiedPayload] = useState(false);
  const [showPayloadDetails, setShowPayloadDetails] = useState(false);
  const [isCopiedImage, setIsCopiedImage] = useState(false);

  // Copy Canvas Image to clipboard as PNG
  const handleCopyImage = async () => {
    if (!canvasRef.current) return;
    try {
      canvasRef.current.toBlob(async (blob) => {
        if (!blob) return;
        try {
          // Clipboard Item
          const item = new ClipboardItem({ 'image/png': blob });
          await navigator.clipboard.write([item]);
          setIsCopiedImage(true);
          showToast('success', 'คัดลอกรูปภาพ QR Code ลงคลิปบอร์ดแล้ว!');
          setTimeout(() => setIsCopiedImage(false), 3000);
        } catch (_) {
          showToast('info', 'เบราว์เซอร์ไม่รองรับการคัดลอกรูปภาพโดยตรง กรุณากดดาวน์โหลด');
        }
      });
    } catch {
      showToast('error', 'ไม่สามารถคัดลอกรูปภาพได้');
    }
  };

  return (
    <div className="lg:col-span-5 lg:sticky lg:top-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 sm:p-6 space-y-5 text-left">
      
      {/* Header Badge */}
      <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] text-xs font-semibold">
          <Eye className="w-3.5 h-3.5 text-[var(--accent-color)]" />
          <span>ตัวอย่างตราประทับสด (Live Preview)</span>
        </div>

        <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
          1024 x 1024 px
        </span>
      </div>

      {/* Realistic Document Paper Preview Stage */}
      <div className="relative p-6 sm:p-8 bg-[var(--bg-secondary)] rounded-[10px] border border-[var(--border-light)] flex flex-col items-center justify-center min-h-[280px]">
        {/* Paper Background Effect */}
        <div className="relative p-3 bg-white rounded-lg border border-slate-200 max-w-[280px] w-full flex flex-col items-center justify-center">
          <canvas
            ref={canvasRef}
            style={{ width: '100%', maxWidth: '250px', height: 'auto' }}
            className="rounded bg-white"
          />

          {isGenerating && (
            <div className="absolute inset-0 bg-white/90 dark:bg-[#09090b]/90 rounded-lg flex flex-col items-center justify-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <RefreshCw className="w-6 h-6 animate-spin" />
              <span>กำลังประมวลผลตราประทับ...</span>
            </div>
          )}
        </div>

        {/* Live Scannability Badge */}
        <div className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-secondary)] font-mono tabular-nums">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>สแกนคมชัดระดับ {contrastInfo.score} ({contrastInfo.ratio}:1)</span>
        </div>
      </div>

      {/* Dynamic Short Link Banner (If dynamic mode) */}
      {generationMode === 'dynamic' && registeredSlug && (
        <div className="p-3 bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-[11px] text-[var(--text-primary)]">
                Dynamic Link ปภ.
              </div>
              <div className="text-[11px] text-[var(--accent-color)] font-mono truncate">
                /qr/{registeredSlug}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(`${window.location.origin}/qr/${registeredSlug}`);
              showToast('success', 'คัดลอกลิงก์สั้นสแกนสำเร็จ!');
            }}
            className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md border border-transparent hover:border-[var(--border-light)] transition-colors shrink-0"
            title="คัดลอก URL สั้น"
          >
            <Copy className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* AI Document Stamping Section (Highlighted for DDPM) */}
      <div className="p-4 bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-[10px] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--accent-color)] rounded-md">
              <Wand2 className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="font-semibold text-xs text-[var(--text-primary)] flex items-center gap-1.5">
                <span>ประทับลงหนังสือ EDMS ด้วย AI</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-secondary)]">
                  Auto-Fit
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                ค้นหาพื้นที่ว่างปลอดภัย ไม่ทับตัวหนังสือหรือตราทางการ
              </div>
            </div>
          </div>
        </div>

        {selectedDoc ? (
          <div className="p-2.5 bg-[var(--bg-card)] rounded-lg border border-[var(--border-light)] flex items-center justify-between text-xs">
            <div className="min-w-0 pr-2">
              <div className="font-semibold font-mono tabular-nums text-[11px] text-[var(--text-primary)] truncate">
                {selectedDoc.docNumber || 'ไม่มีเลขที่หนังสือ'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {selectedDoc.title}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsAiStamperOpen(true)}
              className="text-[11px] font-semibold text-[var(--accent-color)] hover:underline shrink-0"
            >
              เลือกจุดประทับ
            </button>
          </div>
        ) : (
          <div className="p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-2">
            <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <button
              type="button"
              onClick={() => setQrType('edms')}
              className="text-left font-medium hover:underline"
            >
              กรุณาเลือกหนังสือในแถบ 'หนังสือ EDMS' ก่อนประทับ
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleQuickAiStamp}
            disabled={!selectedDocId || isSavingToDoc}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] rounded-lg text-xs font-semibold transition-opacity disabled:opacity-40"
          >
            {isSavingToDoc ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : stampSuccess ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{stampSuccess ? 'ประทับสำเร็จ!' : 'ประทับตราทันทีด้วย AI'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!selectedDocId) {
                showToast('info', 'กรุณาเลือกหนังสือราชการก่อน');
                setQrType('edms');
                return;
              }
              setIsAiStamperOpen(true);
            }}
            disabled={!selectedDocId}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-light)] rounded-lg text-xs font-semibold transition-colors disabled:opacity-40"
          >
            <Scan className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <span>ตรวจพื้นที่ & ปรับขนาด</span>
          </button>
        </div>
      </div>

      {/* Main Download and Output Action Buttons */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={downloadPNG}
            className="flex items-center justify-center gap-2 py-2.5 px-3 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] rounded-lg text-xs font-semibold transition-opacity"
          >
            <Download className="w-4 h-4" />
            <span>ดาวน์โหลด PNG (300 DPI)</span>
          </button>

          <button
            type="button"
            onClick={downloadSVG}
            className="flex items-center justify-center gap-2 py-2.5 px-3 bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border-light)] rounded-lg text-xs font-semibold transition-colors"
          >
            <FileDown className="w-4 h-4 text-[var(--text-muted)]" />
            <span>ดาวน์โหลด SVG เวกเตอร์</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleCopyImage}
            className="flex items-center justify-center gap-1.5 py-2 px-3 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)] rounded-lg text-xs font-medium transition-colors"
          >
            {isCopiedImage ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            )}
            <span>{isCopiedImage ? 'คัดลอกรูปภาพแล้ว!' : 'คัดลอกรูปภาพ QR'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!generatedDataUrl) {
                showToast('error', 'กรุณารอภาพ QR Code ให้พร้อม');
                return;
              }
              const safeSrc = sanitizeUrl(generatedDataUrl);
              if (!safeSrc) {
                showToast('error', 'URL ภาพ QR Code ไม่ถูกต้อง');
                return;
              }
              const iframe = document.createElement('iframe');
              iframe.style.position = 'fixed';
              iframe.style.right = '0';
              iframe.style.bottom = '0';
              iframe.style.width = '0';
              iframe.style.height = '0';
              iframe.style.border = '0';
              iframe.setAttribute('aria-hidden', 'true');
              document.body.appendChild(iframe);

              const doc = iframe.contentWindow?.document;
              if (!doc || !iframe.contentWindow) {
                iframe.remove();
                return;
              }
              doc.open();
              doc.write('<!DOCTYPE html><html><head><title>พิมพ์ QR Code</title><style>body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh;}img{max-width:320px;height:auto;}</style></head><body></body></html>');
              doc.close();
              const img = doc.createElement('img');
              img.src = safeSrc;
              img.alt = 'QR Code';
              img.onload = () => {
                try {
                  iframe.contentWindow?.focus();
                  iframe.contentWindow?.print();
                } finally {
                  setTimeout(() => iframe.remove(), 1000);
                }
              };
              doc.body.appendChild(img);
            }}
            className="flex items-center justify-center gap-1.5 py-2 px-3 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)] rounded-lg text-xs font-medium transition-colors"
          >
            <Printer className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span>สั่งพิมพ์ด่วน (Print)</span>
          </button>
        </div>
      </div>

      {/* Collapsible QR Payload viewer */}
      <div className="border border-[var(--border-light)] rounded-lg overflow-hidden bg-[var(--bg-secondary)]">
        <button
          type="button"
          onClick={() => setShowPayloadDetails(!showPayloadDetails)}
          className="w-full p-3 flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <span>ข้อมูลรหัสที่ฝังจริง (Payload String)</span>
          {showPayloadDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {showPayloadDetails && (
          <div className="p-3 pt-2 space-y-2 border-t border-[var(--border-light)]">
            <div className="p-2 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-md font-mono text-[11px] text-[var(--text-secondary)] break-all max-h-24 overflow-y-auto">
              {rawQrPayload}
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(rawQrPayload);
                setIsCopiedPayload(true);
                showToast('success', 'คัดลอกข้อความ Payload สำเร็จ');
                setTimeout(() => setIsCopiedPayload(false), 2500);
              }}
              className="text-[11px] font-semibold text-[var(--accent-color)] hover:underline flex items-center gap-1"
            >
              {isCopiedPayload ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              <span>{isCopiedPayload ? 'คัดลอกแล้ว!' : 'คัดลอกข้อความ Payload'}</span>
            </button>
          </div>
        )}
      </div>

    </div>
  );
}
