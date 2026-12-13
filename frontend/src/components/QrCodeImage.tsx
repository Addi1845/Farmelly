import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeImageProps {
  value: string;
  alt: string;
  size?: number;
}

function resolveCssColorHex(varName: string, fallbackRgb: [number, number, number]): string {
  if (typeof document === 'undefined') {
    return `rgb(${fallbackRgb.join(',')})`;
  }
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (!raw) return `rgb(${fallbackRgb.join(',')})`;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return `rgb(${fallbackRgb.join(',')})`;
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(d[0])}${toHex(d[1])}${toHex(d[2])}`;
}

export default function QrCodeImage({ value, alt, size = 160 }: QrCodeImageProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const renderQr = async () => {
      try {
        const dark = resolveCssColorHex('--color-ink', [30, 53, 37]);
        const light = resolveCssColorHex('--color-paper', [244, 240, 226]);
        const url = await QRCode.toDataURL(value || 'https://farmilly.local', {
          width: size * 2,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark, light },
        });
        if (active) setDataUrl(url);
      } catch {
        if (active) setDataUrl('');
      }
    };
    void renderQr();
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        className="skeleton-line shrink-0"
        style={{ width: `${size}px`, height: `${size}px` }}
        aria-label="Generating QR code"
      />
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt={alt}
      className="rounded-[var(--radius-card)] shrink-0"
    />
  );
}
