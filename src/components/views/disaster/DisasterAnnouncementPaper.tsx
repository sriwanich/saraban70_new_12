import React, { useRef, useState } from 'react';
import { 
  Printer, FileDown, Share2, Copy, Check, QrCode, 
  ExternalLink, FileCheck, Eye, Sparkles, Download
} from 'lucide-react';
import { DisasterAnnouncement, ANNOUNCEMENT_TYPE_METADATA } from '../../../types/disasterAnnouncement';
import { formatNumeral, toThaiNumerals } from '../../../utils/thaiNumeralUtils';

interface DisasterAnnouncementPaperProps {
  data: DisasterAnnouncement;
  readOnly?: boolean;
  onPrint?: () => void;
  onShare?: () => void;
  extraActions?: React.ReactNode;
}

export const DisasterAnnouncementPaper: React.FC<DisasterAnnouncementPaperProps> = ({
  data,
  readOnly = false,
  onPrint,
  onShare,
  extraActions
}) => {
  const paperRef = useRef<HTMLDivElement>(null);
  const [useThaiNumeralsLocal, setUseThaiNumeralsLocal] = useState<boolean>(data.useThaiNumerals ?? true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [showQrModal, setShowQrModal] = useState<boolean>(false);

  const num = (val: string | number | null | undefined) => formatNumeral(val, useThaiNumeralsLocal);

  // Generate Paragraph 1 text if not custom provided
  const generateParagraph1 = (): string => {
    if (data.paragraph1Custom && data.paragraph1Custom.trim()) {
      return num(data.paragraph1Custom);
    }

    const typeName = data.disasterType || 'สาธารณภัย';
    const subType = data.disasterTypeSub ? ` (${data.disasterTypeSub})` : '';
    const causeText = data.incidentCause ? ` จาก${data.incidentCause}` : '';

    if (data.announcementType === 'termination') {
      const areaList = data.affectedAreas && data.affectedAreas.length > 0 
        ? data.affectedAreas.map(a => `อำเภอ${a.amphoe}`).join(' และ')
        : 'พื้นที่ดังกล่าว';
      return num(
        `ตามที่ได้มีประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง ให้พื้นที่${areaList} เป็นเขตพื้นที่ประสบสาธารณภัย (${typeName}) นั้น บัดนี้ สถานการณ์การเกิด${typeName} ในเขตพื้นที่ดังกล่าวได้ยุติลงและเข้าสู่ภาวะปกติแล้ว และหน่วยงานที่เกี่ยวข้องได้เข้าดำเนินการสำรวจความเสียหาย ให้ความช่วยเหลือ บรรเทาทุกข์ และฟื้นฟูเบื้องต้นแก่ผู้ประสบภัยเป็นที่เรียบร้อยแล้ว`
      );
    }

    // Build area descriptions
    const areaTexts = (data.affectedAreas || []).map((area, idx) => {
      const parts: string[] = [];
      parts.push(`ในเขตพื้นที่อำเภอ${area.amphoe}`);
      if (area.tambonsCount) parts.push(` ${area.tambonsCount} ตำบล`);
      if (area.tambonsList) parts.push(` (${area.tambonsList})`);
      if (area.mubansCount) parts.push(` ${area.mubansCount} หมู่บ้าน`);
      if (area.mubansDetail) parts.push(` ${area.mubansDetail}`);
      if (area.communitiesCount) parts.push(` ${area.communitiesCount} ชุมชน`);
      if (area.incidentDateText) parts.push(` ${area.incidentDateText}`);
      if (area.statusText) parts.push(` ${area.statusText}`);
      return parts.join('');
    });

    const areasJoined = areaTexts.length > 0 ? areaTexts.join(' และ') : 'ในพื้นที่จังหวัดระยอง';

    if (data.announcementType === 'emergency_assistance') {
      return num(
        `ด้วยได้เกิดเหตุ ${typeName}${subType}${causeText} ${areasJoined} ซึ่งมีผลกระทบต่อสาธารณชน และก่อให้เกิดอันตรายต่อชีวิต ร่างกายของประชาชน หรือก่อให้เกิดความเสียหายแก่ทรัพย์สินของประชาชน บ้านเรือน พื้นที่การเกษตร สิ่งสาธารณประโยชน์ หรือของรัฐ อันเป็นสาธารณภัยตามพระราชบัญญัติป้องกันและบรรเทาสาธารณภัย พ.ศ. ๒๕๕๐ และเป็นภัยพิบัติกรณีฉุกเฉินตามระเบียบกระทรวงการคลังว่าด้วยเงินทดรองราชการเพื่อช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน พ.ศ. ๒๕๖๒`
      );
    }

    return num(
      `ด้วยได้เกิดเหตุ ${typeName}${subType}${causeText} ${areasJoined} ซึ่งมีผลกระทบต่อสาธารณชน และก่อให้เกิดอันตราย ต่อชีวิต ร่างกายของประชาชน หรือก่อให้เกิดความเสียหายแก่ทรัพย์สินของประชาชน บ้านเรือน พื้นที่การเกษตร สิ่งสาธารณประโยชน์ หรือของรัฐ อันเป็นสาธารณภัยตามพระราชบัญญัติป้องกันและบรรเทาสาธารณภัย พ.ศ. ๒๕๕๐`
    );
  };

  // Generate Paragraph 2 text if not custom provided
  const generateParagraph2 = (): string => {
    if (data.paragraph2Custom && data.paragraph2Custom.trim()) {
      return num(data.paragraph2Custom);
    }

    if (data.announcementType === 'termination') {
      return num(
        `ดังนั้น อาศัยอำนาจตามความในมาตรา ๒๑ และมาตรา ๒๒ แห่งพระราชบัญญัติป้องกันและบรรเทาสาธารณภัย พ.ศ. ๒๕๕๐ ผู้อำนวยการจังหวัด จึงประกาศยุติสถานการณ์สาธารณภัยในเขตพื้นที่ดังกล่าว ทั้งนี้ ตั้งแต่วันที่ประกาศเป็นต้นไป`
      );
    }

    if (data.announcementType === 'emergency_assistance') {
      const months = data.assistanceDurationMonths || 3;
      const endNotice = data.assistanceEndDate 
        ? ` และให้มีผลสิ้นสุดในวันที่ ${data.assistanceEndDate}` 
        : ` มีกำหนดระยะเวลาไม่เกิน ${months} เดือน นับแต่วันที่เกิดภัย`;
      return num(
        `ดังนั้น เพื่อประโยชน์ในการช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉินอย่างเร่งด่วน และเพื่อปฏิบัติตามระเบียบกระทรวงการคลังว่าด้วยเงินทดรองราชการเพื่อช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน พ.ศ. ๒๕๖๒ ข้อ ๒๐ (๒) ผู้ว่าราชการจังหวัดระยอง จึงประกาศให้พื้นที่ดังกล่าวเป็นเขตการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน เพื่อให้ส่วนราชการ หน่วยงาน และองค์กรปกครองส่วนท้องถิ่นที่เกี่ยวข้อง เข้าดำเนินการให้ความช่วยเหลือตามอำนาจหน้าที่ต่อไป${endNotice}`
      );
    }

    if (data.announcementType === 'extension') {
      return num(
        `ดังนั้น เพื่อประโยชน์ในการสงเคราะห์และช่วยเหลือผู้ประสบภัยพิบัติอย่างต่อเนื่อง อาศัยระเบียบกระทรวงการคลังว่าด้วยเงินทดรองราชการเพื่อช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน พ.ศ. ๒๕๖๒ ผู้ว่าราชการจังหวัดระยอง จึงประกาศขยายระยะเวลาการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉินในเขตพื้นที่ดังกล่าวออกไปอีก${data.extensionReason ? ` เนื่องจาก${data.extensionReason}` : ''}`
      );
    }

    // Default: disaster_area
    return num(
      `ดังนั้น เพื่อประโยชน์ในการจัดการสาธารณภัยให้เป็นไปตามแผนการป้องกันและบรรเทาสาธารณภัยแห่งชาติ ผู้อำนวยการจังหวัด จึงประกาศให้พื้นที่ดังกล่าวเป็นเขตพื้นที่ประสบสาธารณภัย เพื่อให้ส่วนราชการ หน่วยงาน องค์กรปกครองส่วนท้องถิ่น และภาคเอกชนที่เกี่ยวข้อง เข้าดำเนินการตามอำนาจหน้าที่ในเขตพื้นที่ประสบภัยดังกล่าว และการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน เร่งด่วน ภายใต้พระราชบัญญัติป้องกันและบรรเทาสาธารณภัย พ.ศ. ๒๕๕๐ แผนการป้องกันและบรรเทาสาธารณภัยแห่งชาติ พ.ศ. ๒๕๖๔ - ๒๕๗๐ แผนการป้องกันและบรรเทาสาธารณภัยจังหวัด หรือแผนอื่นที่เกี่ยวข้อง ตลอดจนกฎหมาย ระเบียบ คำสั่ง ประกาศ และมติคณะรัฐมนตรีที่เกี่ยวข้องโดยเร็วต่อไป`
    );
  };

  const handlePrint = () => {
    if (onPrint) {
      onPrint();
      return;
    }
    window.print();
  };

  const handleCopyLink = () => {
    const url = `${window.location.origin}/?portal=disaster_announcement&id=${data.id}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleExportPdf = async () => {
    setIsExporting(true);
    try {
      if (typeof window !== 'undefined') {
        // Use standard html2pdf / print approach for 100% typography precision
        window.print();
      }
    } catch (e) {
      console.error('Export error:', e);
    } finally {
      setIsExporting(false);
    }
  };

  const headerAuthority = data.headerAuthority || (
    data.announcementType === 'emergency_assistance' || data.announcementType === 'extension'
      ? 'ประกาศจังหวัดระยอง'
      : 'ประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง'
  );

  return (
    <div className="w-full flex flex-col items-center">
      {/* Top Toolbar (Hidden when printing) */}
      {!readOnly && (
        <div className="no-print w-full max-w-[210mm] mb-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">รูปแบบตัวเลข:</span>
            <button
              type="button"
              onClick={() => setUseThaiNumeralsLocal(!useThaiNumeralsLocal)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                useThaiNumeralsLocal 
                  ? 'bg-blue-600 text-white shadow-sm' 
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {useThaiNumeralsLocal ? 'เลขไทย (๐-๙)' : 'เลขอารบิก (0-9)'}
            </button>

            {data.signedPdfUrl && (
              <a
                href={data.signedPdfUrl}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 shadow-sm transition-colors"
              >
                <FileCheck className="w-3.5 h-3.5" />
                ดูฉบับลงนามจริง (PDF)
              </a>
            )}
          </div>

          <div className="flex items-center gap-2">
            {extraActions}

            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors"
              title="แชร์ QR Code ประกาศฉบับนี้"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>QR Code</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors"
              title="คัดลอกลิงก์ประกาศสาธารณะ"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>พิมพ์ / บันทึก PDF</span>
            </button>
          </div>
        </div>
      )}

      {/* A4 Paper Sheet (Exact Thai Government Official Specifications) */}
      <div 
        ref={paperRef}
        className="official-a4-sheet bg-white text-black shadow-xl rounded-sm print:rounded-none transition-all mx-auto"
        style={{
          width: '210mm',
          minHeight: '297mm',
          boxSizing: 'border-box',
          paddingTop: '2.5cm',
          paddingLeft: '3.0cm',
          paddingRight: '2.0cm',
          paddingBottom: '2.0cm',
          fontFamily: '"TH Sarabun New", "TH SarabunPSK", "Sarabun", sans-serif',
          fontSize: '16pt',
          lineHeight: 1.2,
          color: '#000000',
          position: 'relative'
        }}
        lang="th"
      >
        {/* Garuda Emblem (Centered, height 3cm, transparent background) */}
        <div 
          className="w-full flex justify-center items-center"
          style={{
            marginBottom: '1.2em',
            position: 'relative',
            zIndex: 1
          }}
        >
          <img 
            src="/garuda-authentic-clean.png" 
            alt="ตราครุฑชั้นตรี หนังสือราชการ ๓ เซนติเมตร" 
            style={{
              height: '3.0cm',
              width: 'auto',
              maxHeight: '3.0cm',
              objectFit: 'contain',
              display: 'block'
            }}
          />
        </div>

        {/* Line 1: Header Authority (Center) */}
        <div 
          className="text-center font-normal"
          style={{
            fontSize: '16pt',
            lineHeight: 1.25,
            marginBottom: '0.25em'
          }}
        >
          {num(headerAuthority)}
        </div>

        {/* Line 2: Title & Disaster Type (Center) */}
        <div 
          className="text-center font-normal"
          style={{
            fontSize: '16pt',
            lineHeight: 1.25,
            marginBottom: '1.25em'
          }}
        >
          เรื่อง  {num(ANNOUNCEMENT_TYPE_METADATA[data.announcementType]?.defaultTitlePrefix || 'เขตพื้นที่ประสบสาธารณภัย')} (<span className="font-bold">{num(data.disasterType)}</span>) {num(data.title.replace(/^เรื่อง\s*/, '').replace(new RegExp(`^${ANNOUNCEMENT_TYPE_METADATA[data.announcementType]?.defaultTitlePrefix || 'เขตพื้นที่ประสบสาธารณภัย'}\\s*\\(?${data.disasterType}\\)?\\s*`, ''), ''))}
        </div>

        {/* Paragraph 1: Incident Cause, Affected Areas, Status, and Law Citation */}
        <div 
          className="official-paragraph font-normal text-justify"
          style={{
            fontSize: '16pt',
            lineHeight: 1.25,
            textIndent: '2.5cm',
            textAlign: 'justify',
            textJustify: 'inter-character',
            marginBottom: '0.85em',
            wordBreak: 'normal'
          }}
        >
          {generateParagraph1()}
        </div>

        {/* Paragraph 2: Announcement & Relief Mandate */}
        <div 
          className="official-paragraph font-normal text-justify"
          style={{
            fontSize: '16pt',
            lineHeight: 1.25,
            textIndent: '2.5cm',
            textAlign: 'justify',
            textJustify: 'inter-character',
            marginBottom: '1.5em',
            wordBreak: 'normal'
          }}
        >
          {generateParagraph2()}
        </div>

        {/* Announcement Date (Centered within right-offset section) */}
        <div 
          className="w-full flex justify-end"
          style={{
            marginTop: '1.2em',
            marginBottom: '1.2em'
          }}
        >
          <div 
            style={{
              width: '10.5cm',
              textAlign: 'center',
              fontSize: '16pt',
              lineHeight: 1.25
            }}
          >
            ประกาศ  ณ  วันที่  {num(data.announcementDay || '๒๖')}  เดือน  {data.announcementMonth || 'กันยายน'}  พ.ศ.  {num(data.announcementYear || '๒๕๖๙')}
          </div>
        </div>

        {/* Signature Block (Centered within right box, avoid page break) */}
        <div 
          className="official-signature-block w-full flex justify-end"
          style={{
            pageBreakInside: 'avoid',
            breakInside: 'avoid',
            marginTop: '0.5em'
          }}
        >
          <div 
            style={{
              width: '10.5cm',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center'
            }}
          >
            {/* Signature Area (Authentic ink signature) */}
            <div 
              style={{
                minHeight: '2.2cm',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '0.2cm'
              }}
            >
              {data.showSignatureImage !== false && (
                <img 
                  src={data.signatureImageUrl || '/governor-signature.png'} 
                  alt="ลายมือชื่อผู้มีอำนาจลงนาม" 
                  style={{
                    maxHeight: '2.2cm',
                    maxWidth: '5.5cm',
                    objectFit: 'contain'
                  }}
                />
              )}
            </div>

            {/* Signer Name (Blue ink text as in authentic document) */}
            <div 
              style={{
                fontSize: '16pt',
                lineHeight: 1.2,
                color: data.signerInkColor === 'black' ? '#000000' : '#1e3a8a',
                fontWeight: 500
              }}
            >
              {data.signerName || '(นายไตรภพ  วงศ์ไตรรัตน์)'}
            </div>

            {/* Signer Position */}
            <div 
              style={{
                fontSize: '16pt',
                lineHeight: 1.2,
                color: '#000000'
              }}
            >
              {data.signerPosition || 'ผู้ว่าราชการจังหวัดระยอง'}
            </div>

            {/* Signer Provincial Director DDPM Role (if applicable) */}
            {data.signerRole && (
              <div 
                style={{
                  fontSize: '16pt',
                  lineHeight: 1.2,
                  color: '#000000'
                }}
              >
                {data.signerRole}
              </div>
            )}
          </div>
        </div>


      </div>

      {/* QR Code Share Modal */}
      {showQrModal && (
        <div className="no-print fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl animate-scale-in text-center">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
              QR Code ประกาศเขตภัยพิบัติ
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
              สแกนเพื่อเปิดอ่านและดาวน์โหลดเอกสารฉบับทางการบนมือถือ
            </p>

            <div className="bg-white p-4 rounded-xl border border-slate-200 inline-block mx-auto mb-4 shadow-sm">
              <img 
                src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(
                  `${window.location.origin}/?portal=disaster_announcement&id=${data.id}`
                )}`}
                alt="QR Code สำหรับเปิดดูประกาศ"
                className="w-48 h-48 mx-auto"
              />
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-300 font-mono bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-lg mb-4 break-all">
              {`${window.location.origin}/?portal=disaster_announcement&id=${data.id}`}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="flex-1 py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
              </button>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="py-2 px-4 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-semibold transition-colors"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DisasterAnnouncementPaper;
