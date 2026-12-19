import React, { useState, useRef, useEffect } from 'react';
import ReactCrop, { Crop, PixelCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import { X, Check, Crop as CropIcon } from 'lucide-react';

interface ImageCropModalProps {
  imageUrl: string;
  onClose: () => void;
  onCropComplete: (croppedDataUrl: string) => void;
}

export function ImageCropModal({ imageUrl, onClose, onCropComplete }: ImageCropModalProps) {
  const [crop, setCrop] = useState<Crop>({
    unit: '%',
    width: 90,
    height: 90,
    x: 5,
    y: 5
  });
  const [completedCrop, setCompletedCrop] = useState<PixelCrop | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);

  // If crossOrigin issues, try fetching the image as blob
  const [imageSrc, setImageSrc] = useState<string>(imageUrl);

  useEffect(() => {
    if (imageUrl.startsWith('http') || imageUrl.startsWith('/')) {
      fetch(imageUrl)
        .then(r => r.blob())
        .then(blob => {
          setImageSrc(URL.createObjectURL(blob));
        })
        .catch(e => {
          console.error("Error loading image for crop", e);
          setImageSrc(imageUrl);
        });
    }
  }, [imageUrl]);

  const getCroppedImg = async (image: HTMLImageElement, crop: PixelCrop): Promise<string> => {
    const canvas = document.createElement('canvas');
    const scaleX = image.naturalWidth / image.width;
    const scaleY = image.naturalHeight / image.height;
    
    canvas.width = crop.width;
    canvas.height = crop.height;
    const ctx = canvas.getContext('2d');
    
    if (!ctx) {
      throw new Error('No 2d context');
    }

    ctx.drawImage(
      image,
      crop.x * scaleX,
      crop.y * scaleY,
      crop.width * scaleX,
      crop.height * scaleY,
      0,
      0,
      crop.width,
      crop.height
    );

    return new Promise((resolve) => {
      resolve(canvas.toDataURL('image/png', 1));
    });
  };

  const handleConfirm = async () => {
    if (!imgRef.current || !completedCrop || completedCrop.width === 0 || completedCrop.height === 0) {
      onClose();
      return;
    }
    
    setCropError(null);
    setIsProcessing(true);
    try {
      const croppedDataUrl = await getCroppedImg(imgRef.current, completedCrop);
      onCropComplete(croppedDataUrl);
    } catch (e) {
      console.error("Error cropping image", e);
      setCropError("เกิดข้อผิดพลาดในการครอปรูปภาพ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-[2px]">
      <div className="bg-[var(--bg-card)] w-full max-w-5xl rounded-[10px] shadow-2xl border border-[var(--border-light)] flex flex-col overflow-hidden max-h-[95vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-light)] flex justify-between items-center bg-[var(--bg-secondary)]">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--accent-color)] rounded-md">
              <CropIcon className="w-4 h-4" />
            </div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">ตัดครอบรูปภาพ (Crop)</h2>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 bg-[var(--bg-base)] flex-1 overflow-y-auto flex flex-col items-center min-h-[300px]">
          {cropError && (
            <div className="mb-3 w-full max-w-xl px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 dark:text-rose-400 font-medium text-center">
              {cropError}
            </div>
          )}
          <div className="text-center mb-4 text-xs text-[var(--text-secondary)]">ลากขอบเพื่อกำหนดพื้นที่ที่ต้องการ</div>
          <div className="border border-dashed border-[var(--border-medium)] p-2 rounded-lg bg-[var(--bg-secondary)] max-w-full flex justify-center">
            <ReactCrop
              crop={crop}
              onChange={(_, percentCrop) => setCrop(percentCrop)}
              onComplete={(c) => setCompletedCrop(c)}
            >
              <img 
                ref={imgRef} 
                src={imageSrc} 
                alt="Crop" 
                className="max-w-full h-auto block" 
                crossOrigin="anonymous"
              />
            </ReactCrop>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-[var(--bg-secondary)] border-t border-[var(--border-light)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="px-4 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] text-xs font-semibold transition-colors disabled:opacity-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isProcessing}
            className="px-5 py-2 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold text-xs flex items-center gap-1.5 transition-opacity disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            <span>{isProcessing ? 'กำลังประมวลผล...' : 'ยืนยันการตัด'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
